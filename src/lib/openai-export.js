// Share ZIP splitting, filename handling and downloads with Claude exports.
// No org ID, Claude API, tracking database or backup schedule is involved.
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(globalThis, require('./utils.js'), require('./files.js'), require('./exporter.js'));
  globalThis.openAITranscripts = require('./openai-transcripts.js');
  globalThis.openAIAssets = require('./openai-assets.js');
}

function openAIFileBase(title) {
  // Leave room for the suffix, including on filesystems with a 255-byte limit.
  const chars = Array.from(sanitizeFilename(title).normalize('NFC').replace(/[\ud800-\udbff]$/, ''));
  while (contentByteLength(chars.join('')) > 200) chars.pop();
  const name = sanitizeFilename(chars.join('')).replace(/^\.+/, '_');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? '_' + name : name;
}

async function openAIFile(row, options, client) {
  const warnings = [];
  let data;
  if (!['file', 'environment', 'folder'].includes(row.source)) {
    try {
      data = row.read ? await row.read() : row.cached || await client.detail(row);
    } catch (error) {
      if (row.source !== 'project' || !row.fallback || error.name === 'AbortError') throw error;
      data = row.fallback;
      warnings.push(t('Project details may be incomplete. {0}', error.message));
    }
  }
  const files = options.includeFiles ? openAIAssets.collect(row, data, options) : [];
  if (['project', 'file', 'environment', 'folder'].includes(row.source)) {
    const record = { source: row.source, id: row.id, title: row.title, archived: null, messages: [], warnings };
    if (row.source === 'project' && !Array.isArray(data?.files || data?.gizmo?.files)) {
      warnings.push(t('No project file list was returned.'));
    }
    if (row.source === 'folder') files.push(...row.files);
    return { base: openAIFileBase(row.title), record, files: files.filter((file) =>
      file.kind === 'instructions' ? options.includeInstructions !== false : options.includeKnowledge !== false) };
  }
  const onLocalItem = options.includeFiles ? (item) => {
    openAIAssets.embeddedImages(item, files);
    if (options.includeCode) openAIAssets.codexChanges(item, files);
  } : null;
  const record = openAITranscripts.normalize(row, data, options, { files, onLocalItem });
  if (options.includeFiles && row.source !== 'chatgpt') openAIAssets.codexFiles(record, files, options);
  const rendered = openAITranscripts.render(record, options.format);
  if (options.frontMatter && options.format === 'markdown') {
    const metadata = { title: record.title, source: record.source, id: record.id, created: record.created_at,
      updated: record.updated_at, url: record.url, model: record.model };
    const lines = Object.entries(metadata).filter(([, value]) => value).map(([key, value]) => key + ': ' + JSON.stringify(value));
    rendered.content = ['---', ...lines, '---', '', rendered.content].join('\n');
  }
  const selected = files.filter((file) => {
    if (file.kind === 'upload') return options.includeAttachments !== false;
    if (file.kind === 'code') return options.includeSnippets !== false;
    if (file.kind === 'source' || file.kind === 'diff') return options.includeCode !== false;
    return options.extractArtifacts !== false;
  });
  // Derive source after filtering so patch indexes refer to the saved list.
  if (options.includeFiles && options.includeCode && row.source !== 'chatgpt') openAICodeFiles(selected);
  return { ...rendered, base: openAIFileBase(record.title), record, files: selected };
}

