import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import verify from '../src/lib/openai-verify.js';
import exporting from '../src/lib/openai-export.js';

const JSZip = createRequire(import.meta.url)('../src/vendor/jszip.min.js');
const hash = (body) => createHash('sha256').update(body).digest('hex');
const signal = new AbortController().signal;
const zipFile = async (zip, name) => new File([await zip.generateAsync({ type: 'nodebuffer' })], name);

async function fixture({ change = false, broken = false, omit = false, duplicate = false, expired = false } = {}) {
  const first = new JSZip(), last = new JSZip();
  const manifest = {
    parts: ['test-part1.zip', 'test-part2.zip'], requested: 4, warnings: [],
    saved: [], failures: [], files: { missing: 1 }
  };
  const assets = [];
  const add = (name, data, info = {}) => {
    const path = 'Library/' + name;
    assets.push({ name, path, kind: 'library', source: 'file', fidelity: 'original',
      bytes: Buffer.byteLength(data), sha256: hash(data), ...info });
    if (omit && name === 'script.py') return;
    if (duplicate && name === 'script.py') last.file(path, data);
    first.file(path, change && name === 'doc.tex' ? 'b' : data);
  };
  add('report.PDF', broken ? '%PDF-1.7\ntruncated' : '%PDF-1.7\n%%EOF');
  add('README.md', '# Title');
  add('doc.tex', 'a');
  add('script.py', 'print(1)');
  add('test.c', 'int main() {}');
  add('Project.zip', await new JSZip().file('Sources/App.swift', 'print(1)').generateAsync({ type: 'nodebuffer' }));
  add('Example.swift', 'let n = 42', { kind: 'code', source: 'inline', fidelity: 'snippet' });
  add('Instructions.md', '# Private', { kind: 'instructions', source: 'inline' });
  add('Rebuilt.swift', 'print(0)', { kind: 'source', fidelity: 'reconstructed', source: 'inline' });
  last.file('chat.md', '# Chat');
  manifest.saved.push(
    { source: 'chatgpt', id: 'chat-one', path: 'chat.md', files: assets },
    { source: 'file', id: 'same-file', path: assets[0].path, files: [{ ...assets[0], reused: true }] },
    { source: 'codex', id: 'task_one', files: [] }
  );
  manifest.failures.push({ source: 'file', id: 'private-id', files: [
    { kind: 'library', fidelity: 'missing', name: 'secret.md', message: 'Unsupported file download address.',
      addressCategory: 'other-file-host', stage: 'content' }
  ] });
  if (expired) {
    manifest.files.missing++;
    assets.push({ kind: 'sandbox', name: 'doc.tex', fidelity: 'missing', stage: 'lookup', status: 404 });
  }
  last.file('manifest.json', JSON.stringify(manifest));
  const parts = [await zipFile(last, manifest.parts[1]), await zipFile(first, manifest.parts[0])];
  return { manifest, parts };
}

