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
      let id, title, created, environment;
      for (const line of preview.split('\n')) {
        let row;
        try { row = JSON.parse(line); } catch (error) { continue; }
        const item = row?.payload;
        if (!item) continue;
        if (row.type === 'session_meta') {
          if (typeof item.id === 'string') id = item.id;
          created = item.timestamp || row.timestamp;
          title = item.title;
          // Group sessions by their recorded project directory. The full
          // path is an in-memory grouping key only and is never opened.
          if (typeof item.cwd === 'string' && /^(?:[a-z]:)?[\\/]/i.test(item.cwd)) {
            const name = item.cwd.split(/[\\/]/).filter(Boolean).pop();
            if (name) environment = { id: item.cwd, title: name };
          }
        }
        if (row.type === 'event_msg' && item.type === 'user_message') title = title || item.message;
        if (typeof title === 'string' && title.trim()) break;
      }
      const name = file.name.replace(/\.jsonl$/i, '');
      rows.push({
        source: 'local', id: id || name, environment,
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

// An explicit project folder selection is separate from selecting session
// logs. Only retain handles here. No path from a log is ever opened.
function indexCodexProject(files) {
  const title = files[0]?.webkitRelativePath?.split('/')[0];
  if (!title) throw new Error(t('Choose a project folder.'));
  const entries = files.map((input) => {
    const [root, ...parts] = input.webkitRelativePath.split('/');
    if (root !== title || !parts.length || parts.some((part) => !part || part === '..' || part === '.')) {
      throw new Error(t('Invalid project path.'));
    }
    return { kind: 'project', input, name: parts.pop(), directories: parts };
  });
  return { rows: [{ source: 'folder', id: crypto.randomUUID(), title, files: entries, archived: null }], warnings: [] };
}

// ChatGPT exports put the file ID before the original filename, sometimes
// under a user or image folder. Never match on a display name alone, which
// could pick up user.json or an unrelated file. Read only on download.
function indexChatGPTAssets(entries) {
  const byId = new Map();
  for (const entry of entries) {
    if (entry.dir) continue;
    const name = entry.name.split('/').pop();
    const match = /^(file[-_][a-z0-9]+)(?:[-_.]|$)/i.exec(name);
    if (!match) continue;
    const id = match[1];
    byId.set(id, byId.has(id) ? null : { entry, name });
  }
  return async ({ id }) => {
    if (!byId.has(id)) throw new Error(t('File not found in the selected export.'));
    const match = byId.get(id);
    if (!match) throw new Error(t('Multiple files in the export have this ID.'));
    const { entry, name } = match;
    if ((entry._data?.uncompressedSize ?? entry.size) > 256 * 1024 * 1024) {
      throw new Error(t('File exceeds the 256 MiB import limit.'));
    }
    const content = entry.async ? await entry.async('uint8array') : new Uint8Array(await entry.arrayBuffer());
    return { name, content };
  };
}

async function readChatGPTFiles(files, signal, report) {
  const rows = [];
  const warnings = [];
  let invalid = 0;
  const add = (raw, readAsset) => {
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
        read: () => chat, readAsset
      });
    }
    if (report) report(rows.length);
  };

  const folder = files.some((file) => file.webkitRelativePath);
  const localAssets = indexChatGPTAssets(files);
  const conversations = /(^|\/)conversations(?:[-_]\d+)?\.json$/i;
  for (const file of files) {
    if (signal.aborted) break;
    if (folder && !conversations.test(file.name)) continue;
    try {
      if (/\.zip$/i.test(file.name)) {
        // Only expand the conversation JSON while loading the list.
        const limit = 256 * 1024 * 1024;
        const tooLarge = t('Large archive. Unzip it first and choose the conversation JSON files.');
        if (file.size > limit) throw new Error(tooLarge);
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const entries = zip.file(conversations);
        if (!entries.length) throw new Error(t('No conversations JSON found in the ZIP.'));
        const readAsset = indexChatGPTAssets(Object.values(zip.files));
        let size = 0;
        for (const entry of entries) {
          if (signal.aborted) break;
          size += entry._data.uncompressedSize; // vendored JSZip 3.10.1
          if (size > limit) throw new Error(tooLarge);
          try {
            add(await entry.async('string'), readAsset);
          } catch (error) {
            warnings.push(t('Could not load {0}. {1}', entry.name, error.message));
          }
        }
      } else {
        add(await file.text(), localAssets);
      }
    } catch (error) {
      warnings.push(t('Could not load {0}. {1}', file.name, error.message));
    }
  }
  if (invalid) warnings.push(t('Skipped {0} unrecognized conversations.', invalid));
  if (!rows.length && !warnings.length) warnings.push(t('No conversations JSON found in the selected files.'));
  return { rows, warnings };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { indexCodexFiles, indexCodexProject, readChatGPTFiles };