// Allocate both directories and filenames from the same case-insensitive
// namespace. Two projects or Library folders can have identical titles.
function openAIPaths(options) {
  const folders = new Map();
  const used = new Map();
  function name(parent, base, ext) {
    if (!used.has(parent)) used.set(parent, new Set());
    return uniqueFilename(openAIFileBase(base), ext, used.get(parent));
  }
  function directory(parent, item) {
    const key = JSON.stringify([parent, item.id]);
    if (!folders.has(key)) folders.set(key, parent + name(parent, item.title, '') + '/');
    return folders.get(key);
  }
  const project = (item) => directory('Projects/', item);
  const environment = (item) => directory('Codex/', item);
  function file(parent, title, mime) {
    const { base, ext } = splitExtension(String(title));
    const type = String(mime || '').split(';')[0].toLowerCase();
    const suffix = DMT_MEDIA_TYPE_EXTENSIONS[type] || {
      'image/avif': 'avif', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a',
      'video/mp4': 'mp4', 'text/csv': 'csv', 'text/plain': 'txt', 'application/zip': 'zip',
      'text/markdown': 'md', 'application/x-tex': 'tex', 'application/x-latex': 'tex', 'text/x-tex': 'tex',
      'text/x-python': 'py', 'text/x-c': 'c', 'text/x-swift': 'swift', 'application/json': 'json'
    }[type];
    return parent + name(parent, base, ext || suffix || '');
  }
  function place(row, item, mixed) {
    if (row.source === 'file') {
      const folder = row.image ? 'Images/' : (row.folders || []).reduce(directory, 'Library/');
      return { folder };
    }
    if (row.source === 'project') {
      const folder = project(row);
      return { folder, path: folder + 'project.json', root: folder };
    }
    if (row.source === 'environment' || row.source === 'folder') {
      const folder = environment(row);
      return { folder, path: folder + 'environment.json', root: folder };
    }
    const { record, base, ext, files } = item;
    const root = row.project ? project(row.project) : row.environment ? environment(row.environment) : '';
    if (row.project && options.accountLayout) {
      const title = name(root + 'chats/', base, '');
      return { root, folder: root, chat: title, path: root + 'chats/' + title + '.' + ext };
    }
    const prefix = root || (row.source === 'codex' && (mixed || options.accountLayout) ? 'Codex/' :
      options.accountLayout && row.source === 'chatgpt' ? 'Chats/' : '');
    const parent = prefix + (record.archived == null ? 'Unclassified/' : record.archived ? 'Archived/' : 'Active/');
    // Preserve unique transcript names even across archive scopes.
    if (!files.length) return { root, folder: parent, path: parent + name(prefix, base, ext) };
    const folder = parent + name(prefix, base, '') + '/';
    return { root, folder, path: folder + name(folder, base, ext) };
  }
  function asset(location, row, fileInfo, title, mime) {
    const { folder, chat } = location;
    const { kind } = fileInfo;
    const subdir = kind === 'upload' ? (options.accountLayout ? 'attachments/' : 'files/')
      : ['project', 'source'].includes(kind) ? 'files/'
      : kind === 'code' ? 'snippets/' : 'artifacts/';
    let parent = folder;
    if (row.source !== 'file' && kind !== 'instructions') {
      parent += subdir + (chat ? chat + '/' : '');
      if (options.flattenArtifacts && ['chatgpt', 'codex', 'local'].includes(row.source)) {
        parent = kind === 'upload' ? 'Attachments/' : kind === 'code' ? 'Snippets/' : 'Artifacts/';
        title = openAIFileBase(row.title).slice(0, 60) + '_' + title;
      } else {
        for (const part of fileInfo.directories || []) parent = directory(parent, { id: part, title: part });
      }
    }
    return file(parent, title, mime);
  }
  return { asset, place, file };
}

// No network fallback on an offline row, including a missing or corrupt file.
async function readOpenAIAsset(row, file, client) {
  if (row.source === 'folder') return { content: new Uint8Array(await file.input.arrayBuffer()), source: 'folder' };
  if (file.content !== undefined) return file;
  if (file.lastKnownContent !== undefined) return { content: file.lastKnownContent, source: 'inline', fidelity: 'incomplete' };
  if (file.encoded) {
    const raw = atob(file.encoded);
    const content = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) content[i] = raw.charCodeAt(i);
    return { content };
  }
  if (file.kind === 'canvas') throw new Error(t('Could not reconstruct this Canvas document.'));
  if (file.kind === 'source') throw new Error(t('No complete source or saved patch was available.'));
  if (row.read) {
    if (row.readAsset) return row.readAsset(file);
    throw new Error(t('File not found in the selected export.'));
  }
  return client.download(file);
}

