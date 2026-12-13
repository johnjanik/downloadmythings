import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import account from '../src/lib/account.js';
import api from '../src/lib/api.js';
import code from '../src/lib/code.js';

const JSZip = createRequire(import.meta.url)('../src/vendor/jszip.min.js');
const { exportEverything, describeAccountExport } = account;
const { listCodeSessions, listCodeSessionEvents, isCodePath, codeGet, codeSessionFilePath } = api;
const {
  readCodeEvent, readCodeSession, findCodeSessionFiles, renderCodeSession, collectCodeSession, pickCodeSessions,
  describeCodeExport, exportCodeSessions, exportCodeSessionToFile, commonDirectory, codeFileRelativePath, codeFence,
  codeSessionRepository, isChatBackingSession,
} = code;

const ORG = 'org-1';
let saved;

const session = {
  id: 'session_01', title: 'Fix the login bug', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T11:30:00Z',
  session_context: {
    model: 'claude-opus-5-5',
    sources: [{ type: 'git_repository', url: 'https://github.com/acme/shop.git' }],
    outcomes: [{ type: 'git_repository', git_info: { repo: 'acme/shop', branches: ['claude/fix-login'] } }],
  },
};

// The stream of a short session, in the shape claude.ai returns: each event is its payload plus created_at
const user = (uuid, content, extra = {}) => ({ type: 'user', uuid, created_at: '2026-12-01T10:00:00Z', message: { role: 'user', content }, parent_tool_use_id: null, ...extra });
const assistant = (uuid, messageId, content, extra = {}) => ({
  type: 'assistant', uuid, created_at: '2026-12-01T10:01:00Z', parent_tool_use_id: null,
  message: { id: messageId, role: 'assistant', model: 'claude-opus-5-5', content }, ...extra,
});
const result = (uuid, toolUseId, content, extra = {}) => user(uuid, [{ type: 'tool_result', tool_use_id: toolUseId, content, ...extra }]);

const events = () => [
  { type: 'system', subtype: 'init', uuid: 'e0', created_at: '2026-12-01T10:00:00Z' },
  user('e1', 'Fix the login bug and show me a report'),
  assistant('e2', 'msg-1', [{ type: 'thinking', thinking: 'Look at auth first.' }]),
  assistant('e3', 'msg-1', [{ type: 'text', text: 'I will look at the auth module.' }]),
  assistant('e4', 'msg-1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }]),
  result('e5', 't1', '2 failed\n```\nstack\n```'),
  assistant('e6', 'msg-2', [{ type: 'tool_use', id: 't2', name: 'Write', input: { file_path: '/home/user/shop/src/auth.js', content: 'export const login = 1;\n' } }]),
  result('e7', 't2', 'File created'),
  assistant('e8', 'msg-3', [{ type: 'tool_use', id: 't3', name: 'Edit', input: { file_path: '/home/user/shop/src/auth.js', old_string: 'login = 1', new_string: 'login = 2' } }]),
  result('e9', 't3', 'Edited'),
  // An edit that failed is not applied
  assistant('e10', 'msg-4', [{ type: 'tool_use', id: 't4', name: 'Edit', input: { file_path: '/home/user/shop/src/auth.js', old_string: 'login = 2', new_string: 'BROKEN' } }]),
  result('e11', 't4', 'String not found', { is_error: true }),
  // A file that existed before the session: only edited, never written in full
  assistant('e12', 'msg-5', [{ type: 'tool_use', id: 't5', name: 'Edit', input: { file_path: '/home/user/shop/README.md', old_string: 'a', new_string: 'b' } }]),
  result('e13', 't5', 'Edited'),
  assistant('e14', 'msg-6', [{ type: 'tool_use', id: 't6', name: 'Write', input: { file_path: '/home/user/shop/report.html', content: '<h1>Report v1</h1>' } }]),
  result('e15', 't6', 'File created'),
  assistant('e16', 'msg-7', [{ type: 'tool_use', id: 't7', name: 'Artifact', input: { file_path: '/home/user/shop/report.html', icon: 'chart' } }]),
  result('e17', 't7', 'Published at https://claude.ai/code/artifact/11111111-2222-4333-8444-555555555555.'),
  assistant('e18', 'msg-8', [{ type: 'tool_use', id: 't8', name: 'Artifact', input: { file_path: '/home/user/shop/report.html', edits: [{ old_str: 'v1', new_str: 'v2' }] } }]),
  result('e19', 't8', 'Updated https://claude.ai/code/artifact/11111111-2222-4333-8444-555555555555'),
  assistant('e20', 'msg-9', [{ type: 'tool_use', id: 't9', name: 'SendUserFile', input: { files: ['/home/user/shop/out/summary.pdf'] } }]),
  { ...result('e21', 't9', 'Sent 1 file'), tool_use_result: { file_deliveries: [{ file_uuid: 'file-9', path: '/home/user/shop/out/summary.pdf' }] } },
  // A helper Claude started: its messages carry the ID of the call that started it
  assistant('e22', 'msg-10', [{ type: 'tool_use', id: 't10', name: 'Agent', input: { prompt: 'Check the docs' } }]),
  assistant('e23', 'msg-a1', [{ type: 'text', text: 'The docs are fine.' }], { parent_tool_use_id: 't10' }),
  assistant('e24', 'msg-a2', [{ type: 'tool_use', id: 't11', name: 'Write', input: { file_path: '/home/user/shop/docs/notes.md', content: '# Notes' } }], { parent_tool_use_id: 't10' }),
  result('e25', 't10', 'Docs checked'),
  assistant('e26', 'msg-11', [{ type: 'text', text: 'All done.' }]),
  assistant('e26', 'msg-11', [{ type: 'text', text: 'All done.' }]), // the same event delivered twice
];

const json = (body) => () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const bytes = (body, type) => () => new Response(body, { headers: { 'content-type': type } });
function stubClaude(routes) {
  const requested = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const parsed = new URL(url);
    requested.push(parsed.pathname + parsed.search);
    const make = routes[parsed.pathname + parsed.search] || routes[parsed.pathname];
    return make ? make(parsed, init) : new Response('{}', { status: 404 });
  }));
  return requested;
}
const entriesOf = async (file) => {
  const archive = await JSZip.loadAsync(await file.blob.arrayBuffer());
  return { archive, names: Object.keys(archive.files).filter((n) => !archive.files[n].dir).sort() };
};

