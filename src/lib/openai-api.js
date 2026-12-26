// Read-only web access. This file runs only on the extension's own export
// page. Only the signed file endpoint accepts a query from an API response.
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(globalThis, require('./i18n.js'));
  globalThis.openAIHistory = require('./openai-history.js');
}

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

async function openAIGet(path, headers, signal, binary = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await openAIGetOnce(path, headers, signal, binary);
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
async function openAIGetOnce(path, headers, signal, binary) {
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
        method: 'GET', credentials: binary ? 'omit' : 'include', cache: 'no-store', redirect: 'error',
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
      if (binary) return { content: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get('content-type') };
      return await response.json();
    } catch (error) {
      if (signal.aborted) throw error;
      if (binary) throw new Error(t('Could not read file data.'));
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
  // Stop all subsequent requests on a terminal error, including when a
  // partial result (e.g. the current task turns) can still be saved.
  let stopped;
  async function get(path, binary = false) {
    if (stopped) throw stopped;
    try {
      return await openAIGet('/backend-api/' + path, binary ? {} : headers, signal, binary);
    } catch (error) {
      if ([401, 429].includes(error.status)) stopped = error;
      throw error;
    }
  }

  const valid = (value) => typeof value === 'string' && /^[\w-]+$/.test(value);

  async function detail({ source, id }) {
    if (!['chatgpt', 'codex', 'project'].includes(source) || !valid(id)) {
      throw new Error(t('Invalid chat or task ID.'));
    }
    if (source === 'project') return get('gizmos/' + id);
    if (source === 'chatgpt') return get('conversation/' + id);
    const path = 'wham/tasks/' + id;
    const data = await get(path);
    if (data?.turns?.length || data?.task?.turns?.length || Object.keys(data?.turn_mapping || {}).length) return data;
    if (!data?.task && !data?.current_user_turn && !data?.current_assistant_turn && !data?.current_diff_task_turn) return data;
    try {
      const history = await get(path + '/turns');
      return { ...data, turn_mapping: history?.turn_mapping, current_turn_id: history?.current_turn_id,
        turns: Array.isArray(history) ? history : history?.turns || history?.items };
    } catch (error) {
      if (signal.aborted) throw error;
      return { ...data, historyWarning: t('Could not load earlier turns. {0}', error.message) };
    }
  }

  async function download({ id, libraryId, conversationId, projectId, messageId, sandboxPath }) {
    const query = new URLSearchParams();
    let path;
    if (sandboxPath) {
      if (!valid(conversationId) || !valid(messageId) || typeof sandboxPath !== 'string' ||
          !sandboxPath.startsWith('/mnt/data/') || /[\\\x00-\x1f]/.test(sandboxPath) ||
          sandboxPath.split('/').some((part) => part === '.' || part === '..')) {
        throw new Error(t('Invalid sandbox file reference.'));
      }
      query.set('message_id', messageId);
      query.set('sandbox_path', sandboxPath);
      path = 'conversation/' + conversationId + '/interpreter/download';
    } else if (valid(libraryId) && /^libfile_/.test(libraryId) && (!id || id === libraryId)) {
      path = 'files/library/files/' + libraryId + '/content_url';
    } else {
      if (!valid(id)) throw new Error(t('Missing or invalid file ID.'));
      if (valid(conversationId)) query.set('conversation_id', conversationId);
      if (valid(projectId)) query.set('gizmo_id', projectId);
      query.set('download_intent', 'false');
      query.set('inline', 'false');
      path = 'files/download/' + id;
    }
    const info = await get(path + (query.toString() ? '?' + query : ''));
    const address = info?.download_url || info?.content_url;
    if (info?.status === 'error' || typeof address !== 'string' || !address) {
      throw new Error(t('File unavailable or expired.'));
    }

    // Never send the session token, account header or cookies to a signed
    // link. Reject arbitrary paths, external origins and redirects.
    let url;
    try { url = new URL(address, DMT_CHATGPT_ORIGIN); } catch (error) { /* rejected below */ }
    if (url?.origin !== DMT_CHATGPT_ORIGIN || url.username || url.password ||
        url.pathname !== '/backend-api/estuary/content') throw new Error(t('Unsupported file download address.'));
    const file = await get('estuary/content' + url.search, true);
    if (file.mime?.startsWith('text/html') && !info.mime_type?.startsWith('text/html') && !/\.html?$/i.test(info.file_name)) {
      throw new Error(t('Received a web page instead of the file.'));
    }
    return { ...file, name: info.file_name, mime: file.mime || info.mime_type };
  }

  return { list: (source, report) => openAIHistory(source, get, signal, report), detail, download };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { openAITarget, createOpenAIClient, dmtOpenAIRetry };
}
