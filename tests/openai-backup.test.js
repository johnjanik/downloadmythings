import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import api from '../src/lib/openai-api.js';
import exporting from '../src/lib/openai-export.js';
import verify from '../src/lib/openai-verify.js';
import offline from '../src/lib/openai-files.js';
import inputs from './openai-fixtures.js';

const JSZip = createRequire(import.meta.url)('../src/vendor/jszip.min.js');
const signal = new AbortController().signal;
const settings = { format: 'markdown', includeFiles: true, includeCode: true, includeSnippets: true, accountLayout: true };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const session = { accessToken: 'fixture-token', account: { id: 'test' } };
const signed = (id) => json({ download_url: '/backend-api/estuary/content?sig=very-private&id=' + id });
const sha = (data) => createHash('sha256').update(data).digest('hex');

async function webClient(handler) {
  vi.stubGlobal('fetch', async (address, init) => {
    const url = new URL(address);
    if (url.pathname === '/api/auth/session') return json(session);
    return handler(url, init);
  });
  return api.createOpenAIClient(signal, { cloudThreads: true });
}

async function backup(rows, client, options = {}) {
  vi.stubGlobal('JSZip', JSZip);
  const download = vi.fn();
  vi.stubGlobal('downloadFile', download);
  const manifest = await exporting.exportOpenAIZip(rows, { ...settings, ...options }, client, { signal, report() {} });
  const [file, name] = download.mock.calls[0];
  const zip = await JSZip.loadAsync(await file.arrayBuffer(), { checkCRC32: true });
  const report = await zip.file('manifest.json').async('string');
  expect(report).not.toMatch(/fixture-token|very-private|secret-data/);
  expect(JSON.parse(report)).toEqual(manifest);
  return { manifest, zip, name };
}

afterEach(() => vi.unstubAllGlobals());