beforeEach(() => {
  saved = [];
  vi.stubGlobal('JSZip', JSZip);
  vi.stubGlobal('FileReader', class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buffer) => { this.result = buffer; this.onload({ target: this }); }, (error) => { this.error = error; this.onerror({ target: this }); });
    }
  });
  vi.stubGlobal('downloadFile', vi.fn((blob, name) => { saved.push({ name, blob }); }));
  const store = {};
  vi.stubGlobal('chrome', { storage: { local: { get: (keys, cb) => cb({ ...store }), set: (items, cb) => { Object.assign(store, items); if (cb) cb(); } } } });
});
afterEach(() => vi.unstubAllGlobals());

describe('reading a Code session', () => {
  it('reads an event out of whichever wrapper it arrives in', () => {
    const bare = { type: 'user', uuid: 'u1', created_at: '2026-12-01T10:00:00Z', message: { role: 'user', content: 'hi' } };
    const expected = { type: 'user', uuid: 'u1', at: '2026-12-01T10:00:00Z', content: [{ type: 'text', text: 'hi' }] };
    expect(readCodeEvent(bare)).toMatchObject(expected);
    expect(readCodeEvent({ event_id: 'x', created_at: '2026-12-01T10:00:00Z', payload: { type: 'user', uuid: 'u1', message: { content: 'hi' } } })).toMatchObject(expected);
    expect(readCodeEvent({ created_at: '2026-12-01T10:00:00Z', user: { uuid: 'u1', message: { content: 'hi' } } })).toMatchObject(expected);
    expect(readCodeEvent({ type: 'user', uuid: 'u1', timestamp: '2026-12-01T10:00:00Z', message: { content: [{ type: 'text', text: 'hi' }] } })).toMatchObject(expected);
    expect(readCodeEvent(null)).toBeNull();
  });

  it('puts a reply sent in parts back together, and keeps helpers apart', () => {
    const parsed = readCodeSession(events());
    expect(parsed.turns[0]).toMatchObject({ role: 'user', blocks: [{ kind: 'text', text: 'Fix the login bug and show me a report' }] });
    expect(parsed.turns[1].blocks.map((b) => b.kind)).toEqual(['thinking', 'text', 'tool']);
    expect(parsed.turns.filter((turn) => turn.blocks.some((b) => b.text === 'All done.'))).toHaveLength(1);
    expect(parsed.subagents).toHaveLength(1);
    expect(parsed.subagents[0].turns[0].blocks[0].text).toBe('The docs are fine.');
    expect(parsed.results.get('t1')).toEqual({ text: '2 failed\n```\nstack\n```', isError: false });
    expect(parsed.results.get('t4').isError).toBe(true);
    expect(parsed.deliveries).toEqual([{ fileUuid: 'file-9', path: '/home/user/shop/out/summary.pdf' }]);
    expect(parsed.model).toBe('claude-opus-5-5');
  });

  it('labels what the app added and what was compacted', () => {
    const parsed = readCodeSession([
      user('a', 'reminder text', { isSynthetic: true }),
      user('b', 'Earlier: the user asked for X', { isCompactSummary: true }),
      user('c', 'Carry on'),
    ]);
    expect(parsed.turns.map((turn) => turn.role)).toEqual(['note', 'summary', 'user']);
  });

  it('rebuilds the files Claude wrote and the pages it published', () => {
    const found = findCodeSessionFiles(readCodeSession(events()));
    expect(found.artifacts).toEqual([{
      path: '/home/user/shop/report.html', content: '<h1>Report v2</h1>', incomplete: false,
      url: 'https://claude.ai/code/artifact/11111111-2222-4333-8444-555555555555',
    }]);
    // The failed edit is not applied; the file only edited is left out; the helper's file is in
    expect(found.written).toEqual([
      { path: '/home/user/shop/src/auth.js', content: 'export const login = 2;\n', incomplete: false },
      { path: '/home/user/shop/docs/notes.md', content: '# Notes', incomplete: false },
    ]);
  });

  it('marks a file whose later edit cannot be applied, and a page not written with Write', () => {
    const found = findCodeSessionFiles(readCodeSession([
      assistant('1', 'm1', [{ type: 'tool_use', id: 'a', name: 'Write', input: { file_path: '/w/a.txt', content: 'one' } }]),
      assistant('2', 'm2', [{ type: 'tool_use', id: 'b', name: 'Edit', input: { file_path: '/w/a.txt', old_string: 'nine', new_string: 'ten' } }]),
      assistant('3', 'm3', [{ type: 'tool_use', id: 'c', name: 'MultiEdit', input: { file_path: '/w/a.txt', edits: [{ old_string: 'one', new_string: 'two' }] } }]),
      assistant('4', 'm4', [{ type: 'tool_use', id: 'd', name: 'Artifact', input: { file_path: '/w/built.html' } }]),
      assistant('5', 'm5', [{ type: 'tool_use', id: 'e', name: 'Artifact', input: { action: 'list' } }]),
    ]));
    expect(found.written).toEqual([{ path: '/w/a.txt', content: 'two', incomplete: true }]);
    expect(found.artifacts).toEqual([{ path: '/w/built.html', content: null, incomplete: false, url: '' }]);
  });

  it('works out where files go inside the ZIP', () => {
    expect(commonDirectory(['/home/user/shop/src/auth.js', '/home/user/shop/docs/notes.md'])).toBe('/home/user/shop/');
    expect(commonDirectory(['/a/b.txt'])).toBe('/a/');
    expect(commonDirectory([])).toBe('');
    expect(codeFileRelativePath('/home/user/shop/src/auth.js', '/home/user/shop/')).toBe('src/auth.js');
    expect(codeFileRelativePath('/tmp/../etc/pa:ss', '')).toBe('tmp/etc/pa_ss');
  });

  it('reads the repository and tells a chat\'s engine room from a real session', () => {
    expect(codeSessionRepository(session)).toEqual({ repository: 'acme/shop', branches: ['claude/fix-login'] });
    expect(codeSessionRepository({ session_context: { sources: [{ url: 'https://github.com/acme/site.git' }] } })).toEqual({ repository: 'acme/site', branches: [] });
    expect(isChatBackingSession({ id: 's', tags: ['bard-conversation:abc'] })).toBe(true);
    expect(pickCodeSessions([session, { id: 's2', tags: ['bard-conversation:abc'] }, { title: 'no id' }, null])).toEqual([session]);
    expect(pickCodeSessions([session, { id: 'old', updated_at: '2025-01-01T00:00:00Z' }], '2026-01-01', '')).toEqual([session]);
  });
});