// Fetch sequentially and flush large parts as we go, even within one chat.
// The final manifest maps every reference to a saved file or an error.
async function exportOpenAIZip(rows, options, client, { signal, report, warnings = [], single }) {
  const source = rows.some((row) => row.source !== rows[0].source) ? 'all' : rows[0].source;
  const defaultName = 'downloadmythings-' + source + '-' + fileDateStamp();
  const base = options.zipFilename?.trim().replace(/\.zip$/i, '');
  const writer = createPartWriter(base ? openAIFileBase(base) : defaultName, DMT_PART_LIMIT_BYTES,
    (percent) => report(t('Creating ZIP file...'), percent), () => signal.aborted);
  const manifest = await collectOpenAIBackup(rows, options, client, { signal, report, warnings, single }, writer.add);
  if (!manifest || signal.aborted) return null;
  manifest.parts = [...writer.parts, writer.finalName()];
  await writer.finish([{ path: 'manifest.json', content: JSON.stringify(manifest, null, 2) }]);
  return signal.aborted ? null : manifest;
}

// Use the same discovery, resolution and deduplication for live verification.
// A comparison discards bytes after hashing instead of writing a second ZIP.
async function collectOpenAIBackup(rows, options, client, { signal, report, warnings = [], single }, emit) {
  const mixed = rows.some((row) => row.source !== rows[0].source);
  const source = mixed ? 'all' : rows[0].source;
  const manifest = {
    app: 'downloadmythings', appVersion: globalThis.chrome?.runtime?.getManifest?.().version || null,
    exporterBuild: globalThis.document?.documentElement?.dataset?.build || null,
    source, exportedAt: new Date().toISOString(), format: options.format,
    requested: rows.length, warnings: [...warnings], saved: [], failures: [], skipped: [],
    counts: { chats: 0, projects: 0, environments: 0, codex: 0, originals: 0, originalBytes: 0,
      snippets: 0, reconstructed: 0, extractedText: 0, inline: 0 },
    files: { saved: 0, missing: 0, incomplete: 0 }
  };
  const paths = openAIPaths(options);
  const downloaded = new Map();
  const pending = new Map();
  const projects = new Map();
  const records = [];
  const library = new Map();
  // Retrying a chat can need a matching Library ID or byte count from
  // the loaded history, even if that Library row wasn't selected.
  for (const row of options.historyRows || rows) {
    if (row.source === 'file' && row.libraryId) {
      library.set(row.id, row);
      library.set(row.libraryId, row);
    }
  }

  function reuse(entry, original) {
    const kind = entry.kind;
    for (const key of ['message', 'stage', 'status', 'addressCategory']) delete entry[key];
    Object.assign(entry, original, { kind, reused: true });
  }

  let stopped;
  for (const [index, row] of rows.entries()) {
    if (signal.aborted) return null;
    report(t('Loading {0} of {1}...', index + 1, rows.length), 100 * index / rows.length);
    let item;
    try {
      if (stopped && !row.read && !row.cached && !['file', 'environment', 'folder'].includes(row.source)) throw stopped;
      item = single || await openAIFile(row, options, client);
    } catch (error) {
      if (signal.aborted) return null;
      const skipped = !!stopped;
      if (!error.cloudOnly && [401, 429].includes(error.status)) stopped = error;
      manifest.failures.push({ source: row.source, id: row.id, title: row.title, message: error.message,
        stage: skipped ? 'not-requested' : 'detail', cloudStage: error.cloudStage, status: error.status });
      continue;
    }
    if (signal.aborted) return null;
    const { record, files } = item;
    const location = paths.place(row, item, mixed);
    const { folder, path, root } = location;
    const saved = {
      source: row.source, id: record.id, title: record.title, archived: record.archived,
      messages: record.messages.length, warnings: record.warnings, files: []
    };
    records.push(saved);
    if (root) {
      if (!projects.has(root)) projects.set(root, []);
      projects.get(root).push(saved);
    }
    if (['project', 'environment', 'folder'].includes(row.source)) {
      const info = { id: row.id, title: row.title };
      if (options.includeMetadata) Object.assign(info, { created_at: row.created_at, updated_at: row.updated_at });
      await emit([{ path, content: JSON.stringify(info, null, 2) }]);
      saved.path = path;
    } else if (path && options.includeChats !== false) {
      await emit([{ path, content: item.content }]);
      saved.path = path;
    }

    for (const [number, asset] of files.entries()) {
      if (signal.aborted) return null;
      report(t('Saving file {0} of {1} for {2}…', number + 1, files.length, row.title), 100 * index / rows.length);
      // Resolve a chat attachment and its Library entry together. Reuse
      // successful bytes only. A later reference may have better access.
      // Reject a Library association that points to a different native file.
      const linked = !row.read && library.get(asset.libraryId);
      const file = linked && /^file[-_]/.test(asset.id) && linked.id !== asset.id
        ? { ...asset, libraryId: undefined } : asset;
      const listed = !row.read && (library.get(file.id) || library.get(file.libraryId));
      const id = !row.read && (listed?.id || file.id || file.libraryId);
      const entry = { kind: file.kind, name: file.name || listed?.title || file.id || 'File',
        path: null, bytes: 0, sha256: null, fidelity: 'missing' };
      saved.files.push(entry);
      // A patch is a real ZIP member. A source described by edits alone is
      // only an index entry and must never acquire an invented path or hash.
      if (file.kind === 'source' && file.patchIndexes?.length) {
        const patches = file.patchIndexes.map((i) => saved.files[i]);
        if (patches.every((patch) => patch?.kind === 'diff' && patch.path)) {
          entry.patchPaths = patches.map((patch) => patch.path);
          if (file.content === undefined && file.lastKnownContent === undefined) {
            entry.fidelity = 'patch-only';
            entry.source = 'inline';
            manifest.files.patchOnly = (manifest.files.patchOnly || 0) + 1;
            continue;
          }
        }
      }
      if (id && downloaded.has(id)) {
        reuse(entry, downloaded.get(id));
        continue;
      }
      let result;
      try {
        if (stopped && !row.read && file.content === undefined && file.lastKnownContent === undefined && !file.encoded) throw stopped;
        result = await readOpenAIAsset(row, listed ? { ...file, id, libraryId: listed.libraryId,
          sizeBytes: listed.sizeBytes ?? file.sizeBytes,
          conversationId: file.conversationId || listed.conversationId } : file, client);
      } catch (error) {
        if (signal.aborted) return null;
        entry.stage = stopped ? 'not-requested' : error.stage || 'file';
        if (!error.fileOnly && [401, 429].includes(error.status)) stopped = error;
        entry.message = error.message;
        if (error.status) entry.status = error.status;
        if (error.addressCategory) entry.addressCategory = error.addressCategory;
        if (!file.extracted) {
          if (id) {
            if (!pending.has(id)) pending.set(id, []);
            pending.get(id).push(entry);
          }
          continue;
        }
        // Like Claude, label salvaged text explicitly. Never write it with
        // the original binary extension.
        result = { content: file.extracted, source: 'extracted-text', fidelity: 'extracted-text' };
      }
      if (signal.aborted) return null;
      entry.name = file.name || result.name || entry.name;
      entry.fidelity = result.fidelity || file.fidelity || 'original';
      const extracted = entry.fidelity === 'extracted-text';
      const title = extracted ? entry.name + '.txt'
        : file.lastKnownContent !== undefined ? entry.name + '.last-known.txt' : entry.name;
      entry.path = paths.asset(location, row, file, title, result.mime || file.mime);
      entry.bytes = contentByteLength(result.content);
      entry.sha256 = await sha256Hex(result.content);
      entry.source = result.source || (file.content !== undefined ? 'inline' : row.read ? 'export' : 'file');
      if (signal.aborted) return null;
      await emit([{ path: entry.path, content: result.content }]);
      if (id && !extracted) {
        downloaded.set(id, entry);
        for (const previous of pending.get(id) || []) reuse(previous, entry);
        pending.delete(id);
      }
      if (entry.fidelity === 'snippet') {
        manifest.counts.snippets++;
        continue;
      }
      if (entry.fidelity === 'incomplete') manifest.files.incomplete++;
      else if (entry.fidelity === 'reconstructed') manifest.counts.reconstructed++;
      else if (extracted) manifest.counts.extractedText++;
      else if (entry.source === 'inline') manifest.counts.inline++;
      else {
        manifest.counts.originals++;
        manifest.counts.originalBytes += entry.bytes;
      }
      manifest.files.saved++;
    }
    if (['codex', 'local'].includes(row.source) && files.length) {
      saved.fileIndex = paths.file(folder, 'artifacts.json');
    }
  }
  if (signal.aborted) return null;
  for (const saved of records) {
    manifest.files.missing += saved.files.filter((entry) => !entry.path && entry.fidelity !== 'patch-only').length;
    if (saved.source === 'file') {
      const entry = saved.files[0];
      saved.path = entry?.path;
      if (!saved.path) {
        manifest.failures.push({ ...saved, message: entry?.message || t('No file was saved.') });
        continue;
      }
    }
    if (!saved.path && !saved.files.length) {
      manifest.skipped.push({ source: saved.source, id: saved.id, message: t('No files matched the export settings.') });
      continue;
    }
    if (!saved.path && !saved.files.some((entry) => entry.path)) {
      manifest.failures.push({ ...saved, message: saved.files[0].message });
      continue;
    }
    const category = { chatgpt: 'chats', codex: 'codex', local: 'codex',
      project: 'projects', environment: 'environments', folder: 'environments' }[saved.source];
    if (category) manifest.counts[category]++;
    manifest.saved.push(saved);
    if (saved.fileIndex) await emit([{ path: saved.fileIndex, content: JSON.stringify(saved.files, null, 2) }]);
  }
  if (!manifest.saved.length && !manifest.failures.length) {
    throw new Error(t('Nothing was saved. {0}', manifest.failures[0]?.message || manifest.skipped[0]?.message || ''));
  }
  for (const [root, items] of projects) {
    if (signal.aborted) return null;
    await emit([{ path: root + 'manifest.json', content: JSON.stringify({ exportedAt: manifest.exportedAt, items }, null, 2) }]);
  }
  if (options.includeMemory && client?.memory && !signal.aborted) {
    try {
      const memory = await client.memory();
      manifest.memory = 'memory.json';
      await emit([{ path: manifest.memory, content: JSON.stringify(memory, null, 2) }]);
    } catch (error) {
      manifest.warnings.push(t('Could not export saved memories. {0}', error.message));
    }
  }
  return signal.aborted ? null : manifest;
}

