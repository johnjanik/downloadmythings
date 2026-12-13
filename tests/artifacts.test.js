import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import exporter from '../src/lib/exporter.js';
import files from '../src/lib/files.js';
import projectsLib from '../src/lib/projects.js';

const JSZip = createRequire(import.meta.url)('../src/vendor/jszip.min.js');
const { exportConversationToFile, exportConversationsToZip } = exporter;
const { attachSandboxFiles, sandboxFileUrl, dmtSandboxStats } = files;
const { collectProject } = projectsLib;

const ORG = 'org-1';
const ROOT = '00000000-0000-4000-8000-000000000000';
let saved;

// A conversation in which Claude made an artifact, wrote a text file and built a spreadsheet with code
const chat = (uuid = 'c-1', name = 'Budget') => ({
  uuid, name, model: 'claude-sonnet-4-6', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:05:00Z',
  current_leaf_message_uuid: 'm2',
  chat_messages: [
    { uuid: 'm1', parent_message_uuid: ROOT, sender: 'human', content: [{ type: 'text', text: 'Build the budget' }] },
    {
      uuid: 'm2', parent_message_uuid: 'm1', sender: 'assistant', content: [
        { type: 'tool_use', name: 'artifacts', input: { command: 'create', id: 'summary', type: 'text/markdown', title: 'Summary', content: '# Summary' } },
        { type: 'tool_use', name: 'create_file', input: { path: '/mnt/user-data/outputs/notes.md', file_text: 'notes as written' } },
        { type: 'tool_use', name: 'bash_tool', input: { command: 'python make.py' } },
        { type: 'tool_use', name: 'present_files', input: { filepaths: ['/mnt/user-data/outputs/budget.xlsx', '/mnt/user-data/outputs/chart.png'] } },
        { type: 'text', text: 'Done.' },
      ],
    },
  ],
});

const json = (body) => () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const bytes = (body, type) => () => new Response(body, { headers: { 'content-type': type } });

// claude.ai, serving some of the sandbox files. Returns the paths that were asked for.
function stubClaude(routes) {
  const requested = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const parsed = new URL(url);
    let key = parsed.pathname;
    if (key.endsWith('/wiggle/download-file')) key = `sandbox:${parsed.searchParams.get('path')}`;
    else if (key.endsWith('/wiggle/download-files')) key = `sandbox-zip:${parsed.searchParams.get('paths')}`;
    else if (/^\/v1\/code\/sessions\/[^/]+\/file$/.test(key)) key = `session-file:${parsed.searchParams.get('path')}`;
    requested.push(key);
    const make = routes[key];
    return make ? make() : new Response('{}', { status: 404 });
  }));
  return requested;
}
const namesIn = async (file) => {
  const archive = await JSZip.loadAsync(await file.blob.arrayBuffer());
  return { archive, names: Object.keys(archive.files).filter((n) => !archive.files[n].dir).sort() };
};

