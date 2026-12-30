// Read-only web access. This file runs only on the extension's own export
// page. Response links are restricted to known file delivery routes.
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(globalThis, require('./i18n.js'));
  globalThis.openAIHistory = require('./openai-history.js');
  Object.assign(globalThis, require('./openai-content.js'));
}

var DMT_CHATGPT_ORIGIN = 'https://chatgpt.com';
var DMT_CODEX_ORIGIN = 'https://codex-cloud-backend.chatgpt.com';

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

async function openAIGet(path, headers, signal, binary = false, cookies = !binary) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await openAIGetOnce(path, headers, signal, binary, cookies);
    } catch (error) {
      if (signal.aborted || ![429, 502, 503, 504].includes(error.status) || attempt >= dmtOpenAIRetry.attempts) throw error;
      if (error.retryAfterMs > dmtOpenAIRetry.maxMs) throw error;
      const wait = error.retryAfterMs || Math.min(dmtOpenAIRetry.baseMs * 2 ** attempt, dmtOpenAIRetry.maxMs);
      await new Promise((resolve, reject) => {
        const stop = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, wait);
        signal.addEventListener('abort', stop, { once: true });
      });
    }
  }
}

// Never put response bodies, URLs or authentication information into errors.
async function openAIGetOnce(path, headers, signal, binary, cookies) {
  const external = binary && path.startsWith('https://files.oaiusercontent.com/');
  const pathname = path.split('?', 1)[0];
  const library = binary && openAILibraryContent(path);
  // The thread service is separate from the web environment picker. Only
  // these extension-constructed JSON reads can use the second origin.
  const thread = !binary && /^\/(?:v1\/threads|v2\/threads\/[\w-]+\/(?:turns|items))$/.test(pathname);
  const valid = binary ? external || library || openAIContentPath(pathname) === pathname
    : path === '/api/auth/session' || path.startsWith('/backend-api/') ||
      pathname === '/api/codex-cloud/v1/environment-configs' || thread;
  if (!valid) throw new Error(t('Invalid chat or task address.'));
  const request = new AbortController();
  const stop = () => request.abort();
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, 60000);
  try {
    let response;
    try {
      const origin = thread ? DMT_CODEX_ORIGIN : DMT_CHATGPT_ORIGIN;
      response = await fetch(external ? path : origin + path, {
        method: 'GET', credentials: cookies && !external && !thread ? 'include' : 'omit', cache: 'no-store', redirect: 'error',
        referrerPolicy: 'no-referrer', headers: binary && !library ? {} : headers, signal: request.signal
      });
    } catch (error) {
      if (signal.aborted) throw error;
      if (thread) throw new Error(t('Could not reach Codex Cloud. Check your connection and site permission.'));
      throw new Error(t('Could not reach chatgpt.com. Check your connection and site permission.'));
    }
    if (!response.ok) {
      let message = thread ? t('Codex Cloud returned HTTP {0}.', response.status) :
        binary ? t('File download returned HTTP {0}.', response.status) : t('chatgpt.com returned HTTP {0}.', response.status);
      if (!binary && (response.status === 401 || response.status === 403)) {
        message += ' ' + t('Check your sign-in and workspace access on chatgpt.com.');
      }
      if (response.status === 429) message += ' ' + t('Too many requests. Try again later.');
      const retryAfter = response.headers.get('retry-after');
      const delay = isNaN(Number(retryAfter)) ? Date.parse(retryAfter) - Date.now() : Number(retryAfter) * 1000;
      throw Object.assign(new Error(message), { status: response.status, retryAfterMs: delay > 0 ? delay : 0 });
    }
    try {
      if (library && !openAINamedFile(response)) throw new Error();
      if (binary || (openAIFileResolver(pathname) && openAINamedFile(response))) {
        return { content: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get('content-type') };
      }
      return await response.json();
    } catch (error) {
      if (signal.aborted) throw error;
      if (binary) throw new Error(t('Could not read file data.'));
      if (thread) throw new Error(t('Unrecognized history response.'));
      throw new Error(t('Expected JSON from chatgpt.com. Check your sign-in and try again.'));
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

// The session stays in memory. Only the API client and isolated ChatGPT
// tab fallback can send authenticated requests. No credentials in exports.
async function createOpenAIClient(signal, { cloudThreads = false } = {}) {
  const session = await openAIGet('/api/auth/session', { Accept: 'application/json' }, signal);
  if (!session || typeof session.accessToken !== 'string' || !session.accessToken) {
    throw new Error(t('Sign in to chatgpt.com in this browser and try again.'));
  }
  const headers = { Accept: 'application/json', Authorization: 'Bearer ' + session.accessToken };
  if (session.account && typeof session.account.id === 'string' && session.account.id) {
    headers['ChatGPT-Account-Id'] = session.account.id;
  }
  let triedRefresh = false;
  async function refresh() {
    if (triedRefresh || signal.aborted) return false;
    triedRefresh = true;
    let next;
    try { next = await openAIGet('/api/auth/session', { Accept: 'application/json' }, signal); }
    catch (error) {
      if (signal.aborted) throw error;
      return false;
    }
    if (!next?.accessToken || next.user?.id !== session.user?.id || next.account?.id !== session.account?.id ||
        (!session.user?.id && !session.account?.id) || headers.Authorization === 'Bearer ' + next.accessToken) return false;
    headers.Authorization = 'Bearer ' + next.accessToken;
    return true;
  }
  // A refused signed link says nothing about the user's login. Only
  // authenticated requests can mark the whole session as unavailable.
  let stopped;
  async function get(path) {
    if (stopped) throw stopped;
    try {
      return await openAIGet('/backend-api/' + path, { ...headers }, signal);
    } catch (error) {
      if (error.status === 401 && await refresh()) return get(path);
      if ([401, 429].includes(error.status)) stopped = error;
      throw error;
    }
  }

  const valid = (value) => typeof value === 'string' && /^[\w-]+$/.test(value);
  const pageRejected = (error) => [400, 413, 422].includes(error.status);

  // The ChatGPT picker has its own collection formats. Do not use them
  // to reinterpret a malformed thread, turn or item response.
  function pickerPage(page) {
    if (Array.isArray(page)) return { data: page };
    const collection = (value) => value?.data ?? value?.items ?? value?.environmentConfigs ??
      value?.environment_configs ?? value?.environments ?? value?.configs;
    const list = collection(page);
    const body = Array.isArray(list) ? page : list;
    const data = Array.isArray(list) ? list : collection(body);
    if (!Array.isArray(data)) throw new Error(t('Unrecognized history response.') + ' (collection)');
    const field = (...keys) => {
      for (const key of keys) {
        for (const source of [body, body?.pagination, page, page?.pagination]) {
          if (source?.[key] !== undefined) return source[key];
        }
      }
    };
    const hasMore = field('hasMore', 'has_more');
    const next = hasMore === false ? null : field('nextCursor', 'next_cursor', 'cursor');
    return { data, hasMore, nextCursor: Number.isSafeInteger(next) && next >= 0 ? String(next) : next };
  }

  // Keep only identifiers, a display name and dates. Configuration objects
  // may also hold setup scripts, variables and secrets.
  function pickerEnvironment(row) {
    const fields = [row, row?.environmentConfig ?? row?.environment_config, row?.environment].filter(Boolean);
    const values = (...keys) => fields.flatMap((item) => keys.map((key) => item[key]));
    const configIds = values('id', 'environmentConfigId', 'environment_config_id', 'configId', 'config_id');
    const [id, ...aliases] = [...configIds, ...values('environmentId', 'environment_id')].filter(valid);
    const name = values('name', 'title', 'label', 'displayName', 'display_name')
      .find((value) => typeof value === 'string' && value.trim());
    const date = (...keys) => values(...keys).find((value) => Number.isFinite(value) ||
      (typeof value === 'string' && Number.isFinite(Date.parse(value))));
    return { id, aliases, name, createdAt: date('createdAt', 'created_at'), updatedAt: date('updatedAt', 'updated_at') };
  }

  // Keep the same workspace for the web picker and the Cloud thread API.
  // Neither the origin nor the request path comes from a response link.
  async function cloudPages(path, params, visit) {
    const picker = path === 'v1/environment-configs';
    if (!picker && !cloudThreads) throw new Error(t('Codex Cloud threads were excluded.'));
    const route = (picker ? '/api/codex-cloud/' : '/') + path;
    const query = new URLSearchParams(params);
    const items = path.endsWith('/items');
    const cursors = new Set();
    const seen = new Set();
    let skipped = 0;
    let skippedPages = 0;
    for (;;) {
      if (stopped) throw stopped;
      let page;
      try {
        page = await openAIGet(route + '?' + query, { ...headers }, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        if (error.status === 401 && await refresh()) continue;
        if (pageRejected(error) && !picker && query.has('limit')) {
          // Preserve the cursor and filters if the service lowers its page limit.
          if (query.get('limit') === '1') query.delete('limit');
          else query.set('limit', '1');
          continue;
        }
        if (pageRejected(error) && query.get('itemsView') === 'full') {
          // A single large turn can prevent even a one-turn page loading.
          // Read the same page as metadata and page its items separately.
          query.set('itemsView', 'notLoaded');
          continue;
        }
        if (error.status === 429) stopped = error;
        else error.cloudOnly = true;
        throw error;
      }
      if (picker) page = pickerPage(page);
      if (!Array.isArray(page?.data)) throw new Error(t('Unrecognized history response.'));
      const before = seen.size;
      const priorSkipped = skipped;
      for (const entry of page.data) {
        const item = picker ? pickerEnvironment(entry) : entry;
        const id = items ? item?.item?.id : item?.id;
        if (picker && !id) { skipped++; continue; }
        if (!valid(id)) throw new Error(t('Unrecognized history response.'));
        if (items && item.turnId != null && (!valid(item.turnId) || (params.turnId && item.turnId !== params.turnId))) {
          throw new Error(t('Unrecognized history response.'));
        }
        // A thread-wide stream may reuse an item ID in a different turn.
        const key = items && !params.turnId ? (item.turnId ?? '') + ':' + id : id;
        if (seen.has(key)) continue;
        seen.add(key);
        await visit(item, query.get('itemsView'));
      }
      const next = page.next_cursor ?? page.nextCursor;
      if (next == null || next === '') {
        if (page.has_more || page.hasMore) throw new Error(t('Missing page cursor.'));
        if (skipped) throw new Error(t('Skipped {0} unrecognized web items.', skipped));
        return;
      }
      if (picker && typeof next !== 'string') throw new Error(t('Unrecognized history response.') + ' (cursor)');
      if (typeof next !== 'string' || cursors.has(next)) throw new Error(t('Repeated page cursor.'));
      if (seen.size === before && skipped === priorSkipped) throw new Error(t('Repeated history page.'));
      // Follow a fresh cursor past malformed picker rows, but stop if the
      // service keeps returning unusable pages with changing cursors.
      skippedPages = seen.size === before ? skippedPages + 1 : 0;
      if (skippedPages > 2) throw new Error(t('Skipped {0} unrecognized web items.', skipped) + ' ' +
        t('History stopped before the last page.'));
      cursors.add(next);
      query.set('cursor', next);
    }
  }

  async function cloudDetail(id) {
    const base = 'v2/threads/' + id;
    const itemParams = { limit: '10', sortDirection: 'asc' };
    const turns = [];
    let pending;
    try {
      await cloudPages(base + '/turns', { limit: '5', sortDirection: 'desc', itemsView: 'full' }, async (turn, view) => {
        const result = { id: turn.id, created_at: turn.startedAt, output_items: turn.items, error: turn.error };
        if (['notLoaded', 'summary'].includes(turn.itemsView ?? view)) {
          pending = result;
          result.output_items = [];
          await cloudPages(base + '/items', { turnId: turn.id, ...itemParams }, (entry) => {
            result.output_items.push(entry.item);
          });
          pending = null;
        }
        if (!Array.isArray(result.output_items)) throw new Error(t('Unrecognized history response.'));
        turns.push(result);
      });
      return { turns: turns.reverse() };
    } catch (error) {
      if (signal.aborted) throw error;
      error.cloudStage = pending ? 'items' : 'turns';
      if (pending?.output_items.length) turns.push(pending);
      turns.reverse();
      // When no turn could be read, try the thread's chronological item
      // stream. Never replace an already retrieved history with a new one.
      if (!turns.length && pageRejected(error)) {
        const byId = new Map();
        try {
          await cloudPages(base + '/items', itemParams, ({ turnId, item }) => {
            let turn = byId.get(turnId);
            if (!turn) {
              turn = { id: turnId, output_items: [] };
              if (turnId) byId.set(turnId, turn);
              turns.push(turn);
            }
            turn.output_items.push(item);
          });
          if (turns.length) return { turns };
        } catch (failure) {
          if (signal.aborted) throw failure;
          failure.cloudStage = 'items';
          error = failure;
        }
      }
      if (!turns.length) throw error;
      return { turns, historyWarning: t('Could not load all Codex turns. {0}', error.message + ' (' + error.cloudStage + ')') };
    }
  }

  async function detail({ source, id, cloudThread }) {
    if (!['chatgpt', 'codex', 'project'].includes(source) || !valid(id)) {
      throw new Error(t('Invalid chat or task ID.'));
    }
    if (source === 'project') return get('gizmos/' + id);
    if (source === 'chatgpt') return get('conversation/' + id);
    if (cloudThread) return cloudDetail(id);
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

  const relay = typeof openAIFileRelay === 'function' && openAIFileRelay(signal);
  const preferTab = new Set();
  let useCookies = false;
  let fileLimit;

  async function fileRequest(path, stage, extra = {}) {
    const binary = stage === 'content';
    const external = path.startsWith('https://');
    const library = binary && openAILibraryContent(path);
    const signed = binary && !library;
    const auth = signed ? {} : { ...headers, ...extra };
    if (library || path.startsWith('/backend-api/conversation/') || path.includes('download_intent=true')) auth.Accept = '*/*';
    const route = library ? 'library' : stage;
    const throughTab = () => relay(path, auth);
    if (stopped || fileLimit) {
      const previous = stopped || fileLimit;
      throw Object.assign(new Error(previous.message), { status: previous.status, stage: 'not-requested' });
    }
    if (!external && preferTab.has(route)) {
      try { return await throughTab(); }
      catch (error) {
        if (signal.aborted || error.status === 429) throw error;
        preferTab.delete(route);
      }
    }
    try {
      return await openAIGet(path, auth, signal, binary, !signed || (useCookies && !external));
    } catch (error) {
      if (signal.aborted || external || ![undefined, 0, 401, 403].includes(error.status)) throw error;
      if (!signed && error.status === 401 && await refresh()) return fileRequest(path, stage, extra);
      if (signed && !useCookies) {
        try {
          const result = await openAIGet(path, {}, signal, true, true);
          useCookies = true;
          return result;
        } catch (retry) {
          if (signal.aborted || retry.status === 429) throw retry;
        }
      }
      if (relay) {
        try {
          const result = await throughTab();
          preferTab.add(route);
          return result;
        } catch (retry) {
          if (signal.aborted || retry.status === 429) throw retry;
        }
      }
      throw error;
    }
  }

  // Try the same authorized sources as the file viewer. Only file IDs
  // and context from API fields are eligible, never URLs in a message.
  function candidates({ id, libraryId, conversationId, projectId, messageId, sandboxPath, storedFirst }) {
    const paths = [];
    let sandbox;
    if (sandboxPath) {
      if (!valid(conversationId) || !valid(messageId) || typeof sandboxPath !== 'string' ||
          !sandboxPath.startsWith('/mnt/data/') || /[\\\x00-\x1f]/.test(sandboxPath) ||
          sandboxPath.split('/').some((part) => part === '.' || part === '..')) {
        throw new Error(t('Invalid sandbox file reference.'));
      }
      const params = new URLSearchParams({ message_id: messageId, sandbox_path: sandboxPath });
      sandbox = 'conversation/' + conversationId + '/interpreter/download?' + params;
      if (!storedFirst) paths.push(sandbox);
    }
    if (valid(id) && !id.startsWith('libfile_')) {
      const params = new URLSearchParams();
      if (valid(conversationId)) params.set('conversation_id', conversationId);
      if (valid(projectId)) params.set('gizmo_id', projectId);
      params.set('download_intent', 'false');
      params.set('inline', 'false');
      paths.push('files/download/' + id + '?' + params);
    }
    const library = libraryId || id;
    if (valid(library) && library.startsWith('libfile_')) {
      paths.push('files/library/files/' + library + '/content_url');
      paths.push('files/library/files/' + library + '/download_url');
    }
    if (valid(id) && !id.startsWith('libfile_')) {
      if (valid(conversationId)) {
        paths.push('files/download/' + id + '?download_intent=false&check_context_scopes_for_conversation_id=' + conversationId);
      }
      // Ask for the original explicitly when the normal file link fails.
      // Some documents have a usable download but no supported preview.
      const params = new URLSearchParams({ download_intent: 'true', inline: 'false' });
      if (valid(conversationId)) params.set('check_context_scopes_for_conversation_id', conversationId);
      if (valid(projectId)) params.set('gizmo_id', projectId);
      paths.push('files/download/' + id + '?' + params);
      paths.push('files/' + id + '/download');
      if (valid(conversationId) && /^file[-_][\w-]+$/.test(id)) {
        paths.push('conversation/' + conversationId + '/attachment/' + id + '/download');
      }
    }
    if (sandbox) {
      if (storedFirst) paths.push(sandbox);
      paths.push(sandbox + '&download_intent=true');
    }
    // Only derive a direct download from an actual Library ID. Never
    // construct one from a filename, storage key or citation.
    if (valid(library) && /^libfile_[\w-]{1,128}$/.test(library)) {
      paths.push('/api/library/files/' + library + '/download');
      if (valid(id) && /^file[-_][\w-]{1,128}$/.test(id)) {
        paths.push('/api/library/files/' + library + '/project-content?file_id=' + id);
      }
    }
    if (valid(conversationId) && valid(id) && /^file[-_]/.test(id)) {
      const params = new URLSearchParams({ conversation_id: conversationId, download_intent: 'false', inline: 'true' });
      if (valid(projectId)) params.set('gizmo_id', projectId);
      paths.push('files/download/' + id + '?' + params);
    }
    if (!paths.length) throw new Error(t('Missing or invalid file ID.'));
    return paths;
  }

  // Keep a non-identifying diagnostic category when no link is usable.
  // Never log the hostname, path, query or a signed address.
  function contentAddresses(info, file) {
    const paths = new Set();
    let category = 'invalid';
    for (const address of [info.download_url, info.content_url]) {
      if (typeof address !== 'string' || !address) continue;
      // Reject ambiguous forms before URL resolves dot segments or slashes.
      if (address.trim() !== address || address.startsWith('//') || /[\\\x00-\x1f]/.test(address) ||
          /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(address.split(/[?#]/, 1)[0])) continue;
      let url;
      try { url = new URL(address, DMT_CHATGPT_ORIGIN); } catch (error) { continue; }
      if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
      if (url.origin === DMT_CHATGPT_ORIGIN) {
        const path = openAIContentPath(url.pathname);
        if (path) paths.add(path + url.search);
        else if (url.pathname.startsWith('/api/library/')) {
          // Require a known ID and match both when the listing provided
          // the pair. The only permitted parameter is the exact file ID.
          const request = url.pathname + url.search;
          const link = openAILibraryContent(request);
          const known = file.id || file.libraryId;
          if (!link || (address !== request && address !== DMT_CHATGPT_ORIGIN + request)) {
            category = 'chatgpt-library';
          } else if (!link.id && link.libraryId !== (file.libraryId || file.id)) {
            category = 'library-id-mismatch';
          } else if (link.id && ((known !== link.id && known !== link.libraryId) ||
                     (valid(file.libraryId) && file.libraryId.startsWith('libfile_') && file.libraryId !== link.libraryId))) {
            category = 'library-id-mismatch';
          } else {
            paths.add(request);
          }
        } else if (/^\/(?:(?:backend-api|__codex-api)\/)?estuary\//.test(url.pathname)) category = 'chatgpt-estuary';
        else if (url.pathname.startsWith('/backend-api/files/')) category = 'chatgpt-files';
        else if (url.pathname.startsWith('/backend-api/')) category = 'chatgpt-api';
        else category = 'chatgpt-path';
      } else if (url.origin === 'https://files.oaiusercontent.com') paths.add(url.href);
      else if (url.hostname.endsWith('.oaiusercontent.com')) category = 'other-file-host';
      else if (/^oaisdmntpr[a-z0-9]+\.blob\.core\.windows\.net$/.test(url.hostname)) category = 'regional-storage';
      else category = 'other-host';
    }
    if (paths.size) return paths;
    throw Object.assign(new Error(t('Unsupported file download address.')), { addressCategory: category });
  }

  function checkedFile(result, info, file, candidate, expected) {
    const mime = result.mime || info.mime_type || file.mime;
    const name = info.file_name || file.name;
    const bytes = result.content;
    if (!bytes.length && expected !== 0) throw new Error(t('Received an empty file.'));
    if ((expected !== undefined && expected !== bytes.length) ||
        (Number.isSafeInteger(info.file_size_bytes) && info.file_size_bytes >= 0 && info.file_size_bytes !== bytes.length)) {
      throw new Error(t('Downloaded size differs from the file metadata.'));
    }
    if (mime?.startsWith('text/html') && !info.mime_type?.startsWith('text/html') && !/\.html?$/i.test(name)) {
      throw new Error(t('Received a web page instead of the file.'));
    }
    if ((/\.pdf$/i.test(name) || mime === 'application/pdf') &&
        !new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
      throw new Error(t('The response was not a PDF.'));
    }
    if (mime?.startsWith('application/json') && !/\.json$/i.test(name) && info.mime_type !== 'application/json' &&
        bytes.length < 65536) {
      let envelope;
      try { envelope = JSON.parse(new TextDecoder().decode(bytes)); } catch (error) { /* the file may have an inaccurate MIME type */ }
      if (envelope?.error || envelope?.status === 'error' || envelope?.detail) {
        throw new Error(t('Received an error response instead of the file.'));
      }
    }
    const library = candidate.startsWith('files/library/') || openAILibraryContent(candidate);
    const source = library ? 'library' : candidate.includes('/interpreter/download') ? 'sandbox' : 'file';
    return { ...result, name, mime, source };
  }

  async function download(file) {
    const context = valid(file.projectId) ? { 'ChatGPT-Project-Id': file.projectId } : {};
    const triedLibrary = new Set();
    const size = (value) => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
    let expected = size(file.sizeBytes);
    let refusedOriginal = false;
    let failure;
    const requests = candidates(file);
    for (const candidate of requests) {
      let stage = 'lookup';
      try {
        // A viewer link might serve a thumbnail or converted preview.
        // Only try it after a refusal and with an independent byte count.
        const inline = candidate.includes('&inline=true');
        const direct = openAILibraryContent(candidate);
        if ((direct || inline) && !refusedOriginal) continue;
        if ((inline || direct?.id) && expected === undefined) continue;
        if (direct) {
          if (triedLibrary.has(candidate)) continue;
          triedLibrary.add(candidate);
          stage = 'content';
          const result = await fileRequest(candidate, stage, context);
          stage = 'validation';
          return checkedFile(result, {}, file, candidate, expected);
        }
        const info = await fileRequest('/backend-api/' + candidate, stage, context);
        if (info?.content instanceof Uint8Array) {
          stage = 'validation';
          return checkedFile(info, {}, file, candidate, expected);
        }
        if (!inline) expected ??= size(info?.file_size_bytes);
        if (info?.status === 'error' || ![info?.download_url, info?.content_url].some((value) => typeof value === 'string' && value)) {
          throw new Error(t('File unavailable or expired.'));
        }
        stage = 'content';
        // A supported download URL can still return an error (e.g. 415).
        // Try a distinct content URL from the same lookup before re-resolving.
        let refused;
        for (const address of contentAddresses(info, file)) {
          const library = openAILibraryContent(address);
          if (library && triedLibrary.has(address)) continue;
          if (library) triedLibrary.add(address);
          stage = 'content';
          try {
            const result = await fileRequest(address, stage, context);
            stage = 'validation';
            return checkedFile(result, info, file, library ? address : candidate, expected);
          } catch (error) {
            if (signal.aborted || error.status === 429 || stopped || fileLimit) throw error;
            if ([404, 415, 422].includes(error.status)) refusedOriginal = true;
            // A standalone chat upload can lack a Library listing. A validated
            // viewer URL associates its exact stored ID with a Library ID.
            if (error.status === 415 && library?.id && library.id === file.id && !file.libraryId) {
              const path = '/api/library/files/' + library.libraryId + '/download';
              if (!requests.includes(path)) requests.push(path);
            }
            refused = error;
          }
        }
        if (refused) throw refused;
      } catch (error) {
        if (signal.aborted) throw error;
        error.stage = error.stage || stage;
        error.fileOnly = !stopped;
        if (error.status === 429) fileLimit = error;
        if (fileLimit || stopped) throw error;
        if ([404, 415, 422].includes(error.status)) refusedOriginal = true;
        if (stage === 'lookup' && error.status === 422 && /^[a-f0-9]{15}$/i.test(file.id) &&
            !file.libraryId && !file.sandboxPath && !file.name) {
          error.message = t('ChatGPT rejected a short file reference (HTTP 422). No stored file ID was available.');
          throw error;
        }
        // Keep the most useful error when a later fallback does not exist.
        if (!failure || stage === 'validation' || (stage === 'content' &&
            (failure.stage === 'lookup' || (!error.addressCategory && !failure.status)))) failure = error;
        if (!error.status && !file.libraryId && !file.conversationId && !file.projectId &&
            !(error.addressCategory && candidate.includes('download_intent=false'))) break;
      }
    }
    throw failure;
  }

  async function memory() {
    const result = await get('memories?include_memory_entries=true');
    if (!Array.isArray(result?.memories)) throw new Error(t('No memory list was returned.'));
    return result.memories.map(({ id, content, updated_at }) => ({ id, content, updated_at }));
  }

  return { list: (source, report) => openAIHistory(source, get, signal, report, cloudPages, cloudThreads), detail, download, memory };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { openAITarget, createOpenAIClient, dmtOpenAIRetry };
}
