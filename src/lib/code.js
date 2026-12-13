// Claude Code on the web (claude.ai/code): each session as a transcript, with
// the files Claude made in it.
//
//   <Session title>/
//     <Session title>.md     what was asked, what Claude said and what it did
//     artifacts/             pages Claude published with its Artifact tool
//     files/                 files Claude wrote, and files it sent to the user
//     artifacts.json         every file above and how it was obtained
//
// A session's record on claude.ai is a stream of events. The functions here
// read that stream; nothing is asked of the machine the session ran on, so a
// session that ended long ago exports the same as a running one.
//
// Plain script, no modules: function declarations and `var` only (see store.js).

if (typeof module !== 'undefined' && module.exports && typeof renderConversation === 'undefined') {
  Object.assign(globalThis, require('./utils.js'), require('./store.js'), require('./api.js'), require('./files.js'), require('./exporter.js'));
}

// Characters of one tool result shown in a Markdown or text transcript. The
// JSON format holds every result in full.
var DMT_CODE_RESULT_LIMIT = 4000;

// ---- The session record -------------------------------------------------------

function codeSessionTitle(session) {
  const title = session && (session.title || session.name);
  return (typeof title === 'string' && title.trim()) ? title.trim() : (codeSessionId(session) || 'Untitled session');
}

function codeSessionLink(session) {
  const id = codeSessionId(session);
  return id ? `https://claude.ai/code/${id}` : null;
}

// "owner/repo" and the branches the session worked on, where claude.ai says
function codeSessionRepository(session) {
  const context = (session && session.session_context) || {};
  const tidy = (url) => String(url).replace(/^https?:\/\/[^/]+\//, '').replace(/\.git$/, '');
  let repository = '';
  const branches = [];
  for (const outcome of Array.isArray(context.outcomes) ? context.outcomes : []) {
    const git = outcome && outcome.git_info;
    if (!git) continue;
    if (!repository && typeof git.repo === 'string') repository = tidy(git.repo);
    for (const branch of Array.isArray(git.branches) ? git.branches : []) {
      if (typeof branch === 'string' && !branches.includes(branch)) branches.push(branch);
    }
  }
  for (const source of Array.isArray(context.sources) ? context.sources : []) {
    if (!repository && source && typeof source.url === 'string') repository = tidy(source.url);
  }
  return { repository, branches };
}

// A session that only runs the tools of a claude.ai chat is that chat's engine
// room: the chat is exported as a chat, with its files.
function isChatBackingSession(session) {
  const tags = (session && Array.isArray(session.tags)) ? session.tags : [];
  return tags.some((tag) => typeof tag === 'string' && tag.startsWith('bard-conversation:'));
}

// ---- Reading the events -------------------------------------------------------

// One event, out of whichever wrapper it arrived in.
function readCodeEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let body = raw;
  if (body.payload && typeof body.payload === 'object') body = body.payload;
  else if (!body.type && body.data && typeof body.data === 'object' && !Array.isArray(body.data)) body = body.data;

  let type = typeof body.type === 'string' ? body.type : '';
  if (!type) {
    const kind = ['user', 'assistant', 'system', 'result'].find((key) => body[key] && typeof body[key] === 'object');
    if (kind) {
      type = kind;
      body = body[kind];
    }
  }

  const message = body.message && typeof body.message === 'object' ? body.message : null;
  let content = message ? message.content : body.content;
  if (typeof content === 'string') content = [{ type: 'text', text: content }];
  if (!Array.isArray(content)) content = [];
  const summary = Boolean(body.isCompactSummary || body.is_compact_summary);
  return {
    type,
    uuid: body.uuid || raw.uuid || raw.id || raw.event_id || '',
    at: raw.created_at || body.timestamp || body.created_at || raw.timestamp || null,
    messageId: (message && message.id) || '',
    model: (message && typeof message.model === 'string' && !message.model.startsWith('<')) ? message.model : '',
    content,
    agent: body.parent_tool_use_id || body.agent_id || raw.agent_id || '',
    summary,
    note: summary || Boolean(body.isSynthetic || body.is_synthetic || body.isMeta || body.is_meta)
  };
}