describe('a Code session transcript', () => {
  it('is readable Markdown: who said what, each tool call and its result', () => {
    const all = events();
    const { content, ext } = renderCodeSession(session, all, readCodeSession(all), { format: 'markdown', includeMetadata: true });
    expect(ext).toBe('md');
    expect(content.startsWith('# Fix the login bug\n\n**Claude Code session:** session_01')).toBe(true);
    expect(content).toContain('**Link:** https://claude.ai/code/session_01');
    expect(content).toContain('**Repository:** acme/shop');
    expect(content).toContain('## User · 2026-12-01 10:00\n\nFix the login bug and show me a report');
    expect(content).toContain('**Tool: Bash: Run the tests**\n\n```bash\nnpm test\n```');
    // A result that holds a code fence gets a longer one around it
    expect(content).toContain('Result:\n\n````\n2 failed\n```\nstack\n```\n````');
    expect(content).toContain('Error:\n\n```\nString not found\n```');
    expect(content).toContain('**Tool: Edit /home/user/shop/src/auth.js**\n\n```diff\n- login = 1\n+ login = 2\n```');
    expect(content).toContain('# Subagent 1\n\n## Claude · 2026-12-01 10:01\n\nThe docs are fine.');
    expect(content).not.toContain('Look at auth first.');
    expect(codeFence('a ```` b', 'js')).toBe('`````js\na ```` b\n`````');
  });

  it('follows the export settings: thinking, front matter, plain text, JSON', () => {
    const all = events();
    const parsed = readCodeSession(all);
    const withThinking = renderCodeSession(session, all, parsed, { format: 'markdown', includeThinking: true, frontMatter: true }).content;
    expect(withThinking.startsWith('---\ntitle: "Fix the login bug"\n')).toBe(true);
    expect(withThinking).toContain('source: "https://claude.ai/code/session_01"');
    expect(withThinking).toContain('> **Thinking**\n>\n> Look at auth first.');

    const text = renderCodeSession(session, all, parsed, { format: 'text' });
    expect(text.ext).toBe('txt');
    expect(text.content).toContain('User (2026-12-01 10:00):\n\nFix the login bug');
    expect(text.content).toContain('[Tool: Bash: Run the tests]\n\nnpm test');
    expect(text.content).not.toContain('**');

    const raw = renderCodeSession(session, all, parsed, { format: 'json' });
    expect(raw.ext).toBe('json');
    expect(JSON.parse(raw.content)).toEqual({ session, events: all });
  });

  it('clips a very long tool result and says so', () => {
    const all = [assistant('1', 'm', [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'cat big' } }]), result('2', 't', 'x'.repeat(5000))];
    const { content } = renderCodeSession(session, all, readCodeSession(all), { format: 'markdown' });
    expect(content).toContain(`${'x'.repeat(4000)}\n[1000 more characters; the JSON format holds all of it]`);
  });
});

