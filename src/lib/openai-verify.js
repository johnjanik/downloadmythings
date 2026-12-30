// Read-only. Never extract paths or execute anything inside a ZIP. The only
// inputs are selected files and (optionally) a separately fetched inventory.
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(globalThis, require('./i18n.js'), require('./files.js'));
  globalThis.JSZip = require('../vendor/jszip.min.js');
}

var openAIVerify = (function () {
  const groups = ['PDF', 'Markdown', 'LaTeX', 'Python', 'C', 'Swift', 'ZIP', 'Other'];
  const extension = (path) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() || '';
  const typeOf = (path) => {
    const ext = extension(path);
    return ({ __proto__: null, pdf: 'PDF', md: 'Markdown', markdown: 'Markdown', mdown: 'Markdown',
      tex: 'LaTeX', latex: 'LaTeX', py: 'Python', pyw: 'Python', pyi: 'Python',
      c: 'C', swift: 'Swift', zip: 'ZIP' })[ext] || 'Other';
  };
  const isOriginal = (file) => file.fidelity === 'original' &&
    ['file', 'sandbox', 'library', 'export', 'folder'].includes(file.source);
  const key = (row) => row.source + ':' + row.id;
  const fileLimit = 512 * 1024 * 1024;

  // These two fields can come from a user-selected JSON file. Only
  // include release numbers and build IDs in the shareable report.
  function buildInfo({ appVersion, exporterBuild }) {
    return {
      appVersion: typeof appVersion === 'string' && /^\d{1,5}(?:\.\d{1,5}){2,3}$/.test(appVersion) ? appVersion : null,
      exporterBuild: typeof exporterBuild === 'string' && /^[a-f0-9]{12}$/.test(exporterBuild) ? exporterBuild : null
    };
  }

  function buildLabel(manifest) {
    const { appVersion, exporterBuild } = buildInfo(manifest);
    return [appVersion && 'v' + appVersion, exporterBuild].filter(Boolean).join(' · ');
  }

  function inventory(manifest, { workspace = false } = {}) {
    if (!Array.isArray(manifest?.saved) || !Array.isArray(manifest?.failures) ||
        (!workspace && (!Array.isArray(manifest.parts) || !manifest.parts.length ||
          !manifest.parts.every((name) => typeof name === 'string'))) || !manifest.files) {
      throw new Error(t('Select a DownloadMyThings backup with its root manifest.json.'));
    }
    const originals = new Map();
    const files = new Map();
    const missing = [], edits = [];
    const rows = new Set();
    const paths = new Set();
    const errors = new Map();
    const addressCategories = new Map();
    const types = Object.fromEntries(groups.map((type) => [type, {
      listed: 0, bytes: 0, distinctHashes: 0, missingReferences: 0, patchOnly: 0, snippets: 0
    }]));
    const conflicts = new Set();
    let patchOnly = 0, invalidLinks = 0, legacyEdits = 0;
    for (const row of [...manifest.saved, ...manifest.failures]) {
      const patches = new Set((row.files || []).filter((file) => file.kind === 'diff' &&
        file.source === 'inline' && file.fidelity === 'original' && file.path).map((file) => file.path));
      for (const file of row.files || []) {
        const type = types[typeOf(file.path || file.name)];
        if (file.fidelity === 'patch-only' || file.patchPaths !== undefined) {
          const valid = ['codex', 'local'].includes(row.source) && file.kind === 'source' &&
            file.source === 'inline' && Array.isArray(file.patchPaths) && file.patchPaths.length &&
            file.patchPaths.every((path) => patches.has(path));
          if (valid && file.fidelity === 'patch-only' && !file.path && !file.sha256 && file.bytes === 0) {
            type.patchOnly++;
            patchOnly++;
            edits.push(file);
            continue;
          }
          if (!valid || file.fidelity === 'patch-only') invalidLinks++;
        }
        if (!file.path || file.fidelity === 'missing') {
          missing.push(file);
          type.missingReferences++;
          // Older manifests have no per-file patch links. Keep their original totals.
          if (file.kind === 'source' && file.stage === 'file' && !file.status && patches.size &&
              file.message === 'Only an edit was available. See the saved patch.') {
            legacyEdits++;
            continue;
          }
          const stage = ['content', 'lookup', 'validation', 'not-requested'].includes(file.stage) ? file.stage : 'other';
          const reason = Number.isInteger(file.status) && file.status >= 100 && file.status <= 599 ? stage + ' HTTP ' + file.status
            : file.addressCategory || file.message === 'Unsupported file download address.' ? 'Unsupported file download address' : stage;
          errors.set(reason, (errors.get(reason) || 0) + 1);
          if (['invalid', 'chatgpt-path', 'chatgpt-estuary', 'chatgpt-files', 'chatgpt-api',
            'chatgpt-library', 'library-id-mismatch', 'regional-storage', 'other-file-host', 'other-host'].includes(file.addressCategory)) {
            addressCategories.set(file.addressCategory, (addressCategories.get(file.addressCategory) || 0) + 1);
          }
          continue;
        }
        if (typeof file.path !== 'string' || !Number.isSafeInteger(file.bytes) || file.bytes < 0 ||
            typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256) || !file.fidelity ||
            (file.fidelity === 'original' && file.source !== 'inline' && !isOriginal(file))) {
          throw new Error(t('Missing or invalid file metadata. Use a backup with file sources, byte counts and SHA-256 hashes.'));
        }
        const prior = files.get(file.path);
        if (prior) {
          if (file.bytes !== prior.bytes || file.sha256 !== prior.sha256 ||
              file.fidelity !== prior.fidelity || file.source !== prior.source) conflicts.add(file.path);
          continue;
        }
        files.set(file.path, file);
        paths.add(file.path);
        if (file.fidelity === 'snippet' || file.kind === 'code') type.snippets++;
        if (!isOriginal(file)) continue;
        originals.set(file.path, file);
        type.listed++;
        type.bytes += file.bytes;
      }
    }
    for (const row of manifest.saved) {
      rows.add(key(row));
      if (row.path) paths.add(row.path);
      if (row.fileIndex) paths.add(row.fileIndex);
    }
    if (manifest.memory) paths.add(manifest.memory);
    const originalFiles = [...originals.values()];
    const distinct = (list) => new Set(list.map((f) => f.sha256).filter(Boolean)).size;
    for (const type of groups) types[type].distinctHashes = distinct(originalFiles.filter((f) => typeOf(f.path) === type));
    const count = (source) => manifest.saved.filter((row) => row.source === source).length;
    const summary = {
      ...buildInfo(manifest),
      parts: workspace ? 0 : manifest.parts.length,
      requested: Number.isSafeInteger(manifest.requested) ? manifest.requested : null, saved: manifest.saved.length,
      failed: manifest.failures.length, missingReferences: missing.length, patchOnly, legacyEdits, errors: Object.fromEntries(errors),
      addressCategories: Object.fromEntries(addressCategories),
      warnings: (Array.isArray(manifest.warnings) ? manifest.warnings.length : 0) + manifest.saved.filter((row) => row.warnings?.length).length,
      originals: originals.size, distinctHashes: distinct(originalFiles),
      originalBytes: originalFiles.reduce((total, file) => total + file.bytes, 0), types,
      chats: count('chatgpt'), chatgptProjects: count('project'), codexEnvironments: count('environment'),
      codexTasks: count('codex'), localSessions: count('local'), localProjects: count('folder'),
      incomplete: [...files.values()].filter((f) => ['extracted-text', 'incomplete'].includes(f.fidelity)).length,
      conflictingEntries: conflicts.size + invalidLinks
    };
    if (summary.missingReferences !== manifest.files.missing || patchOnly !== (manifest.files.patchOnly ?? 0) ||
        (manifest.counts && (summary.originals !== manifest.counts.originals || summary.originalBytes !== manifest.counts.originalBytes))) {
      summary.conflictingEntries++;
    }
    return { manifest, summary, originals, files, paths, missing, edits, rows, conflicts };
  }

  // Limit each inflated entry, including when a corrupt archive understates
  // its size. Read just one member and one part at a time.
  async function read(entry, limit, signal) {
    // Vendored JSZip 3.10.1 represents a zero-length file as a promise
    // instead of a CompressedObject. Still require exactly zero output.
    const size = entry._data.uncompressedSize ?? 0;
    if (!Number.isSafeInteger(size) || size < 0 || size > limit) throw new Error(t('File is too large to verify.'));
    const bytes = new Uint8Array(size);
    let offset = 0;
    return new Promise((resolve, reject) => {
      const stream = entry.internalStream('uint8array');
      stream.on('data', (chunk) => {
        if (signal?.aborted || offset + chunk.length > size) {
          stream.pause();
          reject(new Error(t('Could not read file data.')));
          return;
        }
        bytes.set(chunk, offset);
        offset += chunk.length;
      });
      stream.on('error', reject);
      stream.on('end', () => offset === size ? resolve(bytes) : reject(new Error(t('Could not read file data.'))));
      stream.resume();
    });
  }

  async function check(parts, { signal, report = () => {} } = {}) {
    const seen = new Map();
    const duplicates = new Set();
    let manifest;
    const decoder = new TextDecoder();
    for (const [index, part] of parts.entries()) {
      if (signal?.aborted) return null;
      report(t('Reading ZIP {0} of {1}…', index + 1, parts.length));
      const zip = await JSZip.loadAsync(await part.arrayBuffer());
      const entries = Object.values(zip.files).filter((entry) => !entry.dir);
      for (const [n, entry] of entries.entries()) {
        if (signal?.aborted) return null;
        if (entry.unsafeOriginalName && entry.unsafeOriginalName !== entry.name) throw new Error(t('Invalid backup path.'));
        if (entry.name === 'manifest.json') {
          if (manifest) throw new Error(t('Select the parts of only one backup.'));
          manifest = JSON.parse(decoder.decode(await read(entry, 32 * 1024 * 1024, signal)));
          continue;
        }
        if (seen.has(entry.name)) duplicates.add(entry.name);
        if (n % 10 === 0) report(t('Checking ZIP {0} of {1}…', index + 1, parts.length),
          100 * (index + n / entries.length) / parts.length);
        try {
          const bytes = await read(entry, fileLimit, signal);
          const pdf = typeOf(entry.name) === 'PDF';
          const badPDF = pdf && (!decoder.decode(bytes.subarray(0, 1024)).includes('%PDF-') ||
            !decoder.decode(bytes.subarray(-8192)).includes('%%EOF'));
          // Some project deliverables are ZIPs themselves. Inspect just
          // their directory, one level deep. Do not inflate nested files.
          let nested;
          if (typeOf(entry.name) === 'ZIP') {
            try {
              const inner = await JSZip.loadAsync(bytes);
              nested = Object.fromEntries(groups.map((type) => [type, 0]));
              inner.forEach((name, item) => {
                if (!item.dir && !name.startsWith('__MACOSX/')) nested[typeOf(name)]++;
              });
            } catch (error) { /* unreadable inner directory */ }
          }
          seen.set(entry.name, { bytes: bytes.length, sha256: await sha256Hex(bytes), badPDF, nested });
        } catch (error) {
          if (signal?.aborted) return null;
          seen.set(entry.name, null);
        }
      }
    }
    if (signal?.aborted) return null;
    if (!manifest) throw new Error(t('No root manifest.json found. Include the final ZIP part.'));
    const result = inventory(manifest);
    const { summary, files, paths, originals } = result;
    const verified = new Map();
    const issues = [];
    const selected = parts.map((file) => file.name);
    const absent = manifest.parts.filter((name) => !selected.includes(name));
    for (const name of absent) issues.push({ name, reason: t('ZIP part missing or renamed') });
    let unreadableNested = 0;
    for (const type of groups) Object.assign(summary.types[type], { verified: 0, nestedNames: 0 });
    for (const path of paths) {
      const actual = seen.get(path);
      const expected = files.get(path);
      let reason;
      if (result.conflicts.has(path)) reason = t('Conflicting manifest entries');
      else if (duplicates.has(path)) reason = t('Duplicate ZIP entry');
      else if (!seen.has(path)) reason = t('Absent from ZIP');
      else if (!actual) reason = t('Unreadable or too large');
      else if (expected && (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256)) {
        reason = t('Size or SHA-256 mismatch');
      } else if (actual.badPDF) reason = t('Check PDF header and end marker');
      if (reason) issues.push({ name: path, reason });
      else if (originals.has(path)) {
        verified.set(path, originals.get(path));
        summary.types[typeOf(path)].verified++;
        if (actual.nested) {
          for (const type of groups) summary.types[type].nestedNames += actual.nested[type];
        } else if (typeOf(path) === 'ZIP') unreadableNested++;
      }
    }
    // A sandbox link can expire while a similarly named Library file
    // survives. Show verified candidates for inspection, never substitute.
    const library = new Map();
    for (const file of verified.values()) {
      if (file.kind !== 'library' || typeof file.name !== 'string' || !file.name) continue;
      if (!library.has(file.name)) library.set(file.name, []);
      library.get(file.name).push(file.path);
    }
    const candidates = new Map();
    for (const file of result.missing) {
      if (file.kind === 'sandbox' && library.has(file.name)) candidates.set(file, library.get(file.name));
    }
    summary.zip = { selectedParts: parts.length, missingOrRenamedParts: absent.length, sameNameReferences: candidates.size,
      verifiedOriginals: verified.size, verifiedBytes: [...verified.values()].reduce((sum, file) => sum + file.bytes, 0),
      issues: issues.length, unreadableNested, extraParts: Math.max(0, parts.length - manifest.parts.length) };
    return { ...result, verified, issues, candidates };
  }

  // Count independent stored copies once each, even when the same file
  // appears under several chat, project or Library entries.
  function copiesIn(archive) {
    const digest = (file) => extension(file.path) + ':' + file.bytes + ':' + file.sha256;
    const available = new Map();
    for (const file of archive.verified.values()) {
      available.set(digest(file), (available.get(digest(file)) || 0) + 1);
    }
    return (file) => {
      const id = digest(file);
      const copies = available.get(id) || 0;
      if (copies) available.set(id, copies - 1);
      return copies > 0;
    };
  }

  // Check user-picked files independently of the web inventory. Finding
  // identical content in a chat does not establish a project directory.
  async function compareFolder(archive, inputs, { signal, report = () => {} } = {}) {
    const matches = copiesIn(archive);
    const root = inputs[0]?.webkitRelativePath?.split('/')[0];
    if (!root) throw new Error(t('Choose a project folder.'));
    const projects = archive.manifest.saved.filter((row) => row.source === 'folder' && row.title === root);
    const project = projects.length === 1 ? projects[0] : null;
    const prefix = project?.path?.replace(/environment\.json$/, 'files/');
    const paths = new Set(project?.files?.map((file) => file.path));
    const issues = [];
    const types = Object.fromEntries(groups.map((type) => [type, { selected: 0, matched: 0, projectPaths: 0 }]));
    let matched = 0, projectPaths = 0, unreadable = 0;
    for (const [index, input] of inputs.entries()) {
      if (signal?.aborted) return null;
      const path = input.webkitRelativePath;
      const type = types[typeOf(path)];
      type.selected++;
      report(t('Checking local file {0} of {1}…', index + 1, inputs.length), 100 * index / inputs.length);
      let sha256;
      try {
        if (input.size <= fileLimit) sha256 = await sha256Hex(input);
      } catch (error) { /* show unreadable inputs separately */ }
      if (signal?.aborted) return null;
      const target = prefix && prefix + path.slice(root.length + 1).normalize('NFC');
      const original = paths.has(target) && archive.verified.get(target);
      if (!sha256) {
        unreadable++;
        issues.push({ name: path, reason: t('Unreadable or too large') });
      } else if (!matches({ path, bytes: input.size, sha256 })) {
        issues.push({ name: path, reason: t('No matching original in ZIP') });
      } else {
        matched++;
        type.matched++;
        if (original?.source === 'folder' && original.bytes === input.size && original.sha256 === sha256 &&
            path.startsWith(root + '/')) {
          projectPaths++;
          type.projectPaths++;
        } else if (project) issues.push({ name: path, reason: t('Content found elsewhere, project path differs') });
      }
    }
    return { issues, summary: { selected: inputs.length, matched, matchingProjectNames: projects.length,
      projectPaths, unreadable, types } };
  }

  function compare(archive, current) {
    const live = inventory(current, { workspace: true });
    const types = Object.fromEntries(groups.map((type) => [type, { available: 0, matched: 0, unavailable: 0 }]));
    const matches = copiesIn(archive);
    const issues = [];
    let matched = 0;
    for (const file of live.originals.values()) {
      const type = types[typeOf(file.path)];
      type.available++;
      if (matches(file)) {
        type.matched++;
        matched++;
      } else issues.push({ name: file.name, reason: t('No matching original in ZIP') });
    }
    for (const file of live.missing) types[typeOf(file.name)].unavailable++;
    // A failed detail request still tells us that a task exists in the list.
    const listed = [...current.saved, ...current.failures, ...(current.skipped || [])];
    const absent = listed.filter((row) => !archive.rows.has(key(row)));
    for (const row of absent) issues.push({ name: row.title, reason: t('Workspace item absent from backup') });
    const count = (source) => absent.filter((row) => row.source === source).length;
    return { issues, missing: live.missing, summary: {
      availableOriginals: live.originals.size, matchedOriginals: matched, types,
      missingReferences: live.summary.missingReferences, patchOnly: live.summary.patchOnly, errors: live.summary.errors,
      addressCategories: live.summary.addressCategories,
      tasks: listed.filter((row) => row.source === 'codex').length,
      environments: listed.filter((row) => row.source === 'environment').length,
      absentTasks: count('codex'), absentEnvironments: count('environment'),
      absentRows: absent.length, failedRows: current.failures.length, warnings: live.summary.warnings
    } };
  }

  return { inventory, check, compare, compareFolder, buildLabel };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = openAIVerify;