function codeToolResultText(block) {
  const content = block && block.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      if (!item) return '';
      if (typeof item.text === 'string') return item.text;
      return item.type === 'image' ? '[image]' : '';
    })
    .filter(Boolean)
    .join('\n');
}

// Files sent to the user are listed as file_deliveries: [{ file_uuid, path }],
// somewhere inside the event that carries the tool's result.
function findFileDeliveries(value, depth, found) {
  const list = found || [];
  if (!value || typeof value !== 'object' || (depth || 0) > 6) return list;
  if (Array.isArray(value)) {
    for (const item of value) findFileDeliveries(item, (depth || 0) + 1, list);
    return list;
  }
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'file_deliveries' && Array.isArray(inner)) {
      for (const delivery of inner) {
        if (delivery && typeof delivery.file_uuid === 'string' && !list.some((d) => d.fileUuid === delivery.file_uuid)) {
          list.push({ fileUuid: delivery.file_uuid, path: typeof delivery.path === 'string' ? delivery.path : '' });
        }
      }
    } else if (inner && typeof inner === 'object') {
      findFileDeliveries(inner, (depth || 0) + 1, list);
    }
  }
  return list;
}

// A session's events as something to read and to replay:
//   turns       the main conversation: [{ role, at, blocks }]
//               role is 'user', 'assistant', 'note' (added by the app, not
//               typed by the user) or 'summary' (an earlier part, compacted)
//   subagents   [{ id, turns }]: the helpers Claude started, each on its own
//   results     Map of tool call ID -> { text, isError }
//   calls       every tool call in the order made: [{ id, name, input }]
//   deliveries  files sent to the user: [{ fileUuid, path }]
function readCodeSession(events) {
  const turns = [];
  const agents = new Map();
  const results = new Map();
  const calls = [];
  const deliveries = [];
  const seen = new Set();
  let model = '';
  let firstAt = null;
  let lastAt = null;

  for (const raw of Array.isArray(events) ? events : []) {
    const event = readCodeEvent(raw);
    if (!event || (event.type !== 'user' && event.type !== 'assistant')) continue;
    if (event.uuid) {
      if (seen.has(event.uuid)) continue;
      seen.add(event.uuid);
    }
    if (event.at) {
      if (!firstAt) firstAt = event.at;
      lastAt = event.at;
    }
    if (event.model && !event.agent) model = event.model;

    const blocks = [];
    let hadResult = false;
    for (const block of event.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'tool_result') {
        hadResult = true;
        if (block.tool_use_id) results.set(block.tool_use_id, { text: codeToolResultText(block), isError: Boolean(block.is_error) });
      } else if (block.type === 'text' && typeof block.text === 'string') {
        if (block.text.trim()) blocks.push({ kind: 'text', text: block.text });
      } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
        if (block.thinking.trim()) blocks.push({ kind: 'thinking', text: block.thinking });
      } else if (block.type === 'tool_use') {
        const call = { kind: 'tool', id: block.id || '', name: block.name || 'tool', input: block.input && typeof block.input === 'object' ? block.input : {} };
        blocks.push(call);
        if (!call.id || !calls.some((made) => made.id === call.id)) calls.push(call);
      } else if (block.type === 'image') {
        blocks.push({ kind: 'text', text: '[image]' });
      }
    }
    if (hadResult) {
      for (const delivery of findFileDeliveries(raw)) {
        if (!deliveries.some((d) => d.fileUuid === delivery.fileUuid)) deliveries.push(delivery);
      }
    }
    if (blocks.length === 0) continue;

    let list = turns;
    if (event.agent) {
      if (!agents.has(event.agent)) agents.set(event.agent, []);
      list = agents.get(event.agent);
    }
    const role = event.type === 'assistant' ? 'assistant' : (event.summary ? 'summary' : (event.note ? 'note' : 'user'));
    const last = list[list.length - 1];
    // Claude Code sends a reply one part per event: put the parts back together
    if (last && role === 'assistant' && last.role === 'assistant' && event.messageId && last.messageId === event.messageId) {
      for (const block of blocks) {
        // A part sent again (some streams repeat what came before) is kept once
        const repeated = last.blocks.some((have) => have.kind === block.kind
          && (block.kind === 'tool' ? (block.id && have.id === block.id) : have.text === block.text));
        if (!repeated) last.blocks.push(block);
      }
    } else {
      list.push({ role, at: event.at, messageId: event.messageId, blocks });
    }
  }

  return {
    turns,
    subagents: [...agents].map(([id, agentTurns]) => ({ id, turns: agentTurns })),
    results,
    calls,
    deliveries,
    model,
    firstAt,
    lastAt
  };
}