describe('full web backups', () => {
  it('recovers a generated image from its message after the stored ID fails, without exposing the storage key', async () => {
    const chat = inputs.chat();
    chat.mapping.user.message.metadata.attachments = [];
    chat.mapping.user.message.content.parts = ['Draw'];
    chat.mapping.answer.message.id = 'owner';
    chat.mapping.answer.message.content.parts = ['Here'];
    chat.mapping.answer.message.metadata = { generated_files: [
      { file_id: 'file_plot', name: 'user-example/' + 'b'.repeat(32) + '/mnt/data/images/plot.png' }
    ] };
    const calls = [];
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255]);
    const client = await webClient(({ pathname, searchParams: q }) => {
      calls.push(pathname);
      if (pathname === '/backend-api/conversation/chat1') return json(chat);
      if (pathname === '/backend-api/conversation/chat1/interpreter/download' &&
          q.get('message_id') === 'owner' && q.get('sandbox_path') === '/mnt/data/images/plot.png') {
        return new Response(bytes, { headers: { 'Content-Disposition': 'attachment; filename="plot.png"' } });
      }
      return json({}, 404);
    });
    const { zip, manifest } = await backup([{ source: 'chatgpt', id: 'chat1', title: 'Test' }], client);
    expect(calls[1]).toBe('/backend-api/files/download/file_plot');
    expect(manifest.counts.originals).toBe(1);
    expect(manifest.files.missing).toBe(0);
    const entry = manifest.saved[0].files[0];
    expect(entry).toMatchObject({ name: 'plot.png', source: 'sandbox', sha256: sha(bytes) });
    expect(await zip.file(entry.path).async('nodebuffer')).toEqual(bytes);
    expect(JSON.stringify(manifest)).not.toContain('user-example');
  });

  it('recovers a sandbox link by its explicit file ID and reuses the original across the Library and chat', async () => {
    const chat = inputs.chat();
    chat.mapping.user.message.metadata.attachments = [];
    chat.mapping.user.message.content.parts = ['Question'];
    chat.mapping.answer.message.content.parts = ['[Source](sandbox:/mnt/data/main.c)'];
    chat.mapping.answer.message.metadata = { content_references: [
      { file_id: 'reference', sandbox_path: '/mnt/data/main.c', data: { file_id: 'file-source', name: 'main.c' } }
    ] };
    const calls = [];
    const client = await webClient(({ pathname }) => {
      calls.push(pathname);
      if (pathname.endsWith('/interpreter/download')) return json({}, 404);
      if (pathname.endsWith('/files/download/file-source')) return json({ download_url: '/estuary/decryption_proxy?token=very-private' });
      if (pathname.endsWith('/estuary/decryption_proxy')) return new Response('int main() {}');
      return json(chat);
    });
    const { zip, manifest } = await backup([{ source: 'chatgpt', id: 'chat1', title: 'Code' },
      { source: 'file', id: 'file-source', title: 'main.c', libraryId: 'libfile_source' }], client);
    expect(calls.filter((path) => path.endsWith('/interpreter/download'))).toHaveLength(1);
    expect(manifest.saved[0].files).toHaveLength(1);
    expect(manifest.files.missing).toBe(0);
    expect(manifest.counts.originals).toBe(1);
    expect(manifest.saved[1].files[0].reused).toBe(true);
    expect(await zip.file(manifest.saved[1].path).async('string')).toBe('int main() {}');
  });

  it('uses loaded Library metadata for a chat-only retry without exporting unselected items', async () => {
    const data = inputs.chat();
    const user = data.mapping.user.message;
    user.content.parts = ['Read the file'];
    user.metadata.attachments = [{ file_id: 'file_src', name: 'run.py' }];
    const row = { source: 'chatgpt', id: 'chat1', title: 'Run', cached: data };
    const historyRows = [row,
      { source: 'file', id: 'file_other', title: 'run.py', libraryId: 'libfile_wrong' },
      { source: 'file', id: 'file_src', title: 'run.py', libraryId: 'libfile_src', sizeBytes: 8 }
    ];
    const calls = [];
    const client = await webClient(({ pathname }) => {
      calls.push(pathname);
      if (pathname === '/api/library/files/libfile_src/project-content') {
        return new Response('print(1)', { headers: { 'Content-Disposition': 'attachment; filename="run.py"' } });
      }
      return json({}, 415);
    });
    const { zip, manifest } = await backup([row], client, { historyRows });
    expect(manifest.requested).toBe(1);
    expect(manifest.counts.originals).toBe(1);
    expect(await zip.file(manifest.saved[0].files[0].path).async('string')).toBe('print(1)');
    expect(zip.file(/^Library\//)).toHaveLength(0);
    expect(calls.join()).not.toMatch(/libfile_wrong|file_other/);
    user.metadata.attachments[0].library_file_id = 'libfile_wrong';
    const conflict = await backup([row], client, { historyRows: historyRows.slice(0, 2) });
    expect(conflict.manifest.files.missing).toBe(1);
    expect(calls.join()).not.toMatch(/libfile_wrong|file_other/);
  });

  it('recovers refused file bytes across a 483-item export, keeping real originals separate from snippets', async () => {
    const types = { pdf: '%PDF-1.7\n%fixture\n%%EOF', md: '# Example', tex: '\\documentclass{article}',
      py: 'print(1)', c: 'int main() {}', swift: 'print("Swift")', zip: 'PK\u0003\u0004' };
    const extensions = Object.keys(types);
    const rows = [
      ...Array.from({ length: 179 }, (_, i) => ({ source: 'chatgpt', id: 'chat-' + i, title: 'Chat' })),
      ...Array.from({ length: 6 }, (_, i) => ({ source: 'project', id: 'g-p-' + i, title: 'Project ' + i })),
      ...Array.from({ length: 298 }, (_, i) => ({ source: 'file', id: 'file_' + i, libraryId: 'libfile_' + i,
        title: 'Document-' + i + '.' + extensions[i % extensions.length] }))
    ];
    let refusals = 0;
    const client = await webClient(({ pathname, searchParams }, init) => {
      if (pathname.includes('/conversation/')) {
        const chat = inputs.chat(pathname.split('/').pop());
        chat.mapping.user.message.metadata.attachments = [];
        chat.mapping.user.message.content.parts = ['Review'];
        chat.mapping.answer.message.content.parts = ['~~~python\nprint(2)\n~~~'];
        return json(chat);
      }
      if (pathname.includes('/gizmos/')) return json({ gizmo: { instructions: 'Instructions' }, files: [] });
      if (pathname.includes('/files/download/')) {
        const id = pathname.split('/').pop();
        if (Number(id.slice(5)) % 2) {
          return json({ download_url: '/api/library/files/lib' + id + '/project-content?file_id=' + id });
        }
        const routes = ['/backend-api/estuary/content', '/estuary/decryption_proxy', 'estuary/content/',
          '/backend-api/estuary/public_content/enc/fixture'];
        return json({ download_url: routes[(Number(id.slice(5)) / 2) % routes.length] + '?id=' + id + '&sig=very-private' });
      }
      if (pathname.endsWith('/project-content')) {
        expect(init.headers.Authorization).toBe('Bearer fixture-token');
        expect(init.headers['ChatGPT-Account-Id']).toBe('test');
        const id = Number(searchParams.get('file_id').slice(5));
        const ext = extensions[id % extensions.length];
        return new Response(types[ext], { headers: { 'Content-Disposition': 'attachment; filename="test.' + ext + '"' } });
      }
      if (pathname.startsWith('/backend-api/estuary/')) {
        expect(init.headers).toEqual({});
        if (init.credentials === 'omit') {
          refusals++;
          return json({ error: 'secret-data' }, 403);
        }
        const id = Number(searchParams.get('id').slice(5));
        const content = types[extensions[id % extensions.length]];
        return new Response(content, { headers: { 'content-type': 'application/octet-stream' } });
      }
      throw new Error('unexpected call');
    });
    const { zip, manifest } = await backup(rows, client);
    expect(refusals).toBe(1);
    expect(manifest.requested).toBe(483);
    expect(manifest.saved).toHaveLength(483);
    expect(manifest.failures).toEqual([]);
    expect(manifest.files.missing).toBe(0);
    expect(manifest.counts).toMatchObject({ chats: 179, projects: 6, originals: 298, snippets: 179, inline: 6 });
    expect(manifest.saved.filter((row) => row.files[0]?.source === 'library')).toHaveLength(149);
    let total = 0;
    for (const row of manifest.saved.filter((row) => row.source === 'file')) {
      const entry = row.files[0];
      const contents = await zip.file(row.path).async('nodebuffer');
      expect(contents.toString()).toBe(types[row.path.split('.').pop()]);
      expect(sha(contents)).toBe(entry.sha256);
      total += contents.length;
    }
    expect(manifest.counts.originalBytes).toBe(total);
    expect(zip.file(/\/snippets\/Code\.py$/)).toHaveLength(179);
  }, 20000);

  it('uses a real Library content URL after denied lookup, with no credentials on the file host', async () => {
    const client = await webClient((url, init) => {
      if (url.pathname === '/backend-api/files/download/file_a') return json({}, 403);
      if (url.pathname === '/backend-api/files/library/files/libfile_a/content_url') {
        return json({ content_url: 'https://files.oaiusercontent.com/file_a?sig=very-private' });
      }
      expect(url.origin).toBe('https://files.oaiusercontent.com');
      expect(init).toMatchObject({ headers: {}, credentials: 'omit', redirect: 'error' });
      return new Response('print("OK")');
    });
    const result = await client.download({ id: 'file_a', libraryId: 'libfile_a' });
    expect(result.source).toBe('library');
    expect(new TextDecoder().decode(result.content)).toContain('print');
  });

  it('rejects an HTML or JSON error, empty download and mislabelled PDF, keeping later files after a signed 401', async () => {
    const client = await webClient(({ pathname, searchParams }) => {
      if (pathname !== '/backend-api/estuary/content') {
        return signed(pathname.split('/').find((name) => name.startsWith('file_')));
      }
      switch (searchParams.get('id')) {
        case 'file_0': return json({ details: 'secret-data' }, 401);
        case 'file_1': return new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } });
        case 'file_2': return new Response('');
        case 'file_3': return new Response('not a PDF');
        case 'file_4': return new Response('{}', { headers: { 'content-type': 'application/json' } });
        default: return new Response('%PDF-1.7 real');
      }
    });
    const rows = Array.from({ length: 6 }, (_, i) => ({ source: 'file', id: 'file_' + i, title: i + '.pdf' }));
    const { manifest, zip } = await backup(rows, client);
    expect(manifest.failures).toHaveLength(5);
    expect(manifest.failures[0].files[0]).toMatchObject({ status: 401, stage: 'content' });
    expect(manifest.failures[3].files[0].stage).toBe('validation');
    expect(manifest.counts.originals).toBe(1);
    expect(zip.file(/\.pdf$/).map((item) => item.name)).toEqual(['Library/5.pdf']);
  });

  it('restores the project context and keeps a later valid reference after a failed attempt', async () => {
    const project = { source: 'project', title: 'Math', id: 'g-p-1' };
    const file = { source: 'file', id: 'file_one', title: 'a.tex', libraryId: 'libfile_one' };
    const client = await webClient(({ pathname, searchParams }, init) => {
      if (pathname.includes('/gizmos/')) return json({ files: [{ file_id: 'file_one', name: 'a.tex' }] });
      if (pathname.endsWith('/estuary/content')) return new Response('\\chapter{Test}');
      if (init.headers['ChatGPT-Project-Id'] !== project.id || searchParams.get('gizmo_id') !== project.id) return json({}, 404);
      return signed('file_one');
    });
    const { manifest, zip } = await backup([file, project], client);
    expect(manifest.failures).toEqual([]);
    expect(manifest.files).toEqual({ saved: 1, missing: 0, incomplete: 0 });
    expect(manifest.saved[0].path).toBe('Projects/Math/files/a.tex');
    expect(zip.file('Projects/Math/manifest.json')).toBeTruthy();
  });

  it('keeps a labelled extracted text fallback, never a fake PDF, and honors files-only exports', async () => {
    const chat = inputs.chat();
    chat.mapping.user.message.metadata.attachments = [{ id: 'file-doc', name: 'doc.pdf', extracted_text: 'Readable text' }];
    chat.mapping.user.message.content.parts = ['Review'];
    const row = { source: 'chatgpt', id: 'one', read: () => chat };
    const { manifest, zip, name } = await backup([row], null, { includeChats: false, zipFilename: 'Docs.zip' });
    expect(name).toBe('Docs.zip');
    expect(zip.file(/\.pdf$/)).toHaveLength(0);
    expect(zip.file(/\.md$/)).toHaveLength(0);
    expect(await zip.file(/doc.pdf.txt$/)[0].async('string')).toBe('Readable text');
    expect(manifest.counts).toMatchObject({ extractedText: 1, originals: 0 });
  });

  it('only selects matching rows from old manifests, ignoring untrusted names and URLs', () => {
    const rows = ['1', '2', '3'].map((id) => ({ id, source: 'chatgpt' }));
    const report = { failures: [{ id: '2', source: 'chatgpt', url: 'https://evil.test' }, { source: 'file', id: '3' }],
      saved: [{ ...rows[0], files: [{ fidelity: 'missing' }] }, { ...rows[2], files: [{ fidelity: 'original' }] }] };
    expect(exporting.openAIRetryRows(rows, report)).toEqual({ matches: rows.slice(0, 2), unmatched: 1 });
    expect(exporting.openAIRetryRows(rows, report, true)).toEqual({ matches: [rows[1]], unmatched: 1 });
  });
});