describe('backup verification', () => {
  it('suggests same-name verified Library paths locally without resolving or sharing missing references', async () => {
    for (const change of [false, true]) {
      const { parts } = await fixture({ expired: true, change });
      const result = await verify.check(parts, { signal });
      expect(result.summary.missingReferences).toBe(2);
      expect(result.summary.zip.sameNameReferences).toBe(change ? 0 : 1);
      expect(result.candidates.get(result.missing[0])).toEqual(change ? undefined : ['Library/doc.tex']);
      expect(JSON.stringify(result.summary)).not.toContain('doc.tex');
    }
  });

  it('counts only same-session patch links, checks their bytes and preserves older missing totals', async () => {
    const path = 'Codex/Changes.json';
    const patch = { kind: 'diff', name: 'Changes.json', source: 'inline', fidelity: 'original',
      path, sha256: hash('edit'), bytes: 4 };
    const source = { kind: 'source', name: 'main.swift', source: 'inline', fidelity: 'patch-only',
      patchPaths: [path], path: null, sha256: null, bytes: 0 };
    const manifest = { parts: ['backup.zip'], saved: [{ source: 'codex', id: 'demo', files: [patch, source] }],
      failures: [], files: { missing: 0, patchOnly: 1 } };
    const { summary } = verify.inventory(manifest);
    expect(summary).toMatchObject({ patchOnly: 1, originals: 0, missingReferences: 0, conflictingEntries: 0 });
    expect(summary.types.Swift.patchOnly).toBe(1);
    const zip = new JSZip().file('manifest.json', JSON.stringify(manifest));
    const check = async () => verify.check([await zipFile(zip, manifest.parts[0])]);
    expect((await check()).issues).toEqual([{ name: path, reason: 'Absent from ZIP' }]);
    zip.file(path, 'fake');
    expect((await check()).issues[0].reason).toBe('Size or SHA-256 mismatch');
    zip.file(path, 'edit');
    expect((await check()).issues).toEqual([]);
    manifest.saved[0].files = [source];
    manifest.saved.push({ source: 'codex', id: 'other', files: [patch] });
    const invalid = verify.inventory(manifest).summary;
    expect(invalid).toMatchObject({ missingReferences: 1, patchOnly: 0 });
    expect(invalid.conflictingEntries).toBeGreaterThan(0);
    manifest.files = { missing: 1 };
    manifest.saved[0].files = [patch, { kind: 'source', name: 'main.swift', stage: 'file',
      fidelity: 'missing', message: 'Only an edit was available. See the saved patch.' }];
    const legacy = verify.inventory(manifest).summary;
    expect(legacy).toMatchObject({ patchOnly: 0, legacyEdits: 1, missingReferences: 1, conflictingEntries: 0 });
    expect(legacy.errors).toEqual({});
  });

  it('only includes a valid build ID and known address categories in counts', async () => {
    const { manifest } = await fixture();
    manifest.exporterBuild = 'b01d12345678';
    manifest.appVersion = '1.2.3';
    expect(verify.buildLabel(manifest)).toBe('v1.2.3 · b01d12345678');
    const file = manifest.failures[0].files[0];
    file.addressCategory = 'library-id-mismatch';
    expect(verify.inventory(manifest).summary).toMatchObject({
      appVersion: '1.2.3', exporterBuild: manifest.exporterBuild, addressCategories: { 'library-id-mismatch': 1 }
    });
    manifest.exporterBuild = 'private text';
    manifest.appVersion = '1.2.3 private';
    expect(verify.buildLabel(manifest)).toBe('');
    expect(verify.buildLabel({ exporterBuild: 'b01d12345678' })).toBe('b01d12345678');
    file.addressCategory = 'private address';
    expect(verify.inventory(manifest).summary).toMatchObject({ appVersion: null, exporterBuild: null, addressCategories: {} });
  });

  it('checks parts in any order and separates snippets, embedded archives and originals', async () => {
    const { parts, manifest } = await fixture();
    expect(verify.inventory(manifest).summary.zip).toBeUndefined();
    const result = await verify.check(parts, { signal });
    expect(result.issues).toEqual([]);
    expect(result.summary.zip.verifiedOriginals).toBe(6);
    expect(result.summary.types.PDF).toMatchObject({ listed: 1, verified: 1 });
    expect(result.summary.types.Swift).toMatchObject({ listed: 0, verified: 0, snippets: 1, nestedNames: 1 });
    expect(result.summary.types.Markdown).toMatchObject({ listed: 1, verified: 1, missingReferences: 1 });
    expect(result.summary.errors).toEqual({ 'Unsupported file download address': 1 });
    expect(result.summary.addressCategories).toEqual({ 'other-file-host': 1 });
    expect(JSON.stringify(result.summary)).not.toMatch(/private-id|chat-one|secret|test-part|[0-9a-f]{64}/);
  });

  it('catches changes of equal length, missing members and bad PDF markers', async () => {
    const { parts } = await fixture({ change: true, broken: true, omit: true });
    const result = await verify.check(parts);
    expect(result.issues.map((item) => item.reason)).toEqual([
      'Check PDF header and end marker', 'Size or SHA-256 mismatch', 'Absent from ZIP'
    ]);
    expect(result.summary.zip.verifiedOriginals).toBe(3);
  });

  it('rejects invalid file metadata and never copies input strings to counts', async () => {
    const { manifest } = await fixture();
    manifest.warnings = { length: 'private' };
    manifest.failures[0].files[0].addressCategory = 'chatgpt-estuary';
    expect(verify.inventory(manifest).summary.addressCategories).toEqual({ 'chatgpt-estuary': 1 });
    manifest.failures[0].files[0].addressCategory = 'private';
    expect(JSON.stringify(verify.inventory(manifest).summary)).not.toContain('private');
    manifest.saved[0].files[0].bytes = 'private';
    expect(() => verify.inventory(manifest)).toThrow('metadata');
    delete manifest.saved[0].files[0].bytes;
    expect(() => verify.inventory(manifest)).toThrow('metadata');
  });

  it('rejects ambiguous or incomplete inputs and stops on cancellation', async () => {
    const { parts } = await fixture({ duplicate: true });
    expect((await verify.check(parts)).issues[0].reason).toBe('Duplicate ZIP entry');
    expect((await verify.check(parts.slice(0, 1))).summary.zip.missingOrRenamedParts).toBe(1);
    await expect(verify.check(parts.slice(1))).rejects.toThrow('root manifest');
    await expect(verify.check([parts[0], parts[0]])).rejects.toThrow('one backup');
    await expect(verify.check(parts, { signal: AbortSignal.abort() })).resolves.toBeNull();
  });

  it('excludes an original when a reused entry makes a different claim about its contents', async () => {
    const { parts, manifest } = await fixture();
    const last = await JSZip.loadAsync(await parts[0].arrayBuffer());
    manifest.saved[1].files[0].sha256 = hash('different data');
    last.file('manifest.json', JSON.stringify(manifest));
    const result = await verify.check([await zipFile(last, parts[0].name), parts[1]]);
    expect(result.summary.conflictingEntries).toBe(1);
    expect(result.summary.types.PDF.verified).toBe(0);
  });

  it('requires one verified archive copy per current original, and checks task and environment IDs', async () => {
    const { parts, manifest } = await fixture({ change: true });
    const archive = await verify.check(parts);
    const original = manifest.saved[0].files[1];
    manifest.saved.push({ source: 'file', id: 'another', files: [{ ...original, path: 'Library/more.md' }] },
      { source: 'codex', id: 'task_two' }, { source: 'environment', id: 'env' });
    const { summary } = verify.compare(archive, manifest);
    expect(summary).toMatchObject({ availableOriginals: 7, matchedOriginals: 5, tasks: 2, absentTasks: 1,
      // The failed Library item in the fixture also has no saved copy.
      absentEnvironments: 1, absentRows: 4, missingReferences: 1 });
    expect(summary.types.Markdown).toEqual({ available: 2, matched: 1, unavailable: 1 });
    expect(summary.types.LaTeX.matched).toBe(0);
    manifest.failures.push({ source: 'codex', id: 'inaccessible', stage: 'detail' });
    expect(verify.compare(archive, manifest).summary).toMatchObject({ tasks: 3, absentTasks: 2, failedRows: 2 });
  });

  it('compares local project paths, including empty files, independently of web copies', async () => {
    const local = (path, content) => Object.assign(new File([content], path.split('/').pop()), {
      webkitRelativePath: 'Project/' + path
    });
    const inputs = [local('src/App.swift', 'let i = 1'), local('empty.c', ''), local('extra.py', 'print(0)'),
      local('moved.py', 'print(1)'), local('duplicate.py', 'print(1)')];
    const zip = new JSZip();
    const project = { source: 'folder', id: 'one', title: 'Project', path: 'Codex/Project/environment.json', files: [] };
    zip.file(project.path, '{}');
    for (const input of inputs.slice(0, 2)) {
      const path = 'Codex/Project/files/' + input.webkitRelativePath.slice('Project/'.length);
      const data = await input.text();
      zip.file(path, data);
      project.files.push({ path, bytes: input.size, sha256: hash(data), source: 'folder', fidelity: 'original' });
    }
    zip.file('Library/web.py', 'print(1)');
    const other = { source: 'file', id: 'two', files: [{ path: 'Library/web.py', bytes: 8, sha256: hash('print(1)'),
      source: 'file', fidelity: 'original' }] };
    zip.file('manifest.json', JSON.stringify({ parts: ['one.zip'], saved: [project, other], failures: [], files: { missing: 0 } }));
    const archive = await verify.check([await zipFile(zip, 'one.zip')]);
    expect(archive.summary.zip.verifiedOriginals).toBe(3);
    const result = await verify.compareFolder(archive, inputs);
    expect(result.summary).toMatchObject({ selected: 5, matched: 3, projectPaths: 2, unreadable: 0 });
    expect(result.summary.types.Swift.projectPaths).toBe(1);
    expect(JSON.stringify(result.summary)).not.toMatch(/App\.swift|src\/|extra\.py/);
    expect(result.issues).toHaveLength(3);
    await expect(verify.compareFolder(archive, inputs, { signal: AbortSignal.abort() })).resolves.toBeNull();
  });

  it('builds the comparison from fresh account rows only and skips memories and ZIP generation', async () => {
    const client = {
      list: vi.fn().mockResolvedValue({ rows: [{ id: 'live', title: 'A.c', source: 'file' }], warnings: [] }),
      download: vi.fn().mockResolvedValue({ content: new TextEncoder().encode('int x;') }),
      memory: vi.fn()
    };
    const result = await exporting.inspectOpenAIWorkspace(client, signal, () => {});
    expect(client.download).toHaveBeenCalledWith(expect.objectContaining({ id: 'live' }));
    expect(result.saved[0].files[0].sha256).toEqual(hash('int x;'));
    expect(result.parts).toBeUndefined();
    expect(client.memory).not.toHaveBeenCalled();
    const { parts } = await fixture();
    const archive = await verify.check(parts);
    expect(verify.compare(archive, result).summary).toMatchObject({ availableOriginals: 1, matchedOriginals: 0 });
  });
});