async function inspectOpenAIWorkspace(client, signal, report) {
  // All IDs and scope values originate in the current, authenticated lists.
  // Never pass any part of an imported archive back to the API.
  const { rows, warnings } = await client.list('all', (count) => report(t('Found {0} items…', count)));
  if (signal.aborted) return null;
  if (!rows.length) throw new Error(t('No history found.'));
  return collectOpenAIBackup(rows, {
    format: 'markdown', accountLayout: true, includeFiles: true, includeSnippets: false, includeCode: true
  }, client, { signal, report, warnings }, () => {});
}

// Match only already-discovered rows, never paths, names or URLs from
// a user-selected manifest. This also accepts older GPT manifests.
function openAIRetryRows(rows, manifest, failuresOnly = false) {
  if (!Array.isArray(manifest?.saved) || !Array.isArray(manifest?.failures)) {
    throw new Error(t('Choose a DownloadMyThings ChatGPT manifest.json file.'));
  }
  const keys = new Set();
  const remember = (row) => {
    if (typeof row?.source === 'string' && typeof row.id === 'string') keys.add(row.source + ':' + row.id);
  };
  for (const row of manifest.failures) remember(row);
  for (const row of failuresOnly ? [] : manifest.saved) {
    if (row?.warnings?.length || (Array.isArray(row?.files) && row.files.some((entry) =>
      ['missing', 'incomplete', 'extracted-text'].includes(entry?.fidelity)))) remember(row);
  }
  const matches = rows.filter((row) => keys.has(row.source + ':' + row.id));
  return { matches, unmatched: keys.size - matches.length };
}

if (typeof module !== 'undefined' && module.exports) module.exports = {
  openAIFileBase, openAIFile, exportOpenAIZip, openAIRetryRows, inspectOpenAIWorkspace
};
