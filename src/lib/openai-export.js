// Share ZIP splitting, filename handling and downloads with Claude exports.
// No org ID, Claude API, tracking database or backup schedule is involved.
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(globalThis, require('./utils.js'), require('./files.js'), require('./exporter.js'));
  globalThis.openAITranscripts = require('./openai-transcripts.js');
}

function openAIFileBase(title) {
  // Leave room for the suffix, including on filesystems with a 255-byte limit.
  const chars = Array.from(sanitizeFilename(title).normalize('NFC'));
  while (contentByteLength(chars.join('')) > 200) chars.pop();
  const name = sanitizeFilename(chars.join('')).replace(/^\.+/, '_');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? '_' + name : name;
}

async function openAIFile(row, options, client) {
  const data = row.read ? await row.read() : await client.detail(row);
  const record = openAITranscripts.normalize(row, data, options);
  const rendered = openAITranscripts.render(record, options.format);
  return { ...rendered, base: openAIFileBase(record.title), record };
}

// Fetch sequentially to avoid bursts. Failures for one item do not prevent
// other items being saved. Stop issuing requests after sign-out or a rate limit.
async function exportOpenAIZip(rows, options, client, { signal, report, warnings = [] }) {
  const base = 'downloadmythings-' + rows[0].source + '-' + fileDateStamp();
  const writer = createPartWriter(base, DMT_PART_LIMIT_BYTES,
    (percent) => report(t('Creating ZIP file...'), percent), () => signal.aborted);
  const manifest = {
    source: rows[0].source, exportedAt: new Date().toISOString(), format: options.format,
    requested: rows.length, warnings: [...warnings], saved: [], failures: []
  };
  const names = new Set();
  let stopped;
  for (const row of rows) {
    if (signal.aborted) return null;
    const done = manifest.saved.length + manifest.failures.length;
    report(t('Loading {0} of {1}...', done + 1, rows.length), 100 * done / rows.length);
    let file;
    try {
      if (stopped) throw stopped;
      file = await openAIFile(row, options, client);
    } catch (error) {
      if (signal.aborted) return null;
      if ([401, 429].includes(error.status)) stopped = error;
      manifest.failures.push({ id: row.id, title: row.title, message: error.message });
      continue;
    }
    if (signal.aborted) return null;
    const { record, base, ext, content } = file;
    const folder = record.archived == null ? 'Unclassified' : record.archived ? 'Archived' : 'Active';
    const path = folder + '/' + uniqueFilename(base, ext, names);
    await writer.add([{ path, content }]);
    manifest.saved.push({
      id: record.id, title: record.title, path, archived: record.archived,
      messages: record.messages.length, warnings: record.warnings
    });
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