describe('the Code session calls', () => {
  it('only reach the session addresses, with the headers the Code page sends', async () => {
    expect(isCodePath('/v1/sessions')).toBe(true);
    expect(isCodePath('/v1/sessions/session_01/events?limit=5')).toBe(true);
    expect(isCodePath('/v1/code/sessions?tags=x')).toBe(true);
    expect(isCodePath('/v1/messages')).toBe(false);
    expect(isCodePath('/api/organizations')).toBe(false);
    await expect(codeGet(ORG, '/v1/messages')).rejects.toThrow();
    expect(codeSessionFilePath('session_01', '/mnt/user-data/outputs/a b.txt')).toBe('/v1/code/sessions/session_01/file?path=%2Fmnt%2Fuser-data%2Foutputs%2Fa%20b.txt');

    stubClaude({ '/v1/sessions': json({ data: [session], has_more: false }) });
    expect(await listCodeSessions(ORG)).toEqual([session]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://claude.ai/v1/sessions?limit=100');
    expect(init.credentials).toBe('include');
    expect(init.headers).toMatchObject({
      'anthropic-version': '2023-06-01', 'anthropic-beta': 'ccr-byoc-2025-07-29', 'anthropic-client-feature': 'ccr', 'x-organization-uuid': ORG,
    });
  });

  it('follow a long listing page by page', async () => {
    const requested = stubClaude({
      '/v1/sessions/session_01/events?limit=1000': json({ data: [{ uuid: 'a' }, { uuid: 'b' }], has_more: true, last_id: 'b' }),
      '/v1/sessions/session_01/events?limit=1000&after_id=b': json({ data: [{ uuid: 'c' }], has_more: false, last_id: 'c' }),
    });
    expect((await listCodeSessionEvents(ORG, 'session_01')).map((e) => e.uuid)).toEqual(['a', 'b', 'c']);
    expect(requested).toHaveLength(2);
  });

  it('stop when a listing claims more but hands back the same place', async () => {
    const requested = stubClaude({ '/v1/sessions': json({ data: [session], has_more: true, last_id: 'session_01' }) });
    expect(await listCodeSessions(ORG)).toHaveLength(2);
    expect(requested).toHaveLength(2);
  });
});

describe('exporting Code sessions', () => {
  const routes = (extra = {}) => ({
    '/v1/sessions': json({ data: [session, { id: 'session_02', title: 'Empty one' }, { id: 'session_03', title: 'Chat engine', tags: ['bard-conversation:c-1'] }], has_more: false }),
    '/v1/sessions/session_01': json(session),
    '/v1/sessions/session_01/events': json({ data: events(), has_more: false }),
    '/v1/sessions/session_02/events': json({ data: [], has_more: false }),
    '/api/organizations/org-1/files/file-9/contents': bytes('PDF-BYTES', 'application/pdf'),
    ...extra,
  });

  it('collects the transcript, the published page, the sent file and the written files', async () => {
    stubClaude(routes());
    const { entries, record } = await collectCodeSession(ORG, session, { format: 'markdown', extractArtifacts: true }, 'Code/Fix the login bug/');
    expect(entries.map((e) => e.path)).toEqual([
      'Code/Fix the login bug/Fix the login bug.md',
      'Code/Fix the login bug/artifacts/report.html',
      'Code/Fix the login bug/files/sent/summary.pdf',
      'Code/Fix the login bug/files/src/auth.js',
      'Code/Fix the login bug/files/docs/notes.md',
      'Code/Fix the login bug/artifacts.json',
    ]);
    expect(entries[1].content).toBe('<h1>Report v2</h1>');
    expect(await entries[2].content.text()).toBe('PDF-BYTES');
    const listed = JSON.parse(entries[5].content);
    expect(listed.map((r) => [r.kind, r.fidelity, r.path])).toEqual([
      ['artifact', 'reconstructed', 'Code/Fix the login bug/artifacts/report.html'],
      ['file', 'original', 'Code/Fix the login bug/files/sent/summary.pdf'],
      ['file', 'reconstructed', 'Code/Fix the login bug/files/src/auth.js'],
      ['file', 'reconstructed', 'Code/Fix the login bug/files/docs/notes.md'],
    ]);
    expect(listed[0].url).toBe('https://claude.ai/code/artifact/11111111-2222-4333-8444-555555555555');
    expect(record).toMatchObject({ id: 'session_01', title: 'Fix the login bug', repository: 'acme/shop', artifacts: 1, files: 3, missing: 0, link: 'https://claude.ai/code/session_01' });
  });

  it('lists a sent file claude.ai will not serve as missing', async () => {
    stubClaude(routes({ '/api/organizations/org-1/files/file-9/contents': () => new Response('{}', { status: 404 }) }));
    const { entries, record } = await collectCodeSession(ORG, session, { format: 'markdown', extractArtifacts: true }, 'S/');
    expect(entries.some((e) => e.path.includes('summary.pdf'))).toBe(false);
    expect(record.missing).toBe(1);
    expect(JSON.parse(entries[entries.length - 1].content).find((r) => r.fileUuid === 'file-9')).toMatchObject({ fidelity: 'missing', path: null });
  });

  it('saves only the transcript when artifact files are switched off', async () => {
    stubClaude(routes());
    const { entries } = await collectCodeSession(ORG, session, { format: 'markdown' }, 'S/');
    expect(entries.map((e) => e.path)).toEqual(['S/S.md']);
  });

  it('downloads every session in one ZIP with a manifest', async () => {
    stubClaude(routes());
    const sessions = pickCodeSessions(await listCodeSessions(ORG));
    expect(sessions.map((s) => s.id)).toEqual(['session_01', 'session_02']);
    const progress = [];
    const done = await exportCodeSessions(ORG, sessions, { format: 'markdown', extractArtifacts: true }, { onProgress: (p) => progress.push(p.label) });
    expect(done).toMatchObject({ cancelled: false, counts: { sessions: 2, artifacts: 1, files: 3, missing: 0, failed: 0 } });
    expect(saved[0].name).toMatch(/^downloadmythings-code-\d{8}-\d{6}\.zip$/);
    const { archive, names } = await entriesOf(saved[0]);
    expect(names).toEqual([
      'Empty one/Empty one.md',
      'Fix the login bug/Fix the login bug.md',
      'Fix the login bug/artifacts.json',
      'Fix the login bug/artifacts/report.html',
      'Fix the login bug/files/docs/notes.md',
      'Fix the login bug/files/sent/summary.pdf',
      'Fix the login bug/files/src/auth.js',
      'manifest.json',
    ]);
    const manifest = JSON.parse(await archive.file('manifest.json').async('string'));
    expect(manifest.sessions.map((s) => s.title)).toEqual(['Fix the login bug', 'Empty one']);
    expect(manifest.counts.sessions).toBe(2);
    expect(progress).toContain('Code session 1 of 2');
    expect(describeCodeExport(done.counts)).toBe('2 Code sessions, 1 artifact, 3 files');
  });

  it('records a session that cannot be read and carries on', async () => {
    stubClaude(routes({ '/v1/sessions/session_02/events': () => new Response('{}', { status: 500 }) }));
    const done = await exportCodeSessions(ORG, [session, { id: 'session_02', title: 'Empty one' }], { format: 'markdown' });
    expect(done.counts).toMatchObject({ sessions: 1, failed: 1 });
    expect(done.failures[0]).toMatchObject({ what: 'Claude Code session', id: 'session_02', name: 'Empty one' });
    expect(describeCodeExport(done.counts)).toBe('1 Code session, 1 session failed');
  });

  it('downloads one session by its ID: a ZIP when it has files, a single file when not', async () => {
    stubClaude(routes());
    const withFiles = await exportCodeSessionToFile(ORG, 'session_01', { format: 'markdown', extractArtifacts: true });
    expect(withFiles.filename).toBe('Fix the login bug.zip');
    expect((await entriesOf(saved[0])).names).toContain('artifacts/report.html');
    expect((await entriesOf(saved[0])).names).toContain('Fix the login bug.md');

    const alone = await exportCodeSessionToFile(ORG, 'session_02', { format: 'markdown', extractArtifacts: true });
    expect(alone.filename).toBe('session_02.md');
    expect(saved[1].name).toBe('session_02.md');
  });

  it('is part of Export everything, under Code/', async () => {
    stubClaude(routes());
    const done = await exportEverything(ORG, [], [], { format: 'markdown', extractArtifacts: true });
    expect(done.counts).toMatchObject({ codeSessions: 2, problems: 0 });
    const { archive, names } = await entriesOf(saved[0]);
    expect(names).toContain('Code/Fix the login bug/Fix the login bug.md');
    expect(names).toContain('Code/Fix the login bug/artifacts/report.html');
    expect(names).toContain('Code/Empty one/Empty one.md');
    const manifest = JSON.parse(await archive.file('manifest.json').async('string'));
    expect(manifest.codeSessions.map((s) => s.id)).toEqual(['session_01', 'session_02']);
    expect(manifest.notIncluded.map((item) => item.what)).not.toContain('Claude Code sessions');
    expect(describeAccountExport(done.counts, 1)).toBe('0 projects and 0 other chats in 1 ZIP file, 2 Code sessions');
  });

  it('uses the sessions the caller already picked, and can leave Code out', async () => {
    const requested = stubClaude(routes());
    const picked = await exportEverything(ORG, [], [], { format: 'markdown', codeSessions: [session] });
    expect(picked.counts.codeSessions).toBe(1);
    expect(requested.filter((path) => path.startsWith('/v1/sessions?'))).toEqual([]);

    requested.length = 0;
    const without = await exportEverything(ORG, [], [], { format: 'markdown', includeCode: false });
    expect(without.counts.codeSessions).toBe(0);
    expect(requested.filter((path) => path.startsWith('/v1/'))).toEqual([]);
  });
});
