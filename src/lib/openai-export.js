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
  if (row.source !== 'file') {
    try {
      data = row.read ? await row.read() : row.cached || await client.detail(row);
    } catch (error) {
      if (row.source !== 'project' || !row.fallback || error.name === 'AbortError') throw error;
      data = row.fallback;
      warnings.push(t('Project details may be incomplete. {0}', error.message));
    }
  }
  const files = options.includeFiles ? openAIAssets.collect(row, data) : [];
  if (['project', 'file'].includes(row.source)) {
    const record = { source: row.source, id: row.id, title: row.title, archived: null, messages: [], warnings };
    if (row.source === 'project' && !Array.isArray(data?.files || data?.gizmo?.files)) {
      warnings.push(t('No project file list was returned.'));
    }
    return { base: openAIFileBase(row.title), record, files };
  }
  const onLocalItem = options.includeFiles ? (item) => openAIAssets.embeddedImages(item, files) : null;
  const record = openAITranscripts.normalize(row, data, options, { files, onLocalItem });
  if (options.includeFiles && row.source !== 'chatgpt') openAIAssets.codexFiles(record, files);
  const rendered = openAITranscripts.render(record, options.format);
  return { ...rendered, base: openAIFileBase(record.title), record, files };
}

// Allocate both directories and filenames from the same case-insensitive
// namespace. Two projects or Library folders can have identical titles.
function openAIPaths() {
  const folders = new Map();
  const used = new Map();
  function name(parent, base, ext) {
    if (!used.has(parent)) used.set(parent, new Set());
    return uniqueFilename(openAIFileBase(base), ext, used.get(parent));
  }
  function directory(parent, item) {
    const key = parent + item.id;
    if (!folders.has(key)) folders.set(key, parent + name(parent, item.title, '') + '/');
    return folders.get(key);
  }
  const project = (item) => directory('Projects/', item);
  function file(parent, title, mime) {
    const { base, ext } = splitExtension(String(title));
    const type = String(mime || '').split(';')[0].toLowerCase();
    const suffix = DMT_MEDIA_TYPE_EXTENSIONS[type] || {
      'image/avif': 'avif', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a',
      'video/mp4': 'mp4', 'text/csv': 'csv', 'text/plain': 'txt', 'application/zip': 'zip'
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
      return { folder, path: folder + 'project.json' };
    }
    const { record, base, ext, files } = item;
    const prefix = row.project ? project(row.project) : mixed && row.source === 'codex' ? 'Codex/' : '';
    const parent = prefix + (record.archived == null ? 'Unclassified/' : record.archived ? 'Archived/' : 'Active/');
    // Preserve unique transcript names even across archive scopes.
    if (!files.length) return { folder: parent, path: parent + name(prefix, base, ext) };
    const folder = parent + name(prefix, base, '') + '/';
    return { folder, path: folder + name(folder, base, ext) };
  }
  return { file, place };
}

// No network fallback on an offline row, including a missing or corrupt file.
async function readOpenAIAsset(row, file, client) {
  if (file.content !== undefined) return file;
  if (file.encoded) {
    const raw = atob(file.encoded);
    const content = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) content[i] = raw.charCodeAt(i);
    return { content };
  }
  if (file.kind === 'canvas') throw new Error(t('Could not reconstruct this Canvas document.'));
  if (row.read) {
    if (row.readAsset) return row.readAsset(file);
    throw new Error(t('File not found in the selected export.'));
  }
  return client.download(file);
}

