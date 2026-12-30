import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import assets from '../src/lib/openai-assets.js';
import exporting from '../src/lib/openai-export.js';
import files from '../src/lib/openai-files.js';
import inputs from './openai-fixtures.js';

const JSZip = createRequire(import.meta.url)('../src/vendor/jszip.min.js');
const row = { source: 'chatgpt', id: 'chat1', title: 'Report' };
const options = { format: 'markdown', includeFiles: true };
const signal = new AbortController().signal;
const report = () => {};
const node = (parent, role, body, extra) => ({
  parent, message: { author: { role }, content: { content_type: 'text', parts: [body] }, ...extra }
});

function chat() {
  return {
    id: 'chat1', title: 'Report', is_archived: false, current_node: 'answer',
    mapping: {
      question: node(null, 'user', 'Help', { metadata: { attachments: [{ id: 'file-up', name: 'list.csv' }] } }),
      image: node('question', 'tool', '', {
        content: { content_type: 'multimodal_text', parts: [
          { content_type: 'image_asset_pointer', asset_pointer: 'file-service://file-up' },
          { content_type: 'image_asset_pointer', asset_pointer: 'sediment://file_pic' }
        ] }
      }),
      answer: node('image', 'assistant', '[PDF](sandbox:/mnt/data/a%20b.pdf) [again](sandbox:/mnt/data/a%20b.pdf)',
        { id: 'message-a' }),
      alternate: node('question', 'assistant', '<WritingBlock id="1" variant="document">First draft</WritingBlock>',
        { metadata: { writing_blocks: { 1: { title: 'Draft', content: 'Edited', variant: 'document' } } } })
    }
  };
}

async function archive(rows, client, settings = options) {
  vi.stubGlobal('JSZip', JSZip);
  const download = vi.fn();
  vi.stubGlobal('downloadFile', download);
  const result = await exporting.exportOpenAIZip(rows, settings, client, { signal, report });
  const zip = await JSZip.loadAsync(await download.mock.calls.at(-1)[0].arrayBuffer());
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  expect(manifest).toEqual(result);
  return { zip, manifest, download };
}

afterEach(() => vi.unstubAllGlobals());

