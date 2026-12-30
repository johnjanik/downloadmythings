// Codex records can contain whole files, or just edits. Only build a
// source file from a complete base. Never run code or open a path in a log.
function openAICodeFiles(files) {
  const sources = new Map();
  const noNewlineMarker = '\\ No newline at end of file';
  let index;

  function normalize(body) {
    // With LF headers the CRs on individual diff lines belong to the file.
    return /(^|[^\r])\n/.test(body) ? body : body.replace(/\r\n/g, '\n');
  }

  function save(path, content, move, reset = false) {
    if (!path || /[\0\r\n]/.test(path + (move || ''))) return;
    const prior = reset ? undefined : sources.get(path);
    const patchIndexes = prior?.patchIndexes || [];
    if (patchIndexes.at(-1) !== index) patchIndexes.push(index);
    const lastKnownContent = content === undefined ? prior?.content ?? prior?.lastKnownContent : undefined;
    if (move) sources.delete(path);
    sources.set(move || path, { content, lastKnownContent, patchIndexes });
  }

  // Keep the newline on each line so empty files have zero lines and
  // unified diffs can explicitly add or remove a final newline.
  function validLines(lines) {
    return lines.every((line, i) => line.length && (i === lines.length - 1 || line.endsWith('\n')));
  }

  function apply(content, lines, numbered) {
    if (content === undefined && !numbered) return;
    const endOfFile = !numbered && lines.at(-1) === '*** End of File';
    if (endOfFile) lines.pop();
    if (!lines.length) return;
    const original = content?.match(/[^\n]*\n|[^\n]+$/g) || [];
    const output = [];
    let start = 0;
    for (let i = 0; i < lines.length;) {
      const header = lines[i].startsWith('@@') ? lines[i++] : '';
      const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(header);
      if (!range && (numbered || header.startsWith('@@ -'))) return;
      const before = [];
      const after = [];
      let changed = false;
      while (i < lines.length && !lines[i].startsWith('@@')) {
        const line = lines[i++];
        if (!/^[ +\-]/.test(line)) return;
        if (line[0] !== ' ') changed = true;
        const noNewline = lines[i] === noNewlineMarker;
        if (noNewline) i++;
        const value = line.slice(1) + (noNewline ? '' : '\n');
        if (line[0] !== '+') before.push(value);
        if (line[0] !== '-') after.push(value);
      }
      if (!changed) return;
      const atEnd = endOfFile && i === lines.length;
      const matches = (offset) => (!atEnd || offset + before.length === original.length) &&
        before.every((line, n) => original[offset + n] === line);
      let found = -1;
      if (range) {
        // Zero-length ranges point between lines. Require both sets of
        // coordinates, the hunk lengths and every old line to agree.
        if (before.length !== Number(range[2] ?? 1) || after.length !== Number(range[4] ?? 1)) return;
        if (content === undefined) {
          // Without a base, only a single hunk spanning line one through
          // an explicit end of the output file proves every line is here.
          if (i !== lines.length || range[1] !== '1' || range[3] !== '1' || !before.length || !after.length ||
              lines.at(-1) !== noNewlineMarker || !/^[+ ]/.test(lines.at(-2)) ||
              !validLines(before) || !validLines(after)) return;
          return after.join('');
        }
        found = Number(range[1]) - (before.length ? 1 : 0);
        const target = Number(range[3]) - (after.length ? 1 : 0);
        if (found < start || found > original.length || target !== output.length + found - start || !matches(found)) return;
      } else {
        // apply_patch normally omits line numbers. Do not choose between
        // multiple matches or invent a position for a contextless insert.
        if (!before.length && !atEnd && original.length) return;
        for (let j = start; j <= original.length - before.length; j++) {
          if (!matches(j)) continue;
          if (found !== -1) return;
          found = j;
        }
        if (found < 0) return;
      }
      for (let j = start; j < found; j++) output.push(original[j]);
      for (const line of after) output.push(line);
      start = found + before.length;
    }
    const result = output.concat(original.slice(start));
    if (!validLines(result)) return;
    return result.join('');
  }

  function patch(body) {
    const complete = /\n\*\*\* End Patch\s*$/.test(body);
    body = body.replace(/\n\*\*\* End Patch\s*$/, '');
    for (const section of body.split(/^(?=\*\*\* (?:Add|Update|Delete) File: )/m)) {
      const [header, ...lines] = section.replace(/\n$/, '').split('\n');
      const match = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(header);
      if (!match) continue;
      const [, action, path] = match;
      if (!complete) save(path);
      else if (action === 'Delete') sources.delete(path);
      else if (action === 'Add') {
        const valid = lines.every((line) => line.startsWith('+'));
        save(path, valid ? lines.map((line) => line.slice(1) + '\n').join('') : undefined, null, valid);
      } else {
        const move = /^\*\*\* Move to: (.+)$/.exec(lines[0])?.[1];
        if (move) lines.shift();
        save(path, apply(sources.get(path)?.content, lines, false), move);
      }
    }
  }

  function unified(body, path, move) {
    const start = body.search(/^@@/m);
    const header = start < 0 ? body : body.slice(0, start);
    const target = /^\+\+\+ (?:b\/)?(.+?)(?:\t.*)?$/m.exec(header)?.[1];
    const base = /^--- (?:a\/)?(.+?)(?:\t.*)?$/m.exec(header)?.[1];
    const rename = /^rename from (.+)\nrename to (.+)$/m.exec(header);
    if (!path && rename) [, path, move] = rename;
    if (!path && target === '/dev/null') {
      sources.delete(base);
      return;
    }
    path ||= target;
    if (!path) return;
    // A leading @@ -0,0 alone can also insert at the top of a nonempty file.
    const added = base === '/dev/null' || /^new file mode \d+$/m.test(header);
    const source = sources.get(path);
    const prior = added ? '' : source?.content;
    const lines = start < 0 ? [] : body.slice(start).replace(/\n$/, '').split('\n');
    const moveOnly = move && (!body || (start < 0 && /^similarity index 100%$/m.test(header)));
    // A failed edit against a known file must not become a missing-base
    // recovery on the next edit. Retain that earlier version separately.
    let content;
    if (moveOnly) content = prior;
    else if (added || source?.lastKnownContent === undefined) content = apply(prior, lines, true);
    save(path, content, move, (added || prior === undefined) && content !== undefined);
  }

  let previous;
  for (index = 0; index < files.length; index++) {
    const file = files[index];
    if (file.kind !== 'diff') continue;
    if (file.change) {
      previous = undefined;
      const { type, path, diff, move } = file.change;
      if (type === 'add') save(path, diff, null, true);
      if (type === 'delete') sources.delete(path);
      if (type === 'update') unified(normalize(diff), path, move);
      continue;
    }
    // Repeated reports of a single diff are common. After intervening
    // edits the same patch may legitimately be applied again.
    if (file.content === previous) continue;
    previous = file.content;
    const body = normalize(file.content);
    if (body.startsWith('*** Begin Patch')) patch(body);
    else for (const section of body.split(/^diff --git /m)) unified(section);
  }
  for (const [path, { content, lastKnownContent, patchIndexes }] of sources) {
    const parts = path.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.' && part !== '..');
    const name = parts.pop();
    if (!name) continue;
    // Hide machine-specific absolute directory names.
    const directories = /^(?:[a-z]:)?[\\/]/i.test(path) ? [] : parts;
    const source = { kind: 'source', name, directories, content, fidelity: 'reconstructed' };
    if (content === undefined) {
      source.fidelity = 'incomplete';
      source.patchIndexes = patchIndexes;
      if (lastKnownContent !== undefined) source.lastKnownContent = lastKnownContent;
    }
    files.push(source);
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = openAICodeFiles;