// Fetch sequentially and flush large parts as we go, even within one chat.
// The final manifest maps every reference to a saved file or an error.
async function exportOpenAIZip(rows, options, client, { signal, report, warnings = [], single }) {
  const mixed = rows.some((row) => row.source !== rows[0].source);
  const source = mixed ? 'all' : rows[0].source;
  const writer = createPartWriter('downloadmythings-' + source + '-' + fileDateStamp(), DMT_PART_LIMIT_BYTES,
    (percent) => report(t('Creating ZIP file...'), percent), () => signal.aborted);
  const manifest = {
    source, exportedAt: new Date().toISOString(), format: options.format,
    requested: rows.length, warnings: [...warnings], saved: [], failures: [],
    files: { saved: 0, missing: 0, incomplete: 0 }
  };
  const paths = openAIPaths();
  const downloaded = new Map();
  let stopped;
  for (const [index, row] of rows.entries()) {
    if (signal.aborted) return null;
    report(t('Loading {0} of {1}...', index + 1, rows.length), 100 * index / rows.length);
    let item;
    try {
      if (stopped && !row.read && !row.cached && row.source !== 'file') throw stopped;
      item = single || await openAIFile(row, options, client);
    } catch (error) {
      if (signal.aborted) return null;
      if ([401, 429].includes(error.status)) stopped = error;
      manifest.failures.push({ source: row.source, id: row.id, title: row.title, message: error.message });
      continue;
    }
    if (signal.aborted) return null;
    const { record, files } = item;
    const { folder, path } = paths.place(row, item, mixed);
    const saved = {
      source: row.source, id: record.id, title: record.title, path, archived: record.archived,
      messages: record.messages.length, warnings: record.warnings, files: []
    };
    if (row.source === 'project') {
      const info = { id: row.id, title: row.title };
      if (options.includeMetadata) Object.assign(info, { created_at: row.created_at, updated_at: row.updated_at });
      await writer.add([{ path, content: JSON.stringify(info, null, 2) }]);
    } else if (path) await writer.add([{ path, content: item.content }]);

    for (const [number, file] of files.entries()) {
      if (signal.aborted) return null;
      report(t('Saving file {0} of {1} for {2}…', number + 1, files.length, row.title), 100 * index / rows.length);
      // The Library, gallery and several chats may all refer to the same
      // stored file. Reuse its path, never cache its bytes or signed URL.
      const id = !row.read && file.id;
      if (id && downloaded.has(id)) {
        saved.files.push({ ...downloaded.get(id), kind: file.kind });
        continue;
      }
      const entry = { kind: file.kind, name: file.name || file.id || 'File', path: null, bytes: 0, fidelity: 'missing' };
      saved.files.push(entry);
      let result;
      try {
        if (stopped && !row.read && file.content === undefined && !file.encoded) throw stopped;
        result = await readOpenAIAsset(row, file, client);
      } catch (error) {
        if (signal.aborted) return null;
        if ([401, 429].includes(error.status)) stopped = error;
        entry.message = error.message;
        manifest.files.missing++;
        continue;
      }
      if (signal.aborted) return null;
      const subdir = row.source === 'file' || file.kind === 'instructions' ? ''
        : ['upload', 'project'].includes(file.kind) ? 'files/' : 'artifacts/';
      entry.name = file.name || result.name || entry.name;
      entry.path = paths.file(folder + subdir, entry.name, result.mime || file.mime);
      entry.bytes = contentByteLength(result.content);
      entry.fidelity = file.fidelity || 'original';
      if (entry.fidelity === 'incomplete') manifest.files.incomplete++;
      await writer.add([{ path: entry.path, content: result.content }]);
      if (id) downloaded.set(id, entry);
      manifest.files.saved++;
    }
    if (row.source === 'file') {
      saved.path = saved.files[0]?.path;
      if (!saved.path) {
        manifest.failures.push({ ...saved, message: saved.files[0]?.message || t('No file was saved.') });
        continue;
      }
    }
    manifest.saved.push(saved);
  }
  if (signal.aborted) return null;
  if (!manifest.saved.length) {
    throw new Error(t('Nothing was saved. {0}', manifest.failures[0]?.message || ''));
  }
  manifest.parts = [...writer.parts, writer.finalName()];
  await writer.finish([{ path: 'manifest.json', content: JSON.stringify(manifest, null, 2) }]);
  return signal.aborted ? null : manifest;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { openAIFileBase, openAIFile, exportOpenAIZip };
