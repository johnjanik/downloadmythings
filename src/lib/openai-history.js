// Discover web items without fetching transcripts or file bytes. Each list
// can fail independently. A refused session or rate limit stops all web reads.
if (typeof module !== 'undefined' && module.exports) Object.assign(globalThis, require('./i18n.js'));

async function openAIHistory(source, get, signal, report = () => {}, cloudPages, cloudThreads) {
  const rows = new Map();
  const warnings = [];
  const codexTasks = 'wham/tasks/list';
  let codexNotice = '';
  let stopped = false;
  let skipped = 0;
  const valid = (id) => typeof id === 'string' && /^[\w-]+$/.test(id);
  const add = (row) => {
    if (!valid(row.id)) throw new Error(t('Invalid chat or task ID.'));
    const key = row.source + ':' + row.id;
    if (!rows.has(key)) rows.set(key, row);
    return rows.get(key);
  };

  async function attempt(label, read) {
    if (stopped) return;
    try {
      await read();
    } catch (error) {
      if (signal.aborted) throw error;
      warnings.push(label + ' — ' + error.message);
      if ((error.status === 401 && !error.cloudOnly) || error.status === 429) {
        stopped = true;
        warnings.push(t('Remaining lists were not requested.'));
      }
    }
  }

  // Only the ordinary ChatGPT list uses offsets. Project chat cursors
  // start at 0. The image gallery calls its cursor "after".
  async function pages(path, params, visit, mode = 'cursor') {
    const seen = new Set();
    const cursors = new Set();
    const query = new URLSearchParams(params);
    let offset = 0;
    for (;;) {
      if (mode === 'offset') query.set('offset', String(offset));
      let page;
      try {
        page = await get(path + '?' + query);
      } catch (error) {
        // If Codex rejects the page size, let it choose its default for
        // this and all later pages. Keep the same filter and opaque cursor.
        if (signal.aborted || path !== codexTasks || error.status !== 400 || !query.has('limit')) throw error;
        query.delete('limit');
        continue;
      }
      if (!Array.isArray(page?.items)) throw new Error(t('Unrecognized history response.'));
      const before = seen.size;
      for (const item of page.items) {
        const id = visit(item);
        if (id) seen.add(id);
      }
      report(rows.size);
      if (page.items.length && seen.size === before) throw new Error(t('Repeated history page.'));
      if (mode === 'offset') {
        offset += page.items.length;
        if (page.has_more === false && page.total > offset) throw new Error(t('History stopped before the last page.'));
        if (page.has_more === false || (page.total != null && offset >= page.total && !page.has_more)) break;
        if (page.total == null && !page.has_more && page.items.length < (page.limit || 50)) break;
      } else {
        const next = page.next_cursor !== undefined ? page.next_cursor : page.cursor;
        if (next == null || next === '' || page.has_more === false) {
          if (page.has_more) throw new Error(t('Missing page cursor.'));
          break;
        }
        if (!['number', 'string'].includes(typeof next) || cursors.has(String(next))) {
          throw new Error(t('Repeated page cursor.'));
        }
        cursors.add(String(next));
        query.set(mode, String(next));
      }
      if (!page.items.length) throw new Error(t('History stopped before the last page.'));
    }
  }

  function history(kind, item, archived, project) {
    if (kind === 'codex' && item?.task) item = item.task;
    if (!valid(item?.id)) { skipped++; return; }
    const row = add({
      source: kind, id: item.id, title: item.title || item.id,
      archived: item.is_archived ?? item.archived ?? archived,
      created_at: item.create_time ?? item.created_at,
      updated_at: item.update_time ?? item.updated_at
    });
    // The same chat can appear in general history and a project.
    if (kind === 'codex') {
      const env = item.environment || item.task_status_display?.environment;
      const id = item.environment_id || env?.id;
      if (project) row.environment = project;
      else if (valid(id)) row.environment = { id, title: env?.label || item.environment_label || id };
    } else if (project) row.project = project;
    return row.id;
  }

  // The two dashboard lists can both be empty even when a workspace
  // has environments. Ask for all tasks within each environment, keeping
  // one copy of overlapping results. Do not export environment secrets.
  async function codexHistory() {
    const priorWarnings = warnings.length;
    const priorSkipped = skipped;
    await chats('codex');
    if (stopped) return;
    const hasTasks = () => [...rows.values()].some((row) => row.source === 'codex');
    const all = (project) => pages(codexTasks, {
      limit: '19', task_filter: 'all', ...(project && { environment_id: project.id })
    }, (item) => history('codex', item, null, project));
    if (!hasTasks()) await attempt(t('Codex task list may be incomplete.'), () => all());
    const projects = new Map();
    await attempt(t('Codex environments may be missing.'), async () => {
      const result = await get('wham/environments');
      const items = Array.isArray(result) ? result : result?.environments || result?.items;
      if (!Array.isArray(items)) throw new Error(t('Unrecognized history response.'));
      for (const env of items) {
        if (!valid(env?.id)) { skipped++; continue; }
        const project = { id: env.id, title: env.label || env.name || env.id };
        projects.set(project.id, project);
        add({ ...project, source: 'environment', archived: env.archived ?? null,
          created_at: env.created_at, updated_at: env.updated_at });
      }
    });
    for (const project of projects.values()) {
      if (stopped) break;
      await attempt(t('Codex tasks may be missing for {0}.', project.title), () => all(project));
    }
    // The newer Cloud picker lists personal and shared configurations.
    // Never save raw configurations, setup scripts or environment variables.
    // These IDs are separate from legacy task filters.
    const title = (item) => [item.name, item.title, item.label, item.id].find((s) => typeof s === 'string' && s);
    const aliases = new Map();
    for (const scope of ['user', 'workspace']) {
      await attempt(t('Codex environments may be missing.') + ' (' + scope + ')', () =>
        cloudPages('v1/environment-configs', { scope, limit: '100', omitDraft: 'true', view: 'picker' }, (env) => {
          const project = add({ source: 'environment', id: env.id, title: title(env),
            archived: null, created_at: env.createdAt, updated_at: env.updatedAt });
          const ref = { id: env.id, title: project.title };
          projects.set(env.id, ref);
          // A runtime environment can be shared by multiple configurations.
          // Keep threads ungrouped when the identifier is ambiguous.
          for (const alias of env.aliases) {
            if (!aliases.has(alias)) aliases.set(alias, ref);
            else if (aliases.get(alias)?.id !== ref.id) aliases.set(alias, null);
          }
          report(rows.size);
        }));
    }
    if (!cloudThreads) {
      warnings.push(t('Codex Cloud threads were excluded.'));
      return;
    }
    const ids = (env) => [env?.environmentConfigId, env?.environment_config_id, env?.environmentId, env?.environment_id];
    for (const archived of [false, true]) {
      const label = archived ? t('Archived history may be incomplete.') : t('Active history may be incomplete.');
      await attempt('Codex Cloud · ' + label, () =>
        cloudPages('v1/threads', { limit: '5', archived: String(archived) }, (thread) => {
          const attached = Array.isArray(thread.environments) ? thread.environments : [];
          const references = [...ids(thread), ...attached.flatMap(ids), thread.projectId];
          const environment = references.map((id) => projects.get(id)).find(Boolean) ||
            references.map((id) => aliases.get(id)).find(Boolean);
          add({ source: 'codex', id: thread.id, cloudThread: true, title: title(thread),
            archived: thread.archived ?? archived, created_at: thread.createdAt ?? thread.created_at,
            updated_at: thread.updatedAt ?? thread.updated_at, environment });
          report(rows.size);
        }));
    }
    // Only describe cleanly empty lists as empty. Failed reads and unknown
    // records already produce warnings and leave cloud coverage uncertain.
    if (!hasTasks() && warnings.length === priorWarnings && skipped === priorSkipped) {
      codexNotice = t('No Codex cloud tasks were returned for this workspace. If you see a task online, try loading its link. For sessions or projects on this computer, choose Local Codex.');
    }
  }

  async function chats(kind) {
    for (const archived of [false, true]) {
      const label = archived ? t('Archived history may be incomplete.') : t('Active history may be incomplete.');
      const visit = (item) => history(kind, item, archived);
      await attempt(kind + ' · ' + label, () => kind === 'codex'
        // Codex can reject limits of 20 or more with HTTP 400.
        ? pages(codexTasks, { limit: '19', task_filter: archived ? 'archived' : 'current' }, visit)
        : pages('conversations', { limit: '50', order: 'updated', is_archived: String(archived) }, visit, 'offset'));
    }
  }

  async function projects() {
    const found = new Map();
    await attempt(t('Project list may be incomplete.'), () =>
      pages('gizmos/snorlax/sidebar', { conversations_per_gizmo: '0' }, (item) => {
        const detail = item?.gizmo;
        const info = detail?.gizmo || detail;
        if (!valid(info?.id)) { skipped++; return; }
        const project = { id: info.id, title: info.display?.name || info.name || info.id };
        found.set(info.id, project);
        if (source === 'all') add({
          ...project, source: 'project', fallback: detail,
          created_at: info.created_at, updated_at: info.updated_at, archived: null
        });
        if (Array.isArray(item.conversations?.items)) {
          for (const chat of item.conversations.items) history('chatgpt', chat, false, project);
        }
        return info.id;
      }));
    for (const project of found.values()) {
      await attempt(t('Chats may be incomplete for {0}.', project.title), () =>
        pages('gizmos/' + project.id + '/conversations', { cursor: '0', limit: '50', owned_only: 'false' },
          (item) => history('chatgpt', item, false, project)));
      if (stopped) break;
    }
  }

  async function library() {
    // Walk only native Library folders. Do not follow external provider mounts.
    const folders = new Map([['', []]]);
    for (const [parent, names] of folders) {
      const params = { limit: '25', include_files: 'true', include_provider_roots: 'false' };
      if (parent) params.parent_directory_id = parent;
      await attempt(t('Library files may be missing.'), () => pages('files/library/nodes', params, (item) => {
        const provider = item?.library_provider || item?.provider;
        if (item?.trashed_at || (provider && provider !== 'native')) return item.id;
        if (!valid(item?.id)) { skipped++; return; }
        if (item.kind === 'directory') {
          if (!folders.has(item.id)) folders.set(item.id, [...names, { id: item.id, title: item.name || item.id }]);
        } else if (valid(item.file_id) || (item.kind === 'file' && /^(?:lib)?file[-_]/.test(item.id))) {
          const id = valid(item.file_id) ? item.file_id : item.id;
          add({ source: 'file', id, title: item.name || item.file_name || id, libraryId: item.id, mime: item.mime_type,
            sizeBytes: item.file_size_bytes ?? item.size_bytes ?? (item.size > 0 ? item.size : undefined),
            conversationId: valid(item.conversation_id) ? item.conversation_id : null,
            created_at: item.record_creation_time || item.created_at, updated_at: item.updated_at,
            archived: null, folders: names });
        } else skipped++;
        return item.id;
      }));
      if (stopped) break;
    }
    await attempt(t('Generated images may be missing.'), () => pages('my/recent/image_gen', { limit: '25' }, (item) => {
      let id = item?.file_id || item?.id;
      // Extract only an identifier. Never request a URL from the gallery.
      if (!/^file[-_]/.test(id) && typeof item?.url === 'string') {
        try { id = new URL(item.url, 'https://chatgpt.com').searchParams.get('id'); } catch (error) { id = null; }
      }
      if (!valid(id) || !/^file[-_]/.test(id)) {
        skipped++;
        return item?.id;
      }
      add({ source: 'file', id, title: item.title || id, image: true, archived: item.is_archived ?? null,
        created_at: item.created_at, conversationId: valid(item.conversation_id) ? item.conversation_id : null });
      return id;
    }, 'after'));
  }

  if (source !== 'codex') await chats('chatgpt');
  if (source !== 'chatgpt' && !stopped) await codexHistory();
  if (source !== 'codex' && !stopped) await projects();
  if (source === 'all' && !stopped) await library();
  if (skipped) warnings.push(t('Skipped {0} unrecognized web items.', skipped));
  if (!rows.size && warnings.length) throw new Error(warnings.join(' '));
  // Preserve the coverage note in exported manifests. A successful empty
  // Codex-only reload should replace the old list instead of throwing.
  if (codexNotice) warnings.unshift(codexNotice);
  return { rows: [...rows.values()], warnings, codexNotice };
}

if (typeof module !== 'undefined' && module.exports) module.exports = openAIHistory;