// ---- The files Claude made ----------------------------------------------------

function applyCodeEdit(file, oldText, newText, replaceAll) {
  if (typeof oldText !== 'string' || oldText.length === 0 || !file.content.includes(oldText)) {
    return { ...file, incomplete: true };
  }
  const replacement = String(newText === undefined || newText === null ? '' : newText);
  return {
    ...file,
    content: replaceAll ? file.content.split(oldText).join(replacement) : file.content.replace(oldText, () => replacement)
  };
}

// Replay the tool calls that write files.
//   written     files Claude wrote in full (Write), with its later edits
//               applied: [{ path, content, incomplete }]. A file Claude only
//               edited is not here: the session never shows the whole of it.
//   artifacts   pages published with the Artifact tool, as they stood when
//               last published: [{ path, content, url, incomplete }]; content
//               is null when the page was not written with the Write tool.
function findCodeSessionFiles(parsed) {
  const files = new Map();
  const published = new Map();
  const failed = (call) => {
    const result = parsed.results.get(call.id);
    return Boolean(result && result.isError);
  };

  for (const call of parsed.calls) {
    const input = call.input;
    const path = typeof input.file_path === 'string' ? input.file_path : '';
    if (!path || failed(call)) continue;
    const existing = files.get(path);

    if (call.name === 'Write' && typeof input.content === 'string') {
      files.set(path, { path, content: input.content, incomplete: false });
    } else if (call.name === 'Edit' && existing) {
      files.set(path, applyCodeEdit(existing, input.old_string, input.new_string, Boolean(input.replace_all)));
    } else if (call.name === 'MultiEdit' && existing && Array.isArray(input.edits)) {
      let file = existing;
      for (const edit of input.edits) {
        if (edit) file = applyCodeEdit(file, edit.old_string, edit.new_string, Boolean(edit.replace_all));
      }
      files.set(path, file);
    } else if (call.name === 'Artifact' && (!input.action || input.action === 'publish') && !input.asset) {
      const result = parsed.results.get(call.id);
      const link = result ? (result.text.match(/https:\/\/claude\.ai\/[^\s"'<>)\]]*artifact[^\s"'<>)\]]*/) || [''])[0].replace(/[.,;:]+$/, '') : '';
      // Small changes can ride on the publish call itself
      let file = existing || null;
      if (file && Array.isArray(input.edits)) {
        for (const edit of input.edits) {
          if (edit) file = applyCodeEdit(file, edit.old_str, edit.new_str, false);
        }
        files.set(path, file);
      }
      const earlier = published.get(path);
      published.set(path, {
        path,
        content: file ? file.content : null,
        incomplete: file ? file.incomplete : false,
        url: link || (earlier ? earlier.url : '')
      });
    }
  }

  const artifacts = [...published.values()];
  const written = [...files.values()].filter((file) => !published.has(file.path));
  return { written, artifacts };
}

// "/home/user/app/src/a.js" and "/home/user/app/b.md" share "/home/user/app/"
function commonDirectory(paths) {
  if (paths.length === 0) return '';
  let prefix = paths[0].slice(0, paths[0].lastIndexOf('/') + 1);
  for (const path of paths) {
    while (prefix && !path.startsWith(prefix)) {
      prefix = prefix.slice(0, prefix.slice(0, -1).lastIndexOf('/') + 1);
    }
  }
  return prefix;
}

// A path inside the ZIP for a file from the session's machine
function codeFileRelativePath(path, root) {
  const relative = root && path.startsWith(root) ? path.slice(root.length) : path;
  const parts = relative.split('/').filter((part) => part && part !== '.' && part !== '..').map((part) => sanitizeFilename(part));
  return parts.join('/') || 'file';
}

// ---- The transcript -----------------------------------------------------------

// A code fence longer than any run of backticks inside the text
function codeFence(text, language) {
  const runs = String(text).match(/`+/g) || [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${language || ''}\n${text}\n${fence}`;
}

function clipCodeText(text, limit) {
  const value = String(text || '');
  if (value.length <= limit) return value;
  return `${value.slice(0, limit)}\n[${value.length - limit} more characters; the JSON format holds all of it]`;
}

// What one tool call did, in a few lines: { title, body, language }
function describeCodeToolCall(call) {
  const input = call.input || {};
  const path = typeof input.file_path === 'string' ? input.file_path : (typeof input.path === 'string' ? input.path : '');
  switch (call.name) {
    case 'Bash':
      return { title: input.description ? `Bash: ${input.description}` : 'Bash', body: String(input.command || ''), language: 'bash' };
    case 'Write':
      return { title: `Write ${path}`, body: clipCodeText(input.content, DMT_CODE_RESULT_LIMIT), language: '' };
    case 'Edit':
      return {
        title: `Edit ${path}`,
        body: clipCodeText(`${String(input.old_string || '').split('\n').map((line) => `- ${line}`).join('\n')}\n${String(input.new_string || '').split('\n').map((line) => `+ ${line}`).join('\n')}`, DMT_CODE_RESULT_LIMIT),
        language: 'diff'
      };
    case 'Read':
      return { title: `Read ${path}`, body: '', language: '' };
    case 'Glob':
    case 'Grep':
      return { title: `${call.name} ${String(input.pattern || '')}${path ? ` in ${path}` : ''}`, body: '', language: '' };
    default: {
      let body = '';
      try {
        body = Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : '';
      } catch (error) {
        body = '';
      }
      return { title: call.name, body: clipCodeText(body, DMT_CODE_RESULT_LIMIT), language: 'json' };
    }
  }
}

function codeTurnLabel(role) {
  switch (role) {
    case 'assistant': return 'Claude';
    case 'summary': return 'Summary of the earlier conversation';
    case 'note': return 'Note from the app';
    default: return 'User';
  }
}

function renderCodeTurns(turns, results, options, plain) {
  const out = [];
  for (const turn of turns) {
    const when = turn.at && !Number.isNaN(new Date(turn.at).getTime()) ? new Date(turn.at).toISOString().replace('T', ' ').slice(0, 16) : '';
    const label = codeTurnLabel(turn.role);
    const parts = [];
    for (const block of turn.blocks) {
      if (block.kind === 'text') {
        parts.push(block.text.trim());
      } else if (block.kind === 'thinking') {
        if (!options.includeThinking) continue;
        parts.push(plain ? `[Thinking]\n${block.text.trim()}` : `> **Thinking**\n>\n${block.text.trim().split('\n').map((line) => `> ${line}`).join('\n')}`);
      } else if (block.kind === 'tool') {
        const described = describeCodeToolCall(block);
        const result = results.get(block.id);
        const lines = [plain ? `[Tool: ${described.title}]` : `**Tool: ${described.title}**`];
        if (described.body) lines.push(plain ? described.body : codeFence(described.body, described.language));
        if (result && result.text.trim()) {
          const text = clipCodeText(result.text.trim(), DMT_CODE_RESULT_LIMIT);
          lines.push(plain ? `[${result.isError ? 'Error' : 'Result'}]\n${text}` : `${result.isError ? 'Error' : 'Result'}:\n\n${codeFence(text, '')}`);
        }
        parts.push(lines.join('\n\n'));
      }
    }
    if (parts.length === 0) continue;
    out.push(plain ? `${label}${when ? ` (${when})` : ''}:\n\n${parts.join('\n\n')}` : `## ${label}${when ? ` · ${when}` : ''}\n\n${parts.join('\n\n')}`);
  }
  return out;
}

// The transcript in the chosen format: { content, ext, type }
function renderCodeSession(session, events, parsed, options) {
  const o = normalizeExportOptions(options);
  if (o.format === 'json') {
    return { content: JSON.stringify({ session, events }, null, 2), ext: 'json', type: 'application/json' };
  }
  const plain = o.format === 'text';
  const title = codeSessionTitle(session);
  const link = codeSessionLink(session);
  const { repository, branches } = codeSessionRepository(session);
  const created = session.created_at || parsed.firstAt || null;
  const updated = session.updated_at || parsed.lastAt || null;
  const model = parsed.model || (session.session_context && session.session_context.model) || '';

  const sections = [];
  if (!plain && o.frontMatter) {
    sections.push(buildFrontMatter(
      { name: title, created_at: created, updated_at: updated, model },
      null,
      { source: link, repository: repository || null }
    ).trimEnd());
  }
  sections.push(plain ? title : `# ${title}`);
  if (o.includeMetadata) {
    const facts = [
      ['Claude Code session', codeSessionId(session)],
      ['Link', link],
      ['Created', created],
      ['Updated', updated],
      ['Model', model],
      ['Repository', repository],
      ['Branches', branches.join(', ')]
    ].filter(([, value]) => value);
    sections.push(facts.map(([name, value]) => (plain ? `${name}: ${value}` : `**${name}:** ${value}`)).join(plain ? '\n' : '  \n'));
  }
  sections.push(...renderCodeTurns(parsed.turns, parsed.results, o, plain));
  parsed.subagents.forEach((agent, index) => {
    const turns = renderCodeTurns(agent.turns, parsed.results, o, plain);
    if (turns.length === 0) return;
    sections.push(plain ? `===== Subagent ${index + 1} =====` : `---\n\n# Subagent ${index + 1}`);
    sections.push(...turns);
  });
  return plain
    ? { content: `${sections.join('\n\n')}\n`, ext: 'txt', type: 'text/plain' }
    : { content: `${sections.join('\n\n')}\n`, ext: 'md', type: 'text/markdown' };
}

// ---- One session's files in an export -----------------------------------------

// Everything one session contributes: { entries: [{ path, content }], record }.
// `folder` ends with a slash. `events` may be passed in (tests); otherwise
// they are read from claude.ai.
async function collectCodeSession(orgId, session, options, folder, events) {
  const o = normalizeExportOptions(options);
  const id = codeSessionId(session);
  const allEvents = Array.isArray(events) ? events : await listCodeSessionEvents(orgId, id);
  const parsed = readCodeSession(allEvents);
  const name = folder.replace(/\/$/, '').split('/').pop() || sanitizeFilename(codeSessionTitle(session));
  const entries = [];
  const records = [];
  const wantsFiles = o.extractArtifacts || o.flattenArtifacts;

  if (o.includeChats) {
    const rendered = renderCodeSession(session, allEvents, parsed, options);
    entries.push({ path: `${folder}${name}.${rendered.ext}`, content: rendered.content });
  }

  if (wantsFiles) {
    const found = findCodeSessionFiles(parsed);
    const used = new Set();
    const place = (path) => {
      let candidate = path;
      for (let counter = 1; used.has(candidate.toLowerCase()); counter++) {
        const dot = path.lastIndexOf('.');
        const slash = path.lastIndexOf('/');
        candidate = dot > slash ? `${path.slice(0, dot)}_${counter}${path.slice(dot)}` : `${path}_${counter}`;
      }
      used.add(candidate.toLowerCase());
      return candidate;
    };

    for (const artifact of found.artifacts) {
      const filename = sanitizeFilename(artifact.path.split('/').pop() || 'artifact');
      if (artifact.content === null) {
        records.push({
          filename, kind: 'artifact', fidelity: 'missing', path: null, sourcePath: artifact.path, url: artifact.url || null,
          note: 'The page was not written with the Write tool, so the session does not hold its text. Open the link to see it'
        });
        continue;
      }
      const path = place(`${folder}artifacts/${filename}`);
      entries.push({ path, content: artifact.content });
      records.push({
        filename, kind: 'artifact', fidelity: artifact.incomplete ? 'incomplete' : 'reconstructed', path, sourcePath: artifact.path, url: artifact.url || null,
        note: artifact.incomplete
          ? 'A later edit could not be applied; this is the last version the session holds in full'
          : 'The page as Claude wrote it before publishing, rebuilt from the session'
      });
    }

    // Files sent to the user are stored by claude.ai: these are the real bytes
    const deliveredNames = new Set();
    for (const delivery of parsed.deliveries) {
      const filename = sanitizeFilename(delivery.path.split('/').pop() || `file-${delivery.fileUuid}`);
      try {
        const blob = await getFileBlob(`/api/organizations/${orgId}/files/${delivery.fileUuid}/contents`);
        const path = place(`${folder}files/sent/${filename}`);
        entries.push({ path, content: blob });
        deliveredNames.add(delivery.path);
        records.push({ filename, kind: 'file', fidelity: 'original', path, sourcePath: delivery.path || null, fileUuid: delivery.fileUuid, note: 'Sent to you by Claude during the session' });
      } catch (error) {
        if (error.cancelled) throw error;
        records.push({
          filename, kind: 'file', fidelity: 'missing', path: null, sourcePath: delivery.path || null, fileUuid: delivery.fileUuid,
          note: `claude.ai did not serve the file (${error.message})`
        });
      }
    }

    const root = commonDirectory(found.written.map((file) => file.path));
    for (const file of found.written) {
      const path = place(`${folder}files/${codeFileRelativePath(file.path, root)}`);
      entries.push({ path, content: file.content });
      records.push({
        filename: path.split('/').pop(), kind: 'file', fidelity: file.incomplete ? 'incomplete' : 'reconstructed', path, sourcePath: file.path,
        note: file.incomplete
          ? 'A later edit could not be applied; this is the last version the session holds in full'
          : 'Rebuilt from the tool calls that wrote the file. If Claude later changed it by running commands, the real file differs'
      });
    }
    if (records.length > 0) entries.push({ path: `${folder}artifacts.json`, content: JSON.stringify(records, null, 2) });
  }

  const missing = records.filter((record) => record.fidelity === 'missing').length;
  const { repository } = codeSessionRepository(session);
  return {
    entries,
    record: {
      id,
      title: codeSessionTitle(session),
      path: folder,
      link: codeSessionLink(session),
      repository: repository || null,
      createdAt: session.created_at || parsed.firstAt || null,
      updatedAt: session.updated_at || parsed.lastAt || null,
      events: allEvents.length,
      artifacts: records.filter((record) => record.kind === 'artifact' && record.fidelity !== 'missing').length,
      files: records.filter((record) => record.kind === 'file' && record.fidelity !== 'missing').length,
      missing
    }
  };
}

// The sessions worth exporting from a listing: not the ones that only run a
// chat's tools, and only those inside the date range when one is given.
function pickCodeSessions(sessions, from, to) {
  const own = (Array.isArray(sessions) ? sessions : []).filter((session) => session && codeSessionId(session) && !isChatBackingSession(session));
  return filterConversationsByUpdated(own, from || '', to || '');
}

// "12 Code sessions, 3 artifacts, 40 files"
function describeCodeExport(counts) {
  const parts = [tn('{n} Code session', '{n} Code sessions', counts.sessions)];
  if (counts.artifacts > 0) parts.push(tn('{n} artifact', '{n} artifacts', counts.artifacts));
  if (counts.files > 0) parts.push(tn('{n} file', '{n} files', counts.files));
  if (counts.missing > 0) parts.push(tn('{n} file Claude made could not be downloaded', '{n} files Claude made could not be downloaded', counts.missing));
  if (counts.failed > 0) parts.push(tn('{n} session failed', '{n} sessions failed', counts.failed));
  return parts.join(', ');
}

// Collect sessions one after another, handing each one's files to `emit`.
// hooks: { onProgress({ label, percent }), isCancelled(), emit(entries) }
// Resolves with { cancelled, records, failures, counts }.
async function collectCodeSessions(orgId, sessions, options, prefix, hooks) {
  const h = hooks || {};
  const isCancelled = () => Boolean(h.isCancelled && h.isCancelled());
  const records = [];
  const failures = [];
  const usedNames = new Set();
  const counts = () => ({
    sessions: records.length,
    artifacts: records.reduce((sum, record) => sum + record.artifacts, 0),
    files: records.reduce((sum, record) => sum + record.files, 0),
    missing: records.reduce((sum, record) => sum + record.missing, 0),
    failed: failures.length
  });

  for (let i = 0; i < sessions.length; i++) {
    if (isCancelled()) return { cancelled: true, records, failures, counts: counts() };
    const session = sessions[i];
    const title = codeSessionTitle(session);
    if (h.onProgress) h.onProgress({ label: t('Code session {0} of {1}', i + 1, sessions.length), percent: (i / sessions.length) * 100 });
    try {
      const folder = `${prefix}${uniqueFilename(sanitizeFilename(title), '', usedNames)}/`;
      const collected = await collectCodeSession(orgId, session, options, folder);
      if (h.emit) await h.emit(collected.entries);
      records.push(collected.record);
    } catch (error) {
      if (error.cancelled) return { cancelled: true, records, failures, counts: counts() };
      failures.push({ what: 'Claude Code session', id: codeSessionId(session), name: title, message: error.message || String(error) });
    }
  }
  return { cancelled: false, records, failures, counts: counts() };
}

function codeExportManifest(result, parts) {
  return {
    app: typeof DMT_APP_ID === 'string' ? DMT_APP_ID : 'downloadmythings',
    appVersion: typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest
      ? chrome.runtime.getManifest().version
      : null,
    exportedAt: new Date().toISOString(),
    parts,
    sessions: result.records,
    failures: result.failures,
    counts: result.counts
  };
}

// Download the given sessions as one ZIP, or as several parts when there is a lot.
// hooks: { onProgress({ label, percent }), isCancelled() }
// Resolves with { cancelled, parts, counts, failures }.
async function exportCodeSessions(orgId, sessions, options, hooks) {
  if (isNothingToExport(options)) throw new Error(nothingToExportMessage());
  const h = hooks || {};
  const limit = typeof (options || {}).partLimitBytes === 'number' ? options.partLimitBytes : DMT_PART_LIMIT_BYTES;
  const writer = createPartWriter(
    `downloadmythings-code-${fileDateStamp()}`,
    limit,
    (zipPercent) => { if (h.onProgress) h.onProgress({ label: t('Creating ZIP file...'), percent: zipPercent }); },
    h.isCancelled
  );
  const result = await collectCodeSessions(orgId, sessions, options, '', {
    onProgress: h.onProgress,
    isCancelled: h.isCancelled,
    emit: (entries) => writer.add(entries)
  });
  if (result.cancelled) return { cancelled: true, parts: writer.parts, counts: result.counts, failures: result.failures };
  if (result.records.length === 0) return { cancelled: false, parts: [], counts: result.counts, failures: result.failures };
  const manifest = codeExportManifest(result, [...writer.parts, writer.finalName()]);
  const parts = await writer.finish([{ path: 'manifest.json', content: JSON.stringify(manifest, null, 2) }]);
  return { cancelled: false, parts, counts: result.counts, failures: result.failures };
}

// Download ONE session: a single transcript, or a ZIP when it has files.
// Resolves with { filename, record }.
async function exportCodeSessionToFile(orgId, sessionId, options) {
  if (isNothingToExport(options)) throw new Error(nothingToExportMessage());
  let session;
  try {
    session = await getCodeSession(orgId, sessionId);
  } catch (error) {
    if (error.cancelled) throw error;
    session = { id: sessionId }; // the events are what matters; go on without the title
  }
  if (!codeSessionId(session)) session = { ...session, id: sessionId };
  const collected = await collectCodeSession(orgId, session, options, '');
  if (collected.entries.length === 0) throw new Error(t('Nothing was found in this Code session.'));
  const base = sanitizeFilename(codeSessionTitle(session));
  if (collected.entries.length === 1) {
    const only = collected.entries[0];
    const filename = only.path.split('/').pop();
    downloadFile(only.content, filename, /\.md$/.test(filename) ? 'text/markdown' : (/\.json$/.test(filename) ? 'application/json' : 'text/plain'));
    return { filename, record: collected.record };
  }
  const blob = await zipEntries(collected.entries);
  downloadFile(blob, `${base}.zip`, 'application/zip');
  return { filename: `${base}.zip`, record: collected.record };
}

// Node (vitest) only; in the browser these are plain globals.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    exportCodeSessions,
    exportCodeSessionToFile,
    codeExportManifest,
    DMT_CODE_RESULT_LIMIT,
    codeSessionTitle,
    codeSessionLink,
    codeSessionRepository,
    isChatBackingSession,
    readCodeEvent,
    readCodeSession,
    findCodeSessionFiles,
    commonDirectory,
    codeFileRelativePath,
    codeFence,
    describeCodeToolCall,
    renderCodeSession,
    collectCodeSession,
    pickCodeSessions,
    describeCodeExport,
    collectCodeSessions,
  };
}