describe('files and artifacts on every visible branch', () => {
  it('uses explicit nested IDs and unambiguous aliases for bare references in the same conversation', () => {
    const ref = '01a23bc456de789';
    const mapping = {
      citation: node(null, 'assistant', 'Reference', { metadata: { content_references: [{ file_id: ref }] } }),
      upload: node(null, 'user', '', { metadata: { attachments: [{ id: 'file_doc', file_id: ref, name: 'paper.pdf' }] } }),
      nested: node(null, 'assistant', '', { metadata: { content_references: [
        { file_id: 'short', data: { file: { id: 'file_src', name: 'source.c' } } }
      ] } })
    };
    expect(assets.collect(row, { mapping }, options).map((item) => item.id)).toEqual(['file_doc', 'file_src']);
    mapping.upload.message.metadata.attachments.push({ id: 'file_other', file_id: ref, name: 'paper.pdf' });
    expect(assets.collect(row, { mapping }, options).map((item) => item.id)).toContain(ref);
    delete mapping.upload;
    expect(assets.collect(row, { mapping }, options).map((item) => item.id)).toContain(ref);
  });

  it('resolves alternate pointer and ID fields in references, parts and nested files', () => {
    const ref = 'f123456789abcde';
    const mapping = {
      citation: node(null, 'assistant', '', { metadata: { content_references: [{ file_id: ref }] } }),
      files: node('citation', 'assistant', '[Source](sandbox:/mnt/data/code.c)', { metadata: { content_references: [
        { fileId: ref, data: { sandbox_path: '/mnt/data/code.c', file: { pointer: 'sediment://file_src', fileName: 'code.c' } } },
        { file_id: 'label', name: 'notes.tex', file: { library_id: 'libfile_notes' } },
        { fileId: 'file_py' }, { pointer: 'file-service://file_md' }, { library_id: 'libfile_page' },
        { id: 'widget', pointer: 'https://example.org/file_other' }
      ] } }),
      parts: node('files', 'user', '', { content: { content_type: 'multimodal_text', parts: [
        { fileId: 'file_upload' }, { library_id: 'libfile_other' }, { audio_asset_pointer: { pointer: 'sediment://file_audio' } }
      ] } })
    };
    expect(assets.collect(row, { mapping }, options)).toMatchObject([
      { id: 'file_src', name: 'code.c', messageId: 'files', sandboxPath: '/mnt/data/code.c' },
      { id: 'libfile_notes', libraryId: 'libfile_notes', name: 'notes.tex' },
      { id: 'file_py' }, { id: 'file_md' }, { id: 'libfile_page' },
      { id: 'file_upload', kind: 'upload' }, { id: 'libfile_other' }, { id: 'file_audio' }
    ]);
  });

  it('keeps conflicting nested descriptors separate without guessing the target of a citation', () => {
    const ref = 'f123456789abcde';
    const mapping = { answer: node(null, 'assistant', '', { metadata: { content_references: [
      { file_id: ref, name: 'ambiguous.md', data: { pointer: 'sediment://file_one' }, file: { fileId: 'file_two' } },
      { fileId: 'file_outer', name: 'outer.py', data: { file: { pointer: 'sediment://file_inner', name: 'inner.c' } } }
    ] } }) };
    expect(assets.collect(row, { mapping }, options)).toMatchObject([
      { id: ref, name: 'ambiguous.md' }, { id: 'file_one', name: '' }, { id: 'file_two', name: '' },
      { id: 'file_outer', name: 'outer.py' }, { id: 'file_inner', name: 'inner.c' }
    ]);
    mapping.answer.message.metadata.content_references = [
      { file_id: ref, data: { fileId: 'file_one', pointer: 'sediment://file_other' } }
    ];
    expect(assets.collect(row, { mapping }, options).map((file) => file.id)).toContain(ref);
  });

  it('limits storage-key recovery to structured generated files and safe sandbox paths', () => {
    const prefix = 'user-example/' + 'a'.repeat(32) + '/mnt/data/';
    const mapping = {
      answer: node(null, 'assistant', '', { metadata: { generated_files: [
        { id: 'file_a', name: prefix + 'figures/plot.png' },
        { id: 'file_b', name: prefix + '../outside.png' },
        { id: 'file_c', name: 'other/' + prefix + 'wrong.png' }
      ] } }),
      upload: node(null, 'user', '', { metadata: { attachments: [{ id: 'file_d', name: prefix + 'upload.png' }] } })
    };
    const found = assets.collect(row, { mapping }, options);
    expect(found[0]).toMatchObject({ id: 'file_a', name: 'plot.png', sandboxPath: '/mnt/data/figures/plot.png',
      storedFirst: true, messageId: 'answer' });
    expect(found.slice(1).every((file) => !file.sandboxPath)).toBe(true);
  });

  it('uses explicit stored IDs over reference labels and keeps genuine path versions separate', () => {
    const mapping = {
      start: node(null, 'assistant', '[code](sandbox:/mnt/data/my%20code.py)', { metadata: {
        generated_files: [{ file_id: 'short-label', asset_pointer: 'sediment://file_script',
          name: 'my code.py', url: 'sandbox:/mnt/data/my%20code.py' }],
        content_references: [
          { file_id: 'citation', name: 'document.pdf', data: { file_id: 'file-doc' } },
          { file_id: 'no-alternate' }
        ]
      } }),
      other: node('start', 'assistant', '[changed](sandbox:/mnt/data/my%20code.py)')
    };
    expect(assets.collect(row, { mapping }, options)).toMatchObject([
      { id: 'file_script', messageId: 'start', sandboxPath: '/mnt/data/my code.py' },
      { id: 'file-doc', name: 'document.pdf' },
      { id: 'no-alternate' },
      { kind: 'sandbox', messageId: 'other', sandboxPath: '/mnt/data/my code.py' }
    ]);
  });

  it('finds typed files, deduplicates references and uses edited Canvas text', () => {
    const data = chat();
    const extra = { metadata: { attachments: [{ name: 'private', id: 'file-secret' }] } };
    data.mapping.a = node(null, 'system', 'private', extra);
    data.mapping.b = node(null, 'assistant', 'private', { ...extra, channel: 'analysis' });
    data.mapping.c = node(null, 'assistant', 'private', { metadata: { ...extra.metadata, is_hidden: true } });
    data.mapping.d = node(null, 'user', '[secret](sandbox:/mnt/data/secret)');
    data.mapping.e = node(null, 'assistant', 'https://example.com/private.png');
    const found = assets.collect(row, data, options);
    expect(found).toMatchObject([
      { kind: 'upload', id: 'file-up', name: 'list.csv' },
      { kind: 'generated', id: 'file_pic' },
      { kind: 'sandbox', name: 'a b.pdf', messageId: 'message-a', sandboxPath: '/mnt/data/a b.pdf' },
      { kind: 'canvas', name: 'Draft.md', content: 'Edited' }
    ]);
    expect(JSON.stringify(found)).not.toMatch(/secret|private|First draft/);
  });

  it('reconstructs legacy canvases along each branch and flags unsafe or missing edits', () => {
    const call = (parent, action, input) => node(parent, 'assistant', JSON.stringify(input), { recipient: 'canmore.' + action + '_textdoc' });
    const reply = (parent, version, extra = {}) => node(parent, 'tool', '', {
      metadata: { canvas: { textdoc_id: 'doc', version, ...extra } }
    });
    const update = (pattern, replacement) => call('created', 'update', { updates: [{ pattern, replacement }] });
    const mapping = {
      left: update('first', 'second'), right: update('.*', 'alternate'),
      unsafe: update('(a+)+$', 'bad'), gap: update('first', 'bad'),
      created: reply('start', 1), edited: reply('left', 2, { from_version: 1 }),
      missing: reply('gap', 7, { from_version: 6 }),
      start: call(null, 'create', { name: 'app', type: 'code/python', content: 'first' })
    };
    expect(assets.collect(row, { mapping }, options)).toMatchObject([
      { name: 'app.py', content: 'second', fidelity: 'reconstructed' },
      { name: 'app.py', content: 'alternate', fidelity: 'reconstructed' },
      { name: 'app.py', content: 'first', fidelity: 'incomplete' },
      { name: 'app.py', content: 'first', fidelity: 'incomplete' }
    ]);
  });

  it('saves binary originals, reports an expired file and reuses bytes across the Library and chat', async () => {
    const download = vi.fn(async (file) => {
      if (file.kind === 'sandbox') throw new Error('expired');
      return { content: new Uint8Array([255, 0, 7]), mime: 'image/png' };
    });
    const { zip, manifest } = await archive([row, { source: 'file', id: 'file-up', title: 'list.csv' }],
      { detail: chat, download });
    expect(download).toHaveBeenCalledTimes(3);
    expect(manifest.files).toEqual({ saved: 3, missing: 1, incomplete: 0 });
    const [saved, library] = manifest.saved;
    expect(library.path).toBe('Active/Report/files/list.csv');
    expect([...await zip.file(library.path).async('uint8array')]).toEqual([255, 0, 7]);
    expect(saved.files[1]).toMatchObject({ bytes: 3, path: 'Active/Report/artifacts/file_pic.png' });
    expect(saved.files[2]).toMatchObject({ path: null, fidelity: 'missing', message: 'expired' });
    expect(await zip.file(saved.files[3].path).async('string')).toBe('Edited');
    expect(await zip.file(saved.path).async('string')).not.toContain('First draft');
  });

  it('keeps file paths safe, preserves extensions and disambiguates case-insensitive collisions', async () => {
    const data = chat();
    data.mapping.question.message.metadata.attachments = [
      { name: '../a/NUL.pdf', id: 'file-up' }, { name: 'test.csv', id: 'file-x' }, { name: 'TEST.csv', id: 'file-y' },
      { name: 'CON.txt', id: 'file-z' }, { name: '📝'.repeat(140) + '.pdf', id: 'file-long' }
    ];
    const { manifest } = await archive([row], { detail: () => data, download: () => ({ content: 'file' }) });
    const paths = manifest.saved[0].files.map((file) => file.path);
    expect(paths[2]).toMatch(/TEST \(2\)\.csv$/);
    expect(paths[3]).toMatch(/_CON.txt$/);
    expect(Buffer.byteLength(paths[4].split('/').pop())).toBeLessThan(255);
    expect(paths[4]).toMatch(/\.pdf$/);
    expect(paths.join()).not.toMatch(/\.\.\/|\\/);
  });

  it('skips all file requests when disabled, stops on cancellation and keeps partial results on sign-out', async () => {
    const download = vi.fn().mockRejectedValue(Object.assign(new Error('signed out'), { status: 401 }));
    const client = { detail: chat, download };
    const plain = await archive([row], client, { ...options, includeFiles: false });
    expect(plain.manifest.saved[0].files).toEqual([]);
    expect(download).not.toHaveBeenCalled();
    const { manifest } = await archive([row, { ...row, id: 'next' }], client);
    expect(download).toHaveBeenCalledOnce();
    expect(manifest.files).toMatchObject({ saved: 1, missing: 3 });
    expect(manifest.failures[0].id).toBe('next');
    const controller = new AbortController();
    const saved = vi.fn();
    vi.stubGlobal('downloadFile', saved);
    download.mockImplementationOnce(() => { controller.abort(); return { content: 'file' }; });
    expect(await exporting.exportOpenAIZip([row], options, client, { signal: controller.signal, report })).toBeNull();
    expect(saved).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('counts binary bytes when splitting and references every part from the final manifest', async () => {
    vi.stubGlobal('DMT_PART_LIMIT_BYTES', 1024);
    const client = { detail: chat, download: () => ({ content: new Uint8Array(1100) }) };
    const { manifest, download } = await archive([row], client);
    expect(manifest.parts).toEqual(download.mock.calls.map((call) => call[1]));
    expect(manifest.parts).toHaveLength(4);
  });
});

describe('offline files and Codex', () => {
  it('reads only ID-matched entries from a selected ZIP and never goes online to fill gaps', async () => {
    vi.stubGlobal('JSZip', JSZip);
    const zipped = new JSZip();
    zipped.file('conversations-000.json', JSON.stringify([chat()]));
    zipped.file('files/file-up-list.csv', 'hello');
    zipped.file('user.json', 'private');
    zipped.file('a b.pdf', 'private');
    zipped.file('images/file_pic-original.png', new Uint8Array([1, 0, 9]));
    const input = new File([await zipped.generateAsync({ type: 'nodebuffer' })], 'backup.zip');
    const { rows } = await files.readChatGPTFiles([input], signal);
    const client = { detail: vi.fn(), download: vi.fn() };
    const { manifest, zip } = await archive(rows, client);
    expect(manifest.files).toMatchObject({ saved: 3, missing: 1 });
    expect(await zip.file('Active/Report/files/list.csv').async('string')).toBe('hello');
    expect(zip.file(/\.png$/)).toHaveLength(1);
    expect(zip.file(/user\.json|\.pdf$/)).toHaveLength(0);
    expect(client.detail).not.toHaveBeenCalled();
    expect(client.download).not.toHaveBeenCalled();
  });

  it('loads an extracted export directory without opening unrelated account files', async () => {
    const directory = (name, body) => Object.assign(new File([body], name), { webkitRelativePath: 'Export/' + name });
    const unrelated = directory('user.json', 'private');
    unrelated.text = unrelated.arrayBuffer = vi.fn();
    const { rows } = await files.readChatGPTFiles([unrelated,
      directory('conversations.json', JSON.stringify([chat()])), directory('file-up-list.csv', 'local')], signal);
    expect(await rows[0].readAsset({ id: 'file-up' })).toMatchObject({ content: new TextEncoder().encode('local') });
    await expect(rows[0].readAsset({ id: 'user' })).rejects.toThrow('not found');
    expect(unrelated.text).not.toHaveBeenCalled();
  });

  it('walks the Codex turn tree in parent order, retaining alternate attempts in JSON', async () => {
    const { current_user_turn: first, current_assistant_turn: last } = inputs.task();
    const data = { current_turn_id: 'last', turn_mapping: {
      last: { turn: last, parent: 'first' },
      other: { turn: { output_items: [{ type: 'message', content: 'other answer' }] }, parent: 'first' },
      first: { turn: first, parent: null }
    } };
    const task = { source: 'codex', id: 'task', read: () => data };
    const plain = await exporting.openAIFile(task, options, null);
    expect(plain.record.messages.map((m) => m.text)).toEqual(['Run the tests', 'Checking tests', 'All passed']);
    expect(plain.files).toEqual([]);
    const json = await exporting.openAIFile(task, { ...options, format: 'json', includeTools: true }, null);
    expect(json.record.messages.at(-1)).toMatchObject({ text: 'other answer', parent_turn_id: 'first', turn_id: 'other' });
    expect(json.files[0].content).toMatch(/^diff --git/);
    data.turn_mapping.first.parent = 'last';
    await expect(exporting.openAIFile(task, options, null)).rejects.toThrow('Cycle');
  });

  it('applies mirrored changes once per turn without discarding new edits with a reused ID', async () => {
    const edit = (type, diff) => ({ type: 'fileChange', status: 'completed', id: 'edit',
      changes: [{ path: 'app.py', kind: { type }, diff }] });
    const update = edit('update', '@@ -1 +1 @@\n-one\n+two\n');
    const undo = edit('update', '@@ -1 +1 @@\n-two\n+one\n');
    const turns = [
      { output_items: [edit('add', 'one\n'), update], worklog: { messages: [{ ...update }, undo] } },
      { output_items: [update] }
    ];
    const task = { source: 'codex', id: 'task', read: () => ({ turns }) };
    const { files } = await exporting.openAIFile(task, { ...options, includeCode: true }, null);
    expect(files.filter((file) => file.kind === 'diff')).toHaveLength(4);
    expect(files.at(-1)).toMatchObject({ name: 'app.py', fidelity: 'reconstructed', content: 'two\n' });
  });

  it('only saves local Codex patches when tool activity is enabled', async () => {
    const event = { type: 'event_msg', payload: { type: 'turn_diff', unified_diff: 'diff --git' } };
    const task = { source: 'local', id: 'session', read: () => inputs.rollout() + '\n' + JSON.stringify(event) };
    expect((await exporting.openAIFile(task, options, null)).files).toEqual([]);
    const result = await exporting.openAIFile(task, { ...options, includeTools: true }, null);
    expect(result.files).toEqual([{ kind: 'diff', name: 'Changes.diff', content: 'diff --git' }]);
  });

  it('exports embedded Codex images without disclosing hidden media or fetching URLs', async () => {
    const part = { type: 'input_image', image_url: 'data:image/png;base64,AQID' };
    const log = [
      { type: 'message', role: 'user', content: [part, { ...part, image_url: 'https://example.org/image' }] },
      { type: 'message', role: 'developer', content: [part] },
      { type: 'image_generation_call', result: 'BAUG' },
      { type: 'image_generation_call', channel: 'analysis', result: 'private' }
    ].map((payload) => JSON.stringify({ type: 'response_item', payload })).join('\n');
    const session = { source: 'local', id: 'test', read: () => log };
    const { manifest, zip } = await archive([session], null);
    expect(manifest.files).toEqual({ saved: 2, missing: 0, incomplete: 0 });
    const [input, generated] = manifest.saved[0].files;
    expect([...await zip.file(input.path).async('uint8array')]).toEqual([1, 2, 3]);
    expect([...await zip.file(generated.path).async('uint8array')]).toEqual([4, 5, 6]);
    expect(JSON.stringify(manifest)).not.toMatch(/AQID|private|BAUG/);
  });
});
