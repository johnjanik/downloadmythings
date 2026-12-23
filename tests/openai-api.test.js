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
    const calls = mock(({ searchParams: q }) => {
      if (q.get('is_archived') === 'true') return json({ total: 2, items: [{ id: '2' }, { id: '3', title: 'Old' }] });
      return json({ total: 2, items: [{ id: q.get('offset') === '0' ? '1' : '2' }] });
    });
    const client = await createOpenAIClient(new AbortController().signal);
    const { rows, warnings } = await client.list('chatgpt');
    expect(rows.map((row) => [row.id, row.archived])).toEqual([['1', false], ['2', false], ['3', true]]);
    expect(warnings).toEqual([]);
    expect(calls.slice(1).map(({ url }) => url.searchParams.get('offset'))).toEqual(['0', '1', '0']);
  });

  it('uses Codex task filters and opaque cursors, and stops repeated cursors', async () => {
    const calls = mock(({ searchParams: q }) => {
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
    const calls = mock(() => (busy-- > 0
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
