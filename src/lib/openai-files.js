// User-picked files only. No network or persistent storage. Keep File
// handles for rollouts and read the full JSONL one session at a time.
if (typeof module !== 'undefined' && module.exports) Object.assign(globalThis, require('./i18n.js'));

async function indexCodexFiles(files, signal, report) {
  const rows = [];
  const warnings = [];
  for (const file of files) {
    if (signal.aborted) break;
    const path = file.webkitRelativePath || '';
    if (path ? !/^rollout-.*\.jsonl$/i.test(file.name) : !/\.jsonl$/i.test(file.name)) continue;
    try {
      // Session metadata normally comes first. A long context can push
      // the first question past this preview. Fall back to the filename.
      const preview = await file.slice(0, 128 * 1024).text();
      let id, title, created;
      for (const line of preview.split('\n')) {
        let row;
        try { row = JSON.parse(line); } catch (error) { continue; }
        const item = row?.payload;
        if (!item) continue;
        if (row.type === 'session_meta') {
          if (typeof item.id === 'string') id = item.id;
          created = item.timestamp || row.timestamp;
          title = item.title;
        }
        if (row.type === 'event_msg' && item.type === 'user_message') title = title || item.message;
        if (typeof title === 'string' && title.trim()) break;
      }
      const name = file.name.replace(/\.jsonl$/i, '');
      rows.push({
        source: 'local', id: id || name,
        title: typeof title === 'string' && title.trim() ? title.trim().replace(/\s+/g, ' ').slice(0, 100) : name,
        archived: path ? path.split('/').includes('archived_sessions') : null,
        created_at: created, updated_at: file.lastModified,
        read: () => file.text()
      });
      if (report) report(rows.length);
    } catch (error) {
      warnings.push(t('Could not read {0}.', file.name));
    }
  }
  if (!rows.length && !warnings.length) warnings.push(t('Choose rollout-*.jsonl files or a Codex sessions folder.'));
  return { rows, warnings };
}

async function readChatGPTFiles(files, signal, report) {
  const rows = [];
  const warnings = [];
  let invalid = 0;
  const add = (raw) => {
    let parsed;
    try { parsed = JSON.parse(raw); } catch (error) { throw new Error(t('Invalid JSON.')); }
    const chats = Array.isArray(parsed) ? parsed : parsed?.conversations || [parsed];
    if (!Array.isArray(chats)) throw new Error(t('Expected an array of ChatGPT conversations.'));
    for (const chat of chats) {
      const id = chat?.conversation_id || chat?.id;
      if (typeof id !== 'string' || !id || !chat.mapping || typeof chat.mapping !== 'object') {
        invalid++;
        continue;
      }
      rows.push({
        source: 'chatgpt', id, title: typeof chat.title === 'string' && chat.title || id,
        archived: chat.is_archived ?? false, created_at: chat.create_time, updated_at: chat.update_time,
        read: () => chat
      });
    }
    if (report) report(rows.length);
  };

  for (const file of files) {
    if (signal.aborted) break;
    try {
      if (/\.zip$/i.test(file.name)) {
        // Only expand conversation JSON, never attachments or other account
        // records. Very large archives can be extracted outside the browser.
        const limit = 256 * 1024 * 1024;
        const tooLarge = t('Large archive. Unzip it first and choose the conversation JSON files.');
        if (file.size > limit) throw new Error(tooLarge);
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const entries = zip.file(/(^|\/)conversations(?:[-_]\d+)?\.json$/i);
        if (!entries.length) throw new Error(t('No conversations JSON found in the ZIP.'));
        let size = 0;
        for (const entry of entries) {
          if (signal.aborted) break;
          size += entry._data.uncompressedSize; // vendored JSZip 3.10.1
          if (size > limit) throw new Error(tooLarge);
          try {
            add(await entry.async('string'));
          } catch (error) {
            warnings.push(t('Could not load {0}. {1}', entry.name, error.message));
          }
        }
      } else {
        add(await file.text());
      }
    } catch (error) {
      warnings.push(t('Could not load {0}. {1}', file.name, error.message));
    }
  }
  if (invalid) warnings.push(t('Skipped {0} unrecognized conversations.', invalid));
  return { rows, warnings };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { indexCodexFiles, readChatGPTFiles };