beforeEach(() => {
  saved = [];
  dmtSandboxStats.served = 0;
  dmtSandboxStats.refusedInARow = 0;
  vi.stubGlobal('JSZip', JSZip);
  // Browsers hand JSZip a Blob through FileReader; Node has none, so stand one in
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

describe('attachSandboxFiles', () => {
  it('asks claude.ai for each file handed over from the sandbox, by its path', async () => {
    const requested = stubClaude({ 'sandbox:/mnt/user-data/outputs/budget.xlsx': bytes('XLSX', 'application/octet-stream') });
    const data = chat();
    const result = await attachSandboxFiles(ORG, data);

    expect(result).toEqual({ wanted: 3, fetched: 1 });
    expect(requested.filter((key) => key.startsWith('sandbox:')).sort())
      .toEqual(['sandbox:/mnt/user-data/outputs/budget.xlsx', 'sandbox:/mnt/user-data/outputs/chart.png', 'sandbox:/mnt/user-data/outputs/notes.md']);
    expect(sandboxFileUrl(ORG, 'c-1', '/mnt/user-data/outputs/Q4 deck.pptx'))
      .toBe('/api/organizations/org-1/conversations/c-1/wiggle/download-file?path=%2Fmnt%2Fuser-data%2Foutputs%2FQ4%20deck.pptx');
    expect(await data.__dmtSandboxFiles.get('/mnt/user-data/outputs/budget.xlsx').text()).toBe('XLSX');
    expect(data.__dmtSandboxErrors.get('/mnt/user-data/outputs/chart.png')).toMatch(/did not serve the file/);
    // The bytes ride on the conversation without becoming part of its JSON
    expect(JSON.stringify(data)).not.toContain('__dmtSandbox');
  });

  it('makes no request for a conversation with nothing in the sandbox', async () => {
    const requested = stubClaude({});
    const data = { uuid: 'c-9', chat_messages: [{ uuid: 'm1', parent_message_uuid: ROOT, content: [{ type: 'text', text: 'hello' }] }] };
    expect(await attachSandboxFiles(ORG, data)).toEqual({ wanted: 0, fetched: 0 });
    expect(requested).toEqual([]);
  });

  it('stops asking once claude.ai has refused many files and served none', async () => {
    const requested = stubClaude({});
    for (let i = 0; i < 4; i++) await attachSandboxFiles(ORG, chat(`c-${i}`)); // 12 files wanted in all
    expect(requested.filter((key) => key.startsWith('sandbox:'))).toHaveLength(8);
    const last = chat('c-last');
    await attachSandboxFiles(ORG, last);
    expect(last.__dmtSandboxErrors.get('/mnt/user-data/outputs/chart.png')).toBe('claude.ai is not serving sandbox files for this account');
  });
});

describe('where a sandbox file can come from', () => {
  const packed = async (name, text) => {
    const zip = new JSZip();
    zip.file(name, text);
    return zip.generateAsync({ type: 'uint8array' });
  };

  it('falls back to the ZIP claude.ai builds for its own download button', async () => {
    const body = await packed('budget.xlsx', 'XLSX from the zip');
    stubClaude({ 'sandbox-zip:/mnt/user-data/outputs/budget.xlsx': bytes(body, 'application/zip') });
    const data = chat();
    await attachSandboxFiles(ORG, data);
    expect(await data.__dmtSandboxFiles.get('/mnt/user-data/outputs/budget.xlsx').text()).toBe('XLSX from the zip');
  });

  it('reads the file from the Code session behind a chat whose tools ran as Claude Code', async () => {
    const requested = stubClaude({
      '/v1/code/sessions': json({ data: [{ id: 'cse_1' }] }),
      'session-file:/mnt/user-data/outputs/chart.png': bytes('PNG from the session', 'image/png'),
    });
    const data = chat();
    const result = await attachSandboxFiles(ORG, data);
    expect(result).toEqual({ wanted: 3, fetched: 1 });
    expect(await data.__dmtSandboxFiles.get('/mnt/user-data/outputs/chart.png').text()).toBe('PNG from the session');
    // The session is looked up once for the conversation, with the headers the Code page sends
    expect(requested.filter((key) => key === '/v1/code/sessions')).toHaveLength(1);
    const lookup = fetch.mock.calls.find(([url]) => new URL(url).pathname === '/v1/code/sessions');
    expect(new URL(lookup[0]).searchParams.get('tags')).toBe('bard-conversation:c-1');
    expect(lookup[1].headers).toMatchObject({ 'anthropic-version': '2023-06-01', 'x-organization-uuid': ORG });
    expect(data.__dmtSandboxErrors.get('/mnt/user-data/outputs/budget.xlsx')).toMatch(/sandbox: .*sandbox ZIP: .*Code session: /);
  });
});

describe('files Claude made that claude.ai stores under an ID', () => {
  const withStored = () => {
    const data = chat('c-1', 'Report');
    data.chat_messages[0].files = [{ file_uuid: 'up-1', file_name: 'brief.pdf' }];
    data.chat_messages[1].files = [{ file_uuid: 'made-1', file_name: 'report.docx', file_kind: 'document' }];
    data.chat_messages[1].content = [
      { type: 'tool_result', content: [{ type: 'image', file_uuid: 'img-1' }, { type: 'text', text: 'drawn' }] },
      { type: 'tool_result', file_deliveries: [{ file_uuid: 'sent-1', path: '/home/user/out/slides.pptx' }], content: [] },
      { type: 'text', text: 'Done.' },
    ];
    return data;
  };
  const stored = {
    '/api/organizations/org-1/chat_conversations/c-1': () => new Response(JSON.stringify(withStored()), { headers: { 'content-type': 'application/json' } }),
    '/api/organizations/org-1/files/made-1/contents': bytes('DOCX', 'application/octet-stream'),
    '/api/organizations/org-1/files/img-1/contents': bytes('JPEG', 'image/jpeg'),
    '/api/organizations/org-1/files/up-1/contents': bytes('PDF', 'application/pdf'),
  };

  it('saves them with the artifacts, and lists the one claude.ai would not serve', async () => {
    stubClaude(stored);
    const result = await exportConversationToFile(ORG, 'c-1', { format: 'markdown', extractArtifacts: true });
    const { archive, names } = await namesIn(saved[0]);
    expect(names).toEqual(['Report.md', 'artifacts.json', 'artifacts/image-1.jpg', 'artifacts/report.docx']);
    expect(await archive.file('artifacts/report.docx').async('string')).toBe('DOCX');
    const listed = JSON.parse(await archive.file('artifacts.json').async('string'));
    expect(listed.map((r) => [r.filename, r.fidelity, r.fileUuid, r.path])).toEqual([
      ['report.docx', 'original', 'made-1', 'artifacts/report.docx'],
      ['image-1.jpg', 'original', 'img-1', 'artifacts/image-1.jpg'],
      ['slides.pptx', 'missing', 'sent-1', null],
    ]);
    expect(result.artifacts).toEqual({ saved: 2, missing: 1 });
  });

  it('keeps them out of the uploads when both are wanted, so nothing is saved twice', async () => {
    stubClaude(stored);
    await exportConversationToFile(ORG, 'c-1', { format: 'markdown', extractArtifacts: true, includeAttachments: true });
    const { names } = await namesIn(saved[0]);
    expect(names.filter((n) => n.includes('report.docx'))).toEqual(['artifacts/report.docx']);
    expect(names).toContain('attachments/brief.pdf');
  });
});

describe('a chat export with artifacts and sandbox files', () => {
  const routes = (extra = {}) => ({
    '/api/organizations/org-1/chat_conversations/c-1': json(chat()),
    'sandbox:/mnt/user-data/outputs/budget.xlsx': bytes('XLSX-BYTES', 'application/octet-stream'),
    'sandbox:/mnt/user-data/outputs/notes.md': bytes('notes as they really are', 'application/octet-stream'),
    ...extra,
  });

  it('saves the artifact, the real sandbox files, and a list saying how each was obtained', async () => {
    stubClaude(routes());
    const result = await exportConversationToFile(ORG, 'c-1', { format: 'markdown', extractArtifacts: true });
    expect(result).toMatchObject({ filename: 'Budget.zip', artifactCount: 3, artifacts: { saved: 3, missing: 1 } });

    const { archive, names } = await namesIn(saved[0]);
    expect(names).toEqual(['Budget.md', 'artifacts.json', 'artifacts/Summary.md', 'artifacts/budget.xlsx', 'artifacts/notes.md']);
    expect(await archive.file('artifacts/budget.xlsx').async('string')).toBe('XLSX-BYTES');
    expect(await archive.file('artifacts/notes.md').async('string')).toBe('notes as they really are'); // the real file, not the rebuilt one
    const records = JSON.parse(await archive.file('artifacts.json').async('string'));
    expect(records.map((r) => [r.filename, r.kind, r.fidelity])).toEqual([
      ['Summary.md', 'artifact', 'original'],
      ['notes.md', 'file', 'original'],
      ['budget.xlsx', 'file', 'original'],
      ['chart.png', 'file', 'missing'],
    ]);
    expect(records[3].sandboxPath).toBe('/mnt/user-data/outputs/chart.png');
  });

  it('falls back to the text the conversation holds when claude.ai serves nothing', async () => {
    stubClaude({ '/api/organizations/org-1/chat_conversations/c-1': json(chat()) });
    const result = await exportConversationToFile(ORG, 'c-1', { format: 'markdown', extractArtifacts: true });
    expect(result.artifacts).toEqual({ saved: 2, missing: 2 });
    const { archive, names } = await namesIn(saved[0]);
    expect(names).toEqual(['Budget.md', 'artifacts.json', 'artifacts/Summary.md', 'artifacts/notes.md']);
    expect(await archive.file('artifacts/notes.md').async('string')).toBe('notes as written');
    const records = JSON.parse(await archive.file('artifacts.json').async('string'));
    expect(records.map((r) => r.fidelity)).toEqual(['original', 'reconstructed', 'missing', 'missing']);
  });

  it('leaves the sandbox alone when artifacts are not wanted', async () => {
    const requested = stubClaude(routes());
    const result = await exportConversationToFile(ORG, 'c-1', { format: 'markdown' });
    expect(result.filename).toBe('Budget.md');
    expect(requested.filter((r) => r.startsWith('sandbox:'))).toEqual([]);
  });

  it('gives a chat a folder in a bulk ZIP only when it has files of its own', async () => {
    const plain = { ...chat('c-2', 'Small talk'), chat_messages: [{ uuid: 'm1', parent_message_uuid: ROOT, sender: 'human', content: [{ type: 'text', text: 'hi' }] }], current_leaf_message_uuid: 'm1' };
    stubClaude(routes({ '/api/organizations/org-1/chat_conversations/c-2': json(plain) }));
    const result = await exportConversationsToZip(ORG, [{ uuid: 'c-1', name: 'Budget' }, { uuid: 'c-2', name: 'Small talk' }], { format: 'markdown', extractArtifacts: true });
    expect(result).toMatchObject({ completed: 2, failed: 0, artifacts: { saved: 3, missing: 1 } });
    const { archive, names } = await namesIn(saved[0]);
    expect(names).toEqual([
      'Budget/Budget.md', 'Budget/artifacts/Summary.md', 'Budget/artifacts/budget.xlsx', 'Budget/artifacts/notes.md',
      'Small talk.md', 'artifacts.json',
    ]);
    const records = JSON.parse(await archive.file('artifacts.json').async('string'));
    expect(records.every((r) => r.conversation === 'Budget')).toBe(true);
    expect(records.find((r) => r.fidelity === 'missing').filename).toBe('chart.png');
  });

  it('records each artifact in a project manifest', async () => {
    stubClaude(routes({
      '/api/organizations/org-1/projects/p-1': json({ uuid: 'p-1', name: 'Alpha' }),
      '/api/organizations/org-1/projects/p-1/docs': json([]),
      '/api/organizations/org-1/projects/p-1/files': json([]),
    }));
    const conversations = [{ uuid: 'c-1', name: 'Budget', project_uuid: 'p-1' }];
    const { entries, manifest } = await collectProject(ORG, { uuid: 'p-1', name: 'Alpha' }, conversations, { format: 'markdown', extractArtifacts: true }, '');
    expect(entries.map((e) => e.path).sort()).toEqual([
      'artifacts/Budget/Summary.md', 'artifacts/Budget/budget.xlsx', 'artifacts/Budget/notes.md', 'chats/Budget.md', 'manifest.json',
    ]);
    expect(manifest.chats[0].artifacts).toBe(3);
    expect(manifest.chats[0].artifactFiles.map((r) => [r.path, r.fidelity])).toEqual([
      ['artifacts/Budget/Summary.md', 'original'],
      ['artifacts/Budget/notes.md', 'original'],
      ['artifacts/Budget/budget.xlsx', 'original'],
      [null, 'missing'],
    ]);
    expect(manifest.fidelityLegend.reconstructed).toMatch(/rebuilt from the tool calls/);
  });
});
