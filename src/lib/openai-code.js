// Codex records can contain whole files, or just edits. Only build a
// source file from a complete base. Never run code or open a path in a log.
function openAICodeFiles(files) {
  const sources = new Map();
  const partial = new Set();

  function save(path, content) {
    if (!path || /[\0\r\n]/.test(path)) return;
    if (typeof content === 'string') {
      sources.set(path, content);
      partial.delete(path);
    } else {
      partial.add(path);
    }
  }

  function apply(path, lines) {
    if (!sources.has(path) || partial.has(path)) return save(path);
    const original = sources.get(path).split('\n');
    const output = [];
    let start = 0;
    for (const hunk of lines.join('\n').split(/^@@.*\n/m).filter(Boolean)) {
      const edits = hunk.split('\n').filter((line) => /^[ +\-]/.test(line));
      const before = edits.filter((line) => line[0] !== '+').map((line) => line.slice(1));
      const after = edits.filter((line) => line[0] !== '-').map((line) => line.slice(1));
      // Require a unique, exact context match. A guess could corrupt code.
      if (!before.length) return save(path);
      let found = -1;
      for (let i = start; i <= original.length - before.length; i++) {
        if (original[i] !== before[0] || !before.every((line, n) => line === original[i + n])) continue;
        if (found !== -1) return save(path);
        found = i;
      }
      if (found < 0) return save(path);
      for (let i = start; i < found; i++) output.push(original[i]);
      for (const line of after) output.push(line);
      start = found + before.length;
    }
    save(path, output.concat(original.slice(start)).join('\n'));
  }

  function patch(body) {
    for (const section of body.split(/^(?=\*\*\* (?:Add|Update|Delete) File: )/m)) {
      const [header, ...lines] = section.split('\n');
      const match = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(header);
      if (!match) continue;
      const [, action, path] = match;
      if (action === 'Delete') {
        sources.delete(path);
        partial.delete(path);
      } else if (action === 'Add') {
        const contents = lines.filter((line) => line.startsWith('+')).map((line) => line.slice(1));
        save(path, contents.length ? contents.join('\n') + '\n' : undefined);
      } else {
        apply(path, lines);
        const move = /^\*\*\* Move to: (.+)$/.exec(lines[0]);
        if (move && sources.has(path)) {
          save(move[1], sources.get(path));
          if (partial.has(path)) partial.add(move[1]);
          sources.delete(path);
          partial.delete(path);
        }
      }
    }
  }

  function diff(body) {
    for (const section of body.split(/^diff --git /m)) {
      const path = /^\+\+\+ (?:b\/)?(.+?)(?:\t.*)?$/m.exec(section)?.[1];
      if (!path || path === '/dev/null') continue;
      const start = section.search(/^@@ /m);
      if (start < 0) continue;
      const lines = section.slice(start).split('\n');
      if (!/^--- \/dev\/null\s*$/m.test(section)) {
        apply(path, lines);
        continue;
      }
      const size = /^@@ -0,0 \+1(?:,(\d+))? @@/.exec(lines[0]);
      const contents = lines.slice(1).filter((line) => line.startsWith('+')).map((line) => line.slice(1));
      if (!size || contents.length !== Number(size[1] || 1)) save(path);
      else save(path, contents.join('\n') + (lines.includes('\\ No newline at end of file') ? '' : '\n'));
    }
  }

  const seen = new Set();
  for (const file of files) {
    // In Cloud thread items, additions contain the whole body. Updates
    // contain hunks and cannot supply a missing base file.
    if (file.change) {
      const { type, path, diff, move } = file.change;
      if (type === 'add') save(path, diff);
      if (type === 'update') {
        const start = diff.search(/^@@ /m);
        if (start < 0) save(path);
        else apply(path, diff.slice(start).split('\n'));
        if (move) save(move, partial.has(path) ? undefined : sources.get(path));
      }
      if (type === 'delete' || move) {
        sources.delete(path);
        partial.delete(path);
      }
      continue;
    }
    if (file.kind !== 'diff' || seen.has(file.content)) continue;
    seen.add(file.content);
    const body = file.content.replace(/\r\n/g, '\n');
    if (body.startsWith('*** Begin Patch')) patch(body);
    else diff(body);
  }
  for (const path of new Set([...sources.keys(), ...partial])) {
    const parts = path.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.' && part !== '..');
    const name = parts.pop();
    if (!name) continue;
    // Hide machine-specific absolute directory names.
    const directories = /^(?:[a-z]:)?[\\/]/i.test(path) ? [] : parts;
    files.push({ kind: 'source', name, directories, content: sources.get(path),
      fidelity: partial.has(path) ? 'incomplete' : 'reconstructed' });
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = openAICodeFiles;
