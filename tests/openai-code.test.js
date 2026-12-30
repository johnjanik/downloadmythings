import { describe, expect, it } from 'vitest';
import openAICodeFiles from '../src/lib/openai-code.js';

function sources(...files) {
  openAICodeFiles(files);
  return files.filter((file) => file.kind === 'source');
}

const change = (type, diff, path = 'src/main.c', move) => ({ kind: 'diff', change: { type, diff, path, move } });
const diff = (content) => ({ kind: 'diff', content });
const patch = (...lines) => diff(['*** Begin Patch', ...lines, '*** End Patch'].join('\n'));
const marker = '\\ No newline at end of file';

describe('Codex source reconstruction', () => {
  it('requires evidence of an empty base for insert-only cloud updates', () => {
    const insert = '@@ -0,0 +1,2 @@\n+one\n+two\n';
    expect(sources(change('update', insert))).toEqual([
      { kind: 'source', directories: ['src'], name: 'main.c', content: undefined, fidelity: 'incomplete', patchIndexes: [0] }
    ]);
    for (const records of [
      [change('add', ''), change('update', insert)],
      [change('update', '--- /dev/null\n+++ b/src/main.c\n' + insert)],
      [diff('diff --git a/src/main.c b/src/main.c\nnew file mode 100644\n--- /dev/null\n+++ b/src/main.c\n' + insert)]
    ]) {
      expect(sources(...records)).toEqual([
        { kind: 'source', directories: ['src'], name: 'main.c', content: 'one\ntwo\n', fidelity: 'reconstructed' }
      ]);
    }
    expect(sources(change('add', 'three\n'), change('update', insert))[0].content).toBe('one\ntwo\nthree\n');
  });

  it('checks both coordinates across insertions, repeated lines and deletions', () => {
    const edits = [
      '@@ -0,0 +1 @@', '+start', '@@ -2 +3 @@ function', '-same', '+changed', '@@ -4 +4,0 @@', '-end'
    ].join('\n');
    expect(sources(change('add', 'same\nsame\nsame\nend\n'), change('update', edits))[0])
      .toMatchObject({ content: 'start\nsame\nchanged\nsame\n', fidelity: 'reconstructed' });
  });

  it('can recover a complete update spanning line one through an explicit end of output', () => {
    const edit = change('update', '@@ -1 +1 @@\n-old\n' + marker + '\n+new\n' + marker + '\n');
    expect(sources(edit)[0]).toMatchObject({ content: 'new', fidelity: 'reconstructed' });
    const context = change('update', '@@ -1,2 +1,3 @@\n-old\n+new\n+added\n end\n' + marker);
    expect(sources(context)[0]).toMatchObject({ content: 'new\nadded\nend', fidelity: 'reconstructed' });
  });

  it.each([
    '@@ -1 +1 @@\n-old\n+new',
    '@@ -1 +1 @@\n-old\n' + marker + '\n+new',
    '@@ -2 +1 @@\n-old\n+new\n' + marker,
    '@@ -1 +2 @@\n-old\n+new\n' + marker,
    '@@ -1,2 +1 @@\n-old\n+new\n' + marker,
    '@@ -1 +1,2 @@\n-old\n+new\n' + marker,
    '@@ -0,0 +1 @@\n+new\n' + marker,
    '@@ -1 +1 @@\n-old\n+\n' + marker,
    '@@ -1 +1,2 @@\n-old\n+new\n' + marker + '\n+last\n' + marker,
    '@@ -1,2 +1 @@\n-old\n' + marker + '\n-extra\n+new\n' + marker,
    '@@ -1 +1 @@\n-old\n+new\n@@ -2 +2 @@\n-old\n+new\n' + marker
  ])('keeps ambiguous or malformed missing-base hunks as patches %j', (edit) => {
    expect(sources(change('update', edit))[0])
      .toMatchObject({ content: undefined, fidelity: 'incomplete', patchIndexes: [0] });
  });

  it('never overrides a conflicting known file, even after another failed edit', () => {
    const add = change('add', 'different\n');
    const edit = change('update', '@@ -1 +1 @@\n-old\n+new\n' + marker);
    for (const files of [[add, edit], [add, change('update', 'truncated'), edit]]) {
      expect(sources(...files)[0]).toMatchObject({
        content: undefined, lastKnownContent: 'different\n', fidelity: 'incomplete'
      });
    }
  });

  it('places a context-free local insert only when the empty base is known', () => {
    const insert = patch('*** Update File: src/main.c', '@@', '+new');
    expect(sources(patch('*** Add File: src/main.c'), insert)[0])
      .toMatchObject({ content: 'new\n', fidelity: 'reconstructed' });
    expect(sources(insert)[0]).toMatchObject({ content: undefined, fidelity: 'incomplete' });
    expect(sources(change('add', 'exists\n'), insert)[0])
      .toMatchObject({ content: undefined, lastKnownContent: 'exists\n', fidelity: 'incomplete' });
  });

  it('preserves terminal newlines as recorded, including changes to the final newline', () => {
    const add = diff('--- /dev/null\n+++ b/src/main.c\n@@ -0,0 +1 @@\n+before\n' + marker + '\n');
    const edit = change('update', '@@ -1 +1 @@\n-before\n' + marker + '\n+after\n');
    expect(sources(add)[0].content).toBe('before');
    expect(sources(add, edit)[0].content).toBe('after\n');
    expect(sources(add, edit, change('update', '@@ -1 +1 @@\n-after\n+new\n' + marker))[0].content).toBe('new');
  });

  it('keeps CRLF source lines distinct from LF diff headers', () => {
    const add = diff('--- /dev/null\n+++ b/src/main.c\n@@ -0,0 +1 @@\n+before\r\n');
    const edit = change('update', '@@ -1 +1 @@\n-before\r\n+after\r\n');
    expect(sources(add, edit)[0].content).toBe('after\r\n');
  });

  it('uses an explicit end-of-file anchor to disambiguate local changes', () => {
    const add = patch('*** Add File: src/main.c', '+a', '+a');
    const edit = patch('*** Update File: src/main.c', '@@', '-a', '+b', '*** End of File');
    expect(sources(add, edit)[0].content).toBe('a\nb\n');
  });

  it.each([
    '@@ -1 +2 @@\n-old\n+new\n',
    '@@ -3 +3 @@\n-old\n+new\n',
    '@@ -1 +1,2 @@\n-old\n+new\n',
    '@@ -1 +1 @@\n-other\n+new\n',
    '@@ -1 +1 @@\n-old\n+new\n@@ -2 +2 @@\n-cut off',
    '@@ -1 +1 @@\n-old\n+new\nbogus',
    'truncated'
  ])('keeps the last complete version separate after an invalid edit %j', (edit) => {
    const result = sources({ kind: 'upload' }, change('add', 'old\n'), change('update', edit),
      { kind: 'code' }, change('update', '@@ -1 +1 @@\n-old\n+not safe\n', 'src/main.c', 'lib/main.c'));
    expect(result).toEqual([{
      kind: 'source', name: 'main.c', directories: ['lib'], fidelity: 'incomplete',
      content: undefined, lastKnownContent: 'old\n', patchIndexes: [1, 2, 4]
    }]);
  });

  it('retains the history of unavailable sources through moves and resets on a new base', () => {
    const first = patch('*** Update File: old/main.c', '@@', '-foo', '+bar');
    const second = patch('*** Update File: old/main.c', '*** Move to: src/main.c', '@@', '-bar', '+baz');
    expect(sources(first, second)).toEqual([{
      kind: 'source', name: 'main.c', directories: ['src'], fidelity: 'incomplete',
      content: undefined, patchIndexes: [0, 1]
    }]);
    expect(sources(first, second, change('add', ''), change('update', 'invalid'))[0])
      .toMatchObject({ content: undefined, lastKnownContent: '', patchIndexes: [2, 3] });
  });

  it('rejects ambiguous context, incomplete patches and truncated new files', () => {
    const add = patch('*** Add File: src/main.c', '+x', '+x');
    expect(sources(add, patch('*** Update File: src/main.c', '@@', '-x', '+y'))[0])
      .toMatchObject({ content: undefined, lastKnownContent: 'x\nx\n', patchIndexes: [0, 1] });
    for (const broken of [
      diff('*** Begin Patch\n*** Add File: src/main.c\n+partial'),
      diff('--- /dev/null\n+++ b/src/main.c\n@@ -0,0 +1,2 @@\n+partial')
    ]) {
      expect(sources(broken)[0]).toMatchObject({ content: undefined, fidelity: 'incomplete', patchIndexes: [0] });
    }
  });

  it('allows an edit to recur after a revert, and drops deleted paths', () => {
    const add = patch('*** Add File: src/main.c', '+a');
    const edit = patch('*** Update File: src/main.c', '@@', '-a', '+b');
    const undo = patch('*** Update File: src/main.c', '@@', '-b', '+a');
    expect(sources(add, edit, undo, edit)[0].content).toBe('b\n');
    expect(sources(add, diff('--- a/src/main.c\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n'))).toEqual([]);
    expect(sources(add, change('delete', ''))).toEqual([]);
  });

  it('carries known content through a Git rename without retaining a stale path', () => {
    const rename = diff('diff --git a/src/main.c b/lib/new.c\nsimilarity index 100%\nrename from src/main.c\nrename to lib/new.c\n');
    expect(sources(change('add', 'line\n'), rename)).toEqual([{
      kind: 'source', name: 'new.c', directories: ['lib'], fidelity: 'reconstructed', content: 'line\n'
    }]);
  });
});
