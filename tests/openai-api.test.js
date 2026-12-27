import { afterEach, describe, expect, it, vi } from 'vitest';
import api from '../src/lib/openai-api.js';

const { openAITarget, createOpenAIClient, dmtOpenAIRetry } = api;
const session = { accessToken: 'fake-token', account: { id: 'workspace' } };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

afterEach(() => vi.unstubAllGlobals());

function mock(clientResponse) {
  const calls = [];
  vi.stubGlobal('fetch', async (address, init) => {
    const url = new URL(address);
    calls.push({ url, init });
    if (url.pathname === '/api/auth/session') return json(session);
    return clientResponse(url, init);
  });
  return calls;
}

describe('ChatGPT and Codex web access', () => {
  it('recognizes chat, project chat and Codex task URLs on the exact origin', () => {
    expect(openAITarget('https://chatgpt.com/c/chat-1?model=test')).toEqual({ source: 'chatgpt', id: 'chat-1' });
    expect(openAITarget('https://chatgpt.com/g/g-123-test-project/c/chat-1/')).toEqual({ source: 'chatgpt', id: 'chat-1' });
    expect(openAITarget('https://chatgpt.com/codex/tasks/task_a')).toEqual({ source: 'codex', id: 'task_a' });
    for (const url of ['https://chatgpt.com.evil.test/c/x', 'http://chatgpt.com/c/x', 'https://chatgpt.com/share/123',
      'https://user@chatgpt.com/c/x', 'https://chatgpt.com/c/..%2Ffoo', 'not a URL']) expect(openAITarget(url)).toBeNull();
  });

  it('restricts credentials to read-only requests on chatgpt.com, rejects untrusted IDs and redirects', async () => {
    const calls = mock(() => json({}));
    const client = await createOpenAIClient(new AbortController().signal);
    await client.detail({ source: 'chatgpt', id: 'abc' });
    await client.detail({ source: 'codex', id: 'task_xyz' });
    for (const id of ['..', 'a/b', '?a', 'https://example.com/']) {
      await expect(client.detail({ source: 'chatgpt', id })).rejects.toThrow('Invalid');
    }
    expect(calls.map(({ url }) => url.pathname)).toEqual(['/api/auth/session', '/backend-api/conversation/abc', '/backend-api/wham/tasks/task_xyz']);
    for (const { url, init } of calls) {
      expect(url.origin).toBe('https://chatgpt.com');
      expect(init).toMatchObject({ method: 'GET', credentials: 'include', redirect: 'error', cache: 'no-store' });
    }
    expect(calls[0].init.headers.Authorization).toBeUndefined();
    expect(calls[1].init.headers).toMatchObject({ Authorization: 'Bearer fake-token', 'ChatGPT-Account-Id': 'workspace' });
    expect(JSON.stringify(client)).not.toContain('fake-token');
  });

  it('uses actual ChatGPT page lengths, includes archives and deduplicates overlapping results', async () => {
    const calls = mock(({ pathname, searchParams: q }) => {
      if (pathname.endsWith('/sidebar')) return json({ items: [], cursor: null });
      if (q.get('is_archived') === 'true') return json({ total: 2, items: [{ id: '2' }, { id: '3', title: 'Old' }] });
      return json({ total: 2, items: [{ id: q.get('offset') === '0' ? '1' : '2' }] });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('chatgpt');
    expect(rows.map((row) => [row.id, row.archived])).toEqual([['1', false], ['2', false], ['3', true]]);
    expect(warnings).toEqual([]);
    expect(calls.slice(1).map(({ url }) => url.searchParams.get('offset'))).toEqual(['0', '1', '0', null]);
  });

  it('loads both Codex lists after multiple ChatGPT pages despite a smaller Codex page limit', async () => {
    const calls = mock(({ pathname, searchParams: q }) => {
      if (pathname === '/backend-api/conversations' && q.get('is_archived') === 'false') {
        return json({ items: [{ id: 'chat-' + q.get('offset') }], total: 3 });
      }
      if (pathname !== '/backend-api/wham/tasks/list') return json({ items: [], cursor: null });
      const filter = q.get('task_filter');
      const limit = Number(q.get('limit'));
      if (limit < 1 || limit > 19) return json({ detail: 'invalid page size' }, 400);
      const start = Number(q.get('cursor'));
      const count = Math.min(limit, 41 - start);
      const items = Array.from({ length: count }, (_, i) => ({ id: filter + '-' + (start + i) }));
      return json({ items, cursor: start + count < 41 ? String(start + count) : null });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('all');
    expect(warnings).toEqual([]);
    expect(rows.filter((item) => item.source === 'chatgpt')).toHaveLength(3);
    for (const archived of [false, true]) {
      const tasks = rows.filter((item) => item.source === 'codex' && item.archived === archived);
      expect(tasks).toHaveLength(41);
      expect(tasks[40].id).toBe(archived ? 'archived-40' : 'current-40');
    }
    expect(calls.filter(({ url }) => url.pathname.endsWith('/conversations'))
      .every(({ url }) => url.searchParams.get('limit') === '50')).toBe(true);
  });

  it('can switch to the Codex default page size without losing the failing cursor or archive filter', async () => {
    const calls = mock(({ pathname, searchParams: q }) => {
      if (pathname.endsWith('/environments')) return json([]);
      if (q.get('task_filter') === 'current') return json({ items: [], cursor: null });
      if (!q.has('cursor')) return json({ items: [{ id: 'first' }], cursor: 'abc+/=' });
      if (q.has('limit')) return json({}, 400);
      if (q.get('cursor') === 'abc+/=') return json({ items: [{ id: 'next' }], cursor: 'last' });
      return json({ items: [{ id: 'last' }], cursor: null });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('codex');
    expect(warnings).toEqual([]);
    expect(rows.map((item) => item.id)).toEqual(['first', 'next', 'last']);
    expect(rows.every((item) => item.archived)).toBe(true);
    expect(calls.slice(3, -1).map(({ url }) => [url.searchParams.get('cursor'), url.searchParams.get('limit')]))
      .toEqual([['abc+/=', '19'], ['abc+/=', null], ['last', null]]);
  });

  it('keeps partial Codex results and reports a persistent HTTP 400 after one fallback', async () => {
    const calls = mock(({ pathname, searchParams: q }) => {
      if (pathname.endsWith('/environments')) return json([]);
      if (q.get('task_filter') === 'archived') return json({ items: [{ id: 'old' }], cursor: null });
      return q.has('cursor') ? json({ detail: 'private' }, 400) : json({ items: [{ id: 'new' }], cursor: 'opaque' });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('codex');
    expect(rows.map((item) => item.id)).toEqual(['new', 'old']);
    expect(calls.filter(({ url }) => url.pathname.endsWith('/tasks/list'))).toHaveLength(4);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Active.*400/);
    expect(warnings[0]).not.toMatch(/private|opaque/);
  });

  it('uses Codex task filters and opaque cursors, and stops repeated cursors', async () => {
    const calls = mock(({ pathname, searchParams: q }) => {
      if (pathname.endsWith('/environments')) return json([]);
      if (q.get('task_filter') === 'archived') return json({ items: [{ id: 'task_3' }], cursor: null });
      return json({ items: [{ id: q.has('cursor') ? 'task_2' : 'task_1' }], cursor: 'abc+/=' });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('codex');
    expect(calls[1].url.pathname).toBe('/backend-api/wham/tasks/list');
    expect(calls[1].url.searchParams.get('task_filter')).toBe('current');
    expect(calls[2].url.searchParams.get('cursor')).toBe('abc+/=');
    expect(rows.map((row) => row.id)).toEqual(['task_1', 'task_2', 'task_3']);
    expect(rows[2].archived).toBe(true);
    expect(warnings[0]).toMatch(/Active.*cursor/);
  });

  it('reports partial history and never leaks the error response body', async () => {
    mock(({ searchParams: q }) => q.get('is_archived') === 'true'
      ? json({ detail: 'confidential error' }, 403) : json({ items: [{ id: 'a' }] }));
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('chatgpt');
    expect(rows).toHaveLength(1);
    expect(warnings[0]).toMatch(/Archived.*403/);
    expect(warnings[0]).not.toContain('confidential');
  });

  it('does not retry a refused session or a login page, and retries a busy answer only a few times', async () => {
    vi.stubGlobal('fetch', async () => json({}));
    await expect(createOpenAIClient(new AbortController().signal)).rejects.toThrow('Sign in');
    vi.stubGlobal('fetch', async () => new Response('<html>login</html>'));
    await expect(createOpenAIClient(new AbortController().signal)).rejects.toThrow('Expected JSON');
    dmtOpenAIRetry.baseMs = 1;
    const calls = mock(() => json({}, 429));
    const client = await createOpenAIClient(new AbortController().signal);
    await expect(client.list('codex')).rejects.toThrow('429');
    expect(calls).toHaveLength(2 + dmtOpenAIRetry.attempts); // the session, the first try and each retry; no archive request after
  });

  it('carries on after a rate limit once the site answers again, waiting as long as it asked', async () => {
    let busy = 2;
    const calls = mock(({ pathname }) => pathname.endsWith('/sidebar') ? json({ items: [] }) : (busy-- > 0
      ? new Response('{}', { status: 429, headers: { 'retry-after': '0.001' } })
      : json({ items: [{ id: 'chat-1', title: 'One' }], total: 1 })));
    const client = await createOpenAIClient(new AbortController().signal);
    const result = await client.list('chatgpt');
    expect(result.rows.map((row) => row.id)).toEqual(['chat-1']);
    expect(result.warnings).toEqual([]);
    expect(calls.length).toBeGreaterThan(3);
  });

  it('stops waiting for a retry the moment the export is cancelled', async () => {
    dmtOpenAIRetry.baseMs = 60000;
    const controller = new AbortController();
    mock(() => json({}, 429));
    const client = await createOpenAIClient(controller.signal);
    const pending = client.list('chatgpt');
    setTimeout(() => controller.abort(), 5);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    dmtOpenAIRetry.baseMs = 5000;
  });

  it('aborts an in-flight request with no next page or archive request', async () => {
    const controller = new AbortController();
    const calls = mock((url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
    }));
    const client = await createOpenAIClient(controller.signal);
    const pending = client.list('chatgpt');
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(2);
  });
});

describe('complete web exports', () => {
  it('returns an empty Codex list after all task lists succeed and retains its coverage note', async () => {
    const calls = mock(({ pathname }) => pathname.endsWith('/environments') ? json([]) : json({ items: [] }));
    const client = await createOpenAIClient(new AbortController().signal);
    const result = await client.list('codex');
    expect(result.rows).toEqual([]);
    expect(result.codexNotice).toContain('No Codex cloud tasks');
    expect(result.warnings).toEqual([result.codexNotice]);
    expect(calls.filter(({ url }) => url.pathname.endsWith('/tasks/list'))
      .map(({ url }) => url.searchParams.get('task_filter'))).toEqual(['current', 'archived', 'all']);
  });

  it('keeps a failing Codex lookup distinct from an empty result while preserving ChatGPT history', async () => {
    mock(({ pathname, searchParams }) => {
      if (searchParams.get('is_archived') === 'false') return json({ items: [{ id: 'chat' }] });
      if (searchParams.get('task_filter') === 'archived') return json({}, 403);
      if (pathname.endsWith('/environments')) return json([]);
      return json({ items: [] });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const result = await client.list('all');
    expect(result.rows.map((row) => row.id)).toEqual(['chat']);
    expect(result.codexNotice).toBe('');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/codex.*Archived.*403/);
  });

  it('keeps valid items after malformed entries and skips external Library folders', async () => {
    const calls = mock(({ pathname, searchParams }) => {
      if (pathname.endsWith('/nodes')) return json({ items: [
        { id: 'provider:folder', provider: 'external', kind: 'directory' },
        { id: 'libfile_123', kind: 'file', name: 'Notes.txt' }
      ] });
      if (searchParams.get('is_archived') === 'false') return json({ items: [null, { id: '../invalid' }, { id: 'good' }] });
      return json({ items: [] });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('all');
    expect(rows.map((row) => row.id)).toEqual(['good', 'libfile_123']);
    expect(warnings).toContain('Skipped 2 unrecognized web items.');
    expect(warnings[0]).toContain('No Codex cloud tasks');
    expect(calls.some(({ url }) => url.searchParams.has('parent_directory_id'))).toBe(false);
  });

  it('combines projects, histories, nested Library files and images across independent cursors', async () => {
    const calls = mock(({ pathname, searchParams: q }) => {
      const empty = { items: [], cursor: null };
      switch (pathname.slice('/backend-api/'.length)) {
        case 'wham/environments': return json([]);
        case 'conversations': return json(q.get('is_archived') === 'true' ? { items: [{ id: 'shared' }] } : empty);
        case 'wham/tasks/list': return json(q.get('task_filter') === 'current' ? { items: [{ id: 'shared' }] } : empty);
        case 'gizmos/snorlax/sidebar':
          return json(q.has('cursor') ? empty : { items: [
            { gizmo: { gizmo: { id: 'g-p-alpha', display: { name: 'Project A' } } } },
            { gizmo: { gizmo: { id: 'g-p-beta' } } }
          ], cursor: 2 });
        case 'gizmos/g-p-alpha/conversations':
          return json(q.get('cursor') === '0'
            ? { items: [{ id: 'shared' }], cursor: 'more+/=' }
            : { items: [{ id: 'project-only' }], cursor: null });
        case 'gizmos/g-p-beta/conversations': return json({ private: 'never copy' }, 403);
        case 'files/library/nodes':
          return json(q.has('parent_directory_id')
            ? { items: [{ id: 'item', file_id: 'file-abc', name: 'Sheet.xlsx', kind: 'file' },
              { id: 'folder', kind: 'directory' }], cursor: null }
            : { items: [{ id: 'folder', kind: 'directory', name: 'Budget' }], cursor: null });
        case 'my/recent/image_gen': return json(q.has('after')
          ? { items: [{ id: 'img', url: '/backend-api/estuary/content?id=file_pic&sig=secret' }], cursor: null }
          : { items: [{ id: 'file-abc' }], cursor: 'next' });
        default: throw new Error('Unexpected request');
      }
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('all');
    expect(rows.map((row) => row.source + ':' + row.id)).toEqual([
      'chatgpt:shared', 'codex:shared', 'project:g-p-alpha', 'project:g-p-beta',
      'chatgpt:project-only', 'file:file-abc', 'file:file_pic'
    ]);
    expect(rows[0]).toMatchObject({ archived: true, project: { title: 'Project A' } });
    expect(rows[5].folders[0].title).toBe('Budget');
    expect(calls.some(({ url }) => url.searchParams.get('cursor') === 'more+/=')).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/g-p-beta.*403/);
    expect(JSON.stringify({ rows, warnings })).not.toMatch(/secret|never copy/);
  });

  it('follows task summaries to the full turn tree and keeps current turns on failure', async () => {
    const calls = mock(({ pathname }) => {
      if (pathname.endsWith('one/turns')) return json({ current_turn_id: 'a', turn_mapping: { a: { turn: { id: 'a' } } } });
      if (pathname.endsWith('/turns')) return json({ private: 'secret' }, 403);
      return json({ task: { title: 'Task' }, current_assistant_turn: { id: 'a' } });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    expect(await client.detail({ source: 'codex', id: 'one' })).toMatchObject({
      current_turn_id: 'a', turn_mapping: { a: { turn: { id: 'a' } } }, task: { title: 'Task' }
    });
    const partial = await client.detail({ source: 'codex', id: 'two' });
    expect(partial.current_assistant_turn.id).toBe('a');
    expect(partial.historyWarning).toContain('403');
    expect(partial.historyWarning).not.toContain('secret');
    expect(calls[4].url.pathname).toBe('/backend-api/wham/tasks/two/turns');
  });

  it('resolves file and sandbox IDs as signed-in reads, fetches exact bytes without credentials', async () => {
    const calls = mock(({ pathname }) => pathname.endsWith('/estuary/content')
      ? new Response(new Uint8Array([0, 255, 17]), { headers: { 'Content-Type': 'image/png' } })
      : json({ file_name: 'image.png', download_url: 'https://chatgpt.com/backend-api/estuary/content?id=file-1&sig=a%2Bb' }));
    const client = await createOpenAIClient(new AbortController().signal);
    const result = await client.download({ id: 'file-1', conversationId: 'chat' });
    expect([...result.content]).toEqual([0, 255, 17]);
    expect(result.mime).toBe('image/png');
    expect(JSON.stringify(result)).not.toContain('sig');
    expect(calls[1].url.pathname).toBe('/backend-api/files/download/file-1');
    expect(calls[1].url.searchParams.get('conversation_id')).toBe('chat');
    expect(calls[1].init.headers.Authorization).toBe('Bearer fake-token');
    expect(calls[2].url.search).toBe('?id=file-1&sig=a%2Bb');
    expect(calls[2].init).toMatchObject({ credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
    expect(calls[2].init.headers).toEqual({});
    await client.download({ messageId: 'reply-2', conversationId: 'chat', sandboxPath: '/mnt/data/a & b.pdf' });
    expect(calls[3].url.pathname).toBe('/backend-api/conversation/chat/interpreter/download');
    expect(Object.fromEntries(calls[3].url.searchParams)).toEqual({ message_id: 'reply-2', sandbox_path: '/mnt/data/a & b.pdf' });
  });

  it('rejects malformed IDs, paths, unrelated APIs and untrusted signed addresses before requesting them', async () => {
    let url;
    const calls = mock(() => json({ download_url: url, error_message: 'secret' }));
    const client = await createOpenAIClient(new AbortController().signal);
    for (const path of ['/etc/hosts', '/mnt/data/../../other', '/mnt/data/..\\evil', '/mnt/data/a\nb']) {
      await expect(client.download({ conversationId: 'a', messageId: 'b', sandboxPath: path })).rejects.toThrow('Invalid');
    }
    await expect(client.download({ id: '../bad' })).rejects.toThrow('invalid');
    expect(calls.length).toBe(1);
    for (url of ['https://secret@chatgpt.com/backend-api/estuary/content', '//evil.test/backend-api/estuary/content',
      '//chatgpt.com/estuary/content', 'https://chatgpt.com.example.org/backend-api/estuary/decryption_proxy?token=private',
      '/backend-api/estuary/decryption_proxy/extra', '/estuary/content-other', '/backend-api/estuary/public_content/enc/a%2Fb',
      '/backend-api/estuary/public_content/enc/', '/estuary/public_content/enc/x/other',
      'https://chatgpt.com:8443/estuary/content', '/api/../estuary/content', '/api/%2E%2e/estuary/content',
      'http://chatgpt.com/backend-api/estuary/content', '/api/auth/session', '/backend-api/conversation/other', null]) {
      await expect(client.download({ id: 'file_1' })).rejects.toThrow(/Unsupported|unavailable/);
    }
    expect(calls.slice(1).every(({ url }) => url.pathname === '/backend-api/files/download/file_1')).toBe(true);
  });

  it('normalizes supported same-site delivery links while preserving signed parameters and withholding credentials', async () => {
    const query = '?token=test%2F%2B%3D&x=1+2&x=3';
    let link;
    const calls = mock(({ pathname }) => pathname.includes('/files/download/')
      ? json({ download_url: link + query }) : new Response('original'));
    const client = await createOpenAIClient(new AbortController().signal);
    for (const [url, expected] of [
      ['https://chatgpt.com/backend-api/estuary/decryption_proxy', 'decryption_proxy'],
      ['/estuary/decryption_proxy', 'decryption_proxy'],
      ['/__codex-api/estuary/content', 'content'],
      ['estuary/content/', 'content/'],
      ['/backend-api/estuary/public_content/enc/abc-123_X', 'public_content/enc/abc-123_X']
    ]) {
      link = url;
      const result = await client.download({ id: 'file-a' });
      expect(new TextDecoder().decode(result.content)).toBe('original');
      const { url: target, init } = calls.at(-1);
      expect(target.href).toBe('https://chatgpt.com/backend-api/estuary/' + expected + query);
      expect(init).toMatchObject({ method: 'GET', credentials: 'omit', headers: {}, redirect: 'error' });
      expect(JSON.stringify(result)).not.toMatch(/token=|estuary/);
    }
  });

  it('tries the alternate link when the first content is truncated and does not accept an incomplete original', async () => {
    let truncated = false;
    mock(({ pathname }) => {
      if (pathname.endsWith('/estuary/content')) return new Response('sm');
      if (pathname.endsWith('/decryption_proxy')) return new Response(truncated ? 'sma' : 'small');
      return json({ file_size_bytes: 5, download_url: '/estuary/content?id=file-a', content_url: '/estuary/decryption_proxy?token=secret' });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    expect(new TextDecoder().decode((await client.download({ id: 'file-a' })).content)).toBe('small');
    truncated = true;
    await expect(client.download({ id: 'file-b' })).rejects.toMatchObject({ stage: 'validation' });
  });

  it('uses the second approved URL after HTTP 415, but stops both routes on a rate limit', async () => {
    let status = 415;
    const calls = mock(({ pathname }) => {
      if (pathname.endsWith('/estuary/content')) {
        return new Response(null, { status, headers: { 'Retry-After': '300' } });
      }
      if (pathname.endsWith('/decryption_proxy')) return new Response('const i = 1;');
      return json({ download_url: '/backend-api/estuary/content?id=file-a', content_url: '/estuary/decryption_proxy?token=secret' });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const file = await client.download({ id: 'file-a', name: 'a.js' });
    expect(new TextDecoder().decode(file.content)).toBe('const i = 1;');
    status = 429;
    await expect(client.download({ id: 'file-b' })).rejects.toMatchObject({ status: 429, stage: 'content' });
    expect(calls.filter(({ url }) => url.pathname.endsWith('/decryption_proxy'))).toHaveLength(1);
  });

  it('requests the original or an alternate supported address without following unsafe links', async () => {
    const unsupported = 'https://oaisdmntprcentralus.blob.core.windows.net/object?sig=private';
    const safe = '/backend-api/estuary/content?id=file-a';
    const calls = mock(({ pathname, searchParams }) => {
      if (pathname.endsWith('/estuary/content')) return new Response('original');
      if (pathname.endsWith('/file-a') && searchParams.get('download_intent') === 'true') return json({ download_url: safe });
      if (pathname.endsWith('/file-b')) return json({ download_url: unsupported, content_url: safe });
      return json({ download_url: unsupported });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    for (const id of ['file-a', 'file-b']) {
      const file = await client.download({ id });
      expect(new TextDecoder().decode(file.content)).toBe('original');
    }
    expect(calls.filter(({ url }) => url.pathname.endsWith('/file-a'))).toHaveLength(2);
    expect(calls.filter(({ url }) => url.pathname.endsWith('/file-b'))).toHaveLength(1);
    const error = await client.download({ id: 'file-c' }).catch((e) => e);
    expect(error).toMatchObject({ stage: 'content', addressCategory: 'regional-storage' });
    expect(error.message + JSON.stringify(error)).not.toMatch(/sig|private|blob\.core/);
    expect(calls.every(({ url }) => url.origin === 'https://chatgpt.com')).toBe(true);
  });

  it('uses the Library content endpoint for a native file that only has a Library ID', async () => {
    const calls = mock(({ pathname }) => pathname.endsWith('/content_url')
      ? json({ content_url: '/backend-api/estuary/content?id=abc' }) : new Response('hello'));
    const client = await createOpenAIClient(new AbortController().signal);
    const file = await client.download({ libraryId: 'libfile_1', id: 'libfile_1' });
    expect(new TextDecoder().decode(file.content)).toBe('hello');
    expect(calls[1].url.pathname).toBe('/backend-api/files/library/files/libfile_1/content_url');
    expect(calls[2].init.headers).toEqual({});
  });

  it('makes no further requests after sign-out on an optional list or file request', async () => {
    const calls = mock(({ pathname }) => pathname.endsWith('/conversations') ? json({ items: [{ id: 'chat1' }] }) : json({}, 401));
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('all');
    expect(rows.length).toBe(1);
    expect(warnings.join(' ')).toMatch(/401.*not requested/);
    await expect(client.download({ id: 'file_1' })).rejects.toMatchObject({ status: 401 });
    expect(calls.map(({ url }) => url.pathname)).toEqual(['/api/auth/session', '/backend-api/conversations',
      '/backend-api/conversations', '/backend-api/wham/tasks/list', '/api/auth/session']);
  });
});