describe('Codex projects, source and document files', () => {
  it('groups local Codex sessions by project without exporting the full working directory', async () => {
    const logs = ['a', 'b'].map((id) => new File([
      inputs.rollout(id).replace('NEVER private', '/Users/secret-data/Project')
    ], 'rollout-' + id + '.jsonl'));
    const { rows } = await offline.indexCodexFiles(logs, signal);
    const { zip } = await backup(rows, null);
    expect(zip.file(/^Codex\/Project\/Unclassified\/.+\.md$/)).toHaveLength(2);
    expect(zip.file('Codex/Project/manifest.json')).toBeTruthy();
    expect(Object.keys(zip.files).join()).not.toContain('secret-data');
  });

  it('exports cloud threads across turn pages with source changes, preserving partial reads without hidden data', async () => {
    const client = await webClient(({ pathname, searchParams: q }) => {
      if (pathname.endsWith('/environment-configs')) {
        return json({ data: [{ id: 'env', name: 'App', secrets: ['secret-data'] }] });
      }
      if (pathname.endsWith('/threads')) {
        return json({ data: q.get('archived') === 'true' ? [] : [{ id: 'thread', name: 'Fix', environmentConfigId: 'env' }] });
      }
      if (pathname === '/v2/threads/thread/turns') {
        if (q.get('itemsView') !== 'full' || q.get('sortDirection') !== 'desc') return json({}, 400);
        if (!q.has('cursor')) return json({ data: [{ id: 'b', items: [
          { type: 'fileChange', status: 'completed', changes: [
            { path: 'Sources/main.swift', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-print(1)\n+print(2)\n' }
          ] },
          { type: 'agentMessage', text: 'Saved it' }
        ] }], nextCursor: 'next+/=' });
        if (q.get('cursor') === 'next+/=') return json({ data: [{ id: 'a', items: [
          { type: 'userMessage', content: [{ type: 'text', text: 'Write Swift' }] },
          { type: 'developerMessage', text: 'secret-data' },
          { type: 'commandExecution', command: 'secret-data' },
          { type: 'fileChange', status: 'completed', changes: [
            { path: 'Sources/main.swift', kind: { type: 'add' }, diff: 'print(1)\n' }
          ] }
        ] }], nextCursor: 'last' });
        return json({ detail: 'secret-data' }, 404);
      }
      return json({ items: [] });
    });
    const { rows, warnings } = await client.list('codex');
    expect(warnings).toEqual([]);
    const { zip, manifest } = await backup(rows, client, { includeTools: false });
    expect(manifest.counts).toMatchObject({ environments: 1, codex: 1, reconstructed: 1, originals: 0 });
    const path = 'Codex/App/Active/Fix/';
    expect(await zip.file(path + 'files/Sources/main.swift').async('string')).toBe('print(2)\n');
    expect(await zip.file(path + 'Fix.md').async('string')).toMatch(/Write Swift[\s\S]*Saved it/);
    expect(manifest.saved[1].warnings.join(' ')).toContain('404');
    for (const file of Object.values(zip.files)) expect(await file.async('string')).not.toContain('secret-data');
  });

  it('finds nested Codex tasks with empty global lists, exports environment metadata and source without tool logs', async () => {
    const client = await webClient(({ pathname, searchParams }) => {
      if (pathname.endsWith('/environment-configs') || pathname === '/v1/threads') return json({ data: [] });
      if (pathname.endsWith('/environments')) return json([{ id: 'env', label: 'Mobile', setup_script: 'secret-data' }]);
      if (pathname.endsWith('/tasks/list')) {
        if (!searchParams.has('environment_id')) return json({ items: [] });
        expect(searchParams.get('environment_id')).toBe('env');
        expect(searchParams.get('task_filter')).toBe('all');
        if (searchParams.has('cursor')) return json({ items: [{ task: { id: 'second', archived: true } }] });
        return json({ items: [{ id: 'task_a', archived: false }], cursor: 'next' });
      }
      const data = inputs.task();
      data.current_diff_task_turn = { output_diff: { diff: [
        'diff --git a/Sources/Main.swift b/Sources/Main.swift',
        'new file mode 100644', '--- /dev/null', '+++ b/Sources/Main.swift',
        '@@ -0,0 +1,2 @@', '+import Foundation', '+print("OK")', ''
      ].join('\n') } };
      if (pathname.endsWith('/turns')) return json({ turns: [data.current_user_turn, data.current_assistant_turn] });
      return json(data);
    });
    const { rows, warnings } = await client.list('codex');
    expect(warnings).toEqual([]);
    expect(rows.map((row) => row.id)).toEqual(['env', 'task_a', 'second']);
    expect(JSON.stringify(rows)).not.toContain('secret-data');
    const { zip, manifest } = await backup(rows, client);
    expect(manifest.counts).toMatchObject({ environments: 1, codex: 2, reconstructed: 2 });
    const path = 'Codex/Mobile/Active/Fix tests/';
    expect(zip.file('Codex/Mobile/environment.json')).toBeTruthy();
    expect(zip.file('Codex/Mobile/manifest.json')).toBeTruthy();
    expect(zip.file(path + 'artifacts.json')).toBeTruthy();
    expect(await zip.file(path + 'files/Sources/Main.swift').async('string')).toBe('import Foundation\nprint("OK")\n');
    expect(await zip.file(path + 'Fix tests.md').async('string')).not.toContain('diff --git');
    expect(zip.file(/^Codex\/Mobile\/Archived\/.*Main\.swift/)).toHaveLength(1);
  });

  it('rebuilds added and updated code from local patches, preserving incomplete edits as patches only', async () => {
    const log = inputs.rollout() + '\n' + [
      ['*** Add File: src/tool.py', '+print(1)', '*** Add File: lib/math.c', '+int count = 3;'],
      ['*** Update File: src/tool.py', '@@', '-print(1)', '+print(2)'],
      ['*** Update File: ../unknown.md', '@@', '-missing', '+partial']
    ].map((lines) => JSON.stringify({ type: 'response_item', payload: { type: 'custom_tool_call',
      name: 'apply_patch', input: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') } })).join('\n');
    const row = { source: 'local', id: 'local1', title: 'Session', read: () => log };
    const { zip, manifest } = await backup([row], null);
    expect(await zip.file(/files\/src\/tool.py$/)[0].async('string')).toBe('print(2)\n');
    expect(await zip.file(/files\/lib\/math.c$/)[0].async('string')).toBe('int count = 3;\n');
    expect(zip.file(/\.patch$/)).toHaveLength(3);
    expect(zip.file(/unknown\.md/)).toHaveLength(0);
    expect(manifest.files).toMatchObject({ patchOnly: 1, missing: 0, incomplete: 0 });
    const saved = manifest.saved[0];
    const index = JSON.parse(await zip.file(saved.fileIndex).async('string'));
    expect(index).toEqual(saved.files);
    const edit = index.find((entry) => entry.name === 'unknown.md');
    expect(edit).toMatchObject({ fidelity: 'patch-only', path: null, bytes: 0, sha256: null });
    expect(edit.patchPaths).toHaveLength(1);
    expect(await zip.file(edit.patchPaths[0]).async('string')).toContain('+partial');
    expect(exporting.openAIRetryRows([row], manifest).matches).toEqual([]);
    expect(verify.inventory(manifest).summary).toMatchObject({ patchOnly: 1, missingReferences: 0, conflictingEntries: 0 });
    expect(manifest.counts.reconstructed).toBe(2);
    expect(Object.keys(zip.files).join()).not.toContain('../');
    const plain = await exporting.openAIFile(row, { ...settings, includeCode: false }, null);
    expect(plain.files).toEqual([]);
  });

  it('keeps ordered patch links after filtering and labels an older version when an edit fails', async () => {
    const changes = [
      { path: '/secret-data/start.c', kind: { type: 'add' }, diff: 'int x;\n' },
      { path: '/secret-data/start.c', kind: { type: 'update', movePath: '/secret-data/end.c' },
        diff: '@@ -1 +1 @@\n-int y;\n+int z;\n' },
      { path: 'src/main.py', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-1\n+2\n' },
      { path: 'src/main.py', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-2\n+3\n' }
    ];
    const row = { source: 'codex', id: 'task_one', title: 'App', cached: { turns: [{ output_items: [
      { type: 'userMessage', content: [{ type: 'text', text: 'Edit' }], attachments: [{ file_id: 'file_skip' }] },
      { type: 'fileChange', status: 'completed', changes }
    ] }] } };
    const { zip, manifest } = await backup([row], null, { includeAttachments: false, flattenArtifacts: true });
    const files = manifest.saved[0].files;
    expect(manifest.files).toEqual({ saved: 5, missing: 0, incomplete: 1, patchOnly: 1 });
    expect(manifest.counts).toMatchObject({ originals: 0, reconstructed: 0, inline: 4 });
    expect(files[4]).toMatchObject({ name: 'end.c', fidelity: 'incomplete', patchPaths: [files[0].path, files[1].path] });
    expect(files[4].path).toMatch(/end\.c\.last-known\.txt$/);
    expect(await zip.file(files[4].path).async('string')).toBe('int x;\n');
    expect(zip.file(/end\.c$/)).toHaveLength(0);
    expect(JSON.parse(await zip.file(files[1].path).async('string'))).toEqual({
      path: 'start.c', move: 'end.c', type: 'update', diff: changes[1].diff
    });
    expect(files[5]).toMatchObject({ name: 'main.py', fidelity: 'patch-only', patchPaths: [files[2].path, files[3].path] });
    expect(verify.inventory(manifest).summary).toMatchObject({ incomplete: 1, patchOnly: 1, conflictingEntries: 0 });
  });

  it('reports the failed thread stage and still exports the next session', async () => {
    const client = await webClient(({ pathname }) => pathname.includes('/broken/') ? json({}, 400) :
      json({ data: [{ id: 'turn', items: [{ type: 'agentMessage', text: 'Saved' }] }] }));
    const rows = ['broken', 'working'].map((id) => ({ id, source: 'codex', title: id, cloudThread: true }));
    const { manifest } = await backup(rows, client);
    expect(manifest.failures[0]).toMatchObject({ stage: 'detail', cloudStage: 'items', status: 400 });
    expect(manifest.counts.codex).toBe(1);
    expect(exporting.openAIRetryRows(rows, manifest).matches).toEqual([rows[0]]);
  });

  it('uses the selected local project folder and preserves arbitrary file types and nested paths offline', async () => {
    const file = (path, contents) => Object.assign(new File([contents], path.split('/').pop()), { webkitRelativePath: path });
    const { rows } = offline.indexCodexProject([
      file('Notes/docs/chapter.tex', '\\section{Math}'), file('Notes/src/main.swift', 'print("Hello")'),
      file('Notes/src/main.c', 'int main(void) {}'), file('Notes/src/script.py', 'print(123)'),
      file('Notes/guide.md', '# Read me'), file('Notes/extra/board.kicad_sch', new Uint8Array([0, 1, 254])),
      file('Notes/figure.pdf', '%PDF-1.7')
    ]);
    const { zip, manifest } = await backup(rows, null);
    expect(manifest.counts.originals).toBe(7);
    expect(await zip.file('Codex/Notes/files/docs/chapter.tex').async('string')).toBe('\\section{Math}');
    expect([...await zip.file('Codex/Notes/files/extra/board.kicad_sch').async('uint8array')]).toEqual([0, 1, 254]);
    expect(() => offline.indexCodexProject([file('Notes/../outside', 'no')])).toThrow('Invalid');
  });

  it('keeps named code blocks, language aliases, visible Python and uploaded pointer files separate', async () => {
    const chat = inputs.chat();
    chat.mapping.user.message.metadata.attachments = [{ pointer: 'sediment://file_x', fileName: 'input.pdf' }];
    chat.mapping.user.message.content.parts = ['Review'];
    chat.mapping.answer.message.content.parts = [
      '~~~latex', '\\begin{equation}', '~~~', '~~~python3 title="source.py"', 'print(0)', '~~~',
      '<CodeBlock language={"swift"} filename="View.swift">let x = 1</CodeBlock>'
    ];
    chat.mapping.script = { parent: 'user', message: { author: { role: 'assistant' }, recipient: 'python',
      content: { content_type: 'code', text: 'print(1)' } } };
    const row = { source: 'chatgpt', id: 'chat1', read: () => chat,
      readAsset: ({ id }) => { expect(id).toBe('file_x'); return { content: '%PDF-1.7 data' }; } };
    const { manifest, zip } = await backup([row], null);
    expect(manifest.counts).toMatchObject({ originals: 1, snippets: 4 });
    expect(manifest.files.saved).toBe(1);
    for (const name of ['Code.tex', 'source.py', 'View.swift', 'Code.py', 'input.pdf']) {
      expect(Object.keys(zip.files).some((path) => path.endsWith('/' + name))).toBe(true);
    }
  });
});

describe('long exports', () => {
  it('refreshes an expired session once and refuses to change workspaces', async () => {
    for (const account of ['test', 'different']) {
      let attempt = 0;
      const headers = [];
      vi.stubGlobal('fetch', async (address, init) => {
        if (address.endsWith('/api/auth/session')) {
          return json(attempt++ === 0 ? session : { account: { id: account }, accessToken: 'fresh' });
        }
        headers.push(init.headers.Authorization);
        return init.headers.Authorization === 'Bearer fresh' ? json(inputs.chat()) : json({}, 401);
      });
      const client = await api.createOpenAIClient(signal, { cloudThreads: true });
      const row = { source: 'chatgpt', id: 'chat1' };
      if (account === 'test') {
        expect((await client.detail(row)).id).toBe('chat1');
        expect(headers).toEqual(['Bearer fixture-token', 'Bearer fresh']);
      } else {
        await expect(client.detail(row)).rejects.toMatchObject({ status: 401 });
        expect(headers).toEqual(['Bearer fixture-token']);
      }
      expect(attempt).toBe(2);
    }
  });

  it('honors extended file rate limits without losing remaining chat transcripts', async () => {
    let calls = 0;
    const client = await webClient(({ pathname }) => {
      if (pathname.includes('/conversation/')) return json(inputs.chat());
      calls++;
      return new Response('', { status: 429, headers: { 'Retry-After': '600' } });
    });
    const { manifest } = await backup([
      { source: 'file', id: 'file_unavailable', title: 'hold.pdf' },
      { source: 'file', id: 'file_next', title: 'next.pdf' },
      { source: 'chatgpt', id: 'chat1' }
    ], client);
    expect(calls).toBe(1);
    expect(manifest.failures.map((item) => item.files[0].stage)).toEqual(['lookup', 'not-requested']);
    expect(manifest.counts.chats).toBe(1);
  });

  it('preserves the diagnostic manifest and retry selection even if every file is denied', async () => {
    const rows = [{ source: 'file', id: 'file_no', title: 'report.pdf' }];
    const client = await webClient(() => json({ error: 'secret-data' }, 403));
    const { manifest, zip } = await backup(rows, client);
    expect(manifest.saved).toEqual([]);
    expect(manifest.failures[0].files[0]).toMatchObject({ stage: 'lookup', status: 403, fidelity: 'missing' });
    expect(exporting.openAIRetryRows(rows, manifest).matches).toEqual(rows);
    expect(Object.keys(zip.files)).toEqual(['manifest.json']);
  });
});
