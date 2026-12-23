// Read-only web access. This file runs only on the extension's own export
// page. All URLs are constructed here, never taken from an API response.
if (typeof module !== 'undefined' && module.exports) Object.assign(globalThis, require('./i18n.js'));

var DMT_CHATGPT_ORIGIN = 'https://chatgpt.com';

function openAITarget(url) {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== DMT_CHATGPT_ORIGIN || parsed.username || parsed.password) return null;
    const chat = parsed.pathname.match(/^\/(?:g\/[^/]+\/)?c\/([\w-]+)\/?$/);
    if (chat) return { source: 'chatgpt', id: chat[1] };
    const task = parsed.pathname.match(/^\/codex\/tasks\/([\w-]+)\/?$/);
    if (task) return { source: 'codex', id: task[1] };
  } catch (error) { /* not a URL */ }
  return null;
}

// A busy answer (HTTP 429, 502, 503, 504) is retried this many times, waiting
// as long as the site asks, or longer each time. After that the export stops
// asking, so a long export of every chat survives a rate limit without hammering.
var dmtOpenAIRetry = { attempts: 3, baseMs: 5000, maxMs: 120000 };

async function openAIGet(path, headers, signal) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await openAIGetOnce(path, headers, signal);
    } catch (error) {
      if (signal.aborted || ![429, 502, 503, 504].includes(error.status) || attempt >= dmtOpenAIRetry.attempts) throw error;
      const wait = Math.min(error.retryAfterMs || dmtOpenAIRetry.baseMs * 2 ** attempt, dmtOpenAIRetry.maxMs);
      await new Promise((resolve, reject) => {
        const stop = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, wait);
        signal.addEventListener('abort', stop, { once: true });
      });
    }
  }
}

// Never put response bodies, URLs or authentication information into errors.
async function openAIGetOnce(path, headers, signal) {
  if (path !== '/api/auth/session' && !path.startsWith('/backend-api/')) {
    throw new Error(t('Invalid chat or task address.'));
  }
  const request = new AbortController();
  const stop = () => request.abort();
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 60000);
  try {
    let response;
    try {
      response = await fetch(DMT_CHATGPT_ORIGIN + path, {
        method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'error',
        referrerPolicy: 'no-referrer', headers, signal: request.signal
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(t('Could not reach chatgpt.com. Check your connection and site permission.'));
    }
    if (!response.ok) {
      let message = t('chatgpt.com returned HTTP {0}.', response.status);
      if (response.status === 401 || response.status === 403) {
        message += ' ' + t('Check your sign-in and workspace access on chatgpt.com.');
      }
      if (response.status === 429) message += ' ' + t('Too many requests. Try again later.');
      const retryAfter = Number(response.headers.get('retry-after'));
      throw Object.assign(new Error(message), { status: response.status, retryAfterMs: retryAfter > 0 ? retryAfter * 1000 : 0 });
    }
    try {
      return await response.json();
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(t('Expected JSON from chatgpt.com. Check your sign-in and try again.'));
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

// Sign in once for the operation. Credentials stay in this closure and
// are never passed to the file readers, the renderer or extension storage.
async function createOpenAIClient(signal) {
  const session = await openAIGet('/api/auth/session', { Accept: 'application/json' }, signal);
  if (!session || typeof session.accessToken !== 'string' || !session.accessToken) {
    throw new Error(t('Sign in to chatgpt.com in this browser and try again.'));
  }
  const headers = { Accept: 'application/json', Authorization: 'Bearer ' + session.accessToken };
  if (session.account && typeof session.account.id === 'string' && session.account.id) {
    headers['ChatGPT-Account-Id'] = session.account.id;
  }
  const get = (path) => openAIGet('/backend-api/' + path, headers, signal);

  async function detail({ source, id }) {
    if (!['chatgpt', 'codex'].includes(source) || typeof id !== 'string' || !/^[\w-]+$/.test(id)) {
      throw new Error(t('Invalid chat or task ID.'));
    }
    return get((source === 'codex' ? 'wham/tasks/' : 'conversation/') + id);
  }

  // ChatGPT uses offsets. Codex Cloud tasks use an opaque cursor (as in
  // openai/codex's backend-client). The two archive lists are independent.
  async function list(source, report = () => {}) {
    const codex = source === 'codex';
    const rows = new Map();
    const warnings = [];

    async function pages(archived) {
      let offset = 0;
      let cursor = '';
      const cursors = new Set();
      const seen = new Set();
      for (;;) {
        const query = new URLSearchParams({ limit: '50' });
        if (codex) {
          query.set('task_filter', archived ? 'archived' : 'current');
          if (cursor) query.set('cursor', cursor);
        } else {
          query.set('offset', String(offset));
          query.set('order', 'updated');
          query.set('is_archived', String(archived));
        }
        const page = await get((codex ? 'wham/tasks/list?' : 'conversations?') + query);
        if (!Array.isArray(page?.items)) throw new Error(t('Unrecognized history response.'));
        const before = seen.size;
        for (const item of page.items) {
          if (typeof item?.id !== 'string' || !/^[\w-]+$/.test(item.id)) {
            throw new Error(t('Invalid chat or task ID.'));
          }
          seen.add(item.id);
          if (!rows.has(item.id)) rows.set(item.id, {
            source, id: item.id, title: item.title || item.id,
            archived: item.is_archived ?? item.archived ?? archived,
            created_at: item.create_time ?? item.created_at,
            updated_at: item.update_time ?? item.updated_at
          });
        }
        report(rows.size);
        if (page.items.length && seen.size === before) throw new Error(t('Repeated history page.'));
        if (codex) {
          cursor = page.next_cursor ?? page.cursor;
          if (!cursor) {
            if (page.has_more) throw new Error(t('Missing page cursor.'));
            break;
          }
          if (typeof cursor !== 'string' || cursors.has(cursor)) throw new Error(t('Repeated page cursor.'));
          cursors.add(cursor);
        } else {
          offset += page.items.length;
          if (typeof page.total === 'number' && offset >= page.total) break;
          if (page.has_more === false) break;
          if (!page.items.length && !page.has_more && !page.total) break;
          if (page.total == null && page.has_more == null && page.items.length < (page.limit || 50)) break;
        }
        if (seen.size === before) throw new Error(t('History stopped before the last page.'));
      }
    }

    for (const archived of [false, true]) {
      try {
        await pages(archived);
      } catch (error) {
        if (signal.aborted) throw error;
        warnings.push(archived
          ? t('Archived history may be incomplete. {0}', error.message)
          : t('Active history may be incomplete. {0}', error.message));
        if (error.status === 401 || error.status === 429) {
          if (!archived) warnings.push(t('Archived history was not requested.'));
          break;
        }
      }
    }
    if (!rows.size && warnings.length) throw new Error(warnings.join(' '));
    return { rows: [...rows.values()], warnings };
  }

  return { list, detail };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { openAITarget, createOpenAIClient, dmtOpenAIRetry };
}
