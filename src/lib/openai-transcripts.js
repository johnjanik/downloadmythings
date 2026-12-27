// Map each source to a transcript with an explicit set of fields. Even JSON
// is a transcript: no system/developer context, raw logs or encrypted data.
if (typeof module !== 'undefined' && module.exports) Object.assign(globalThis, require('./i18n.js'));

var openAITranscripts = (function () {
  const text = (value) => typeof value === 'string' ? value : '';
  const array = (value) => Array.isArray(value) ? value : [];

  function date(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'string' && /^\d{10}(\.\d+)?$|^\d{13}$/.test(value)) value = Number(value);
    const time = typeof value === 'number' && Math.abs(value) < 1e11 ? value * 1000 : value;
    const parsed = new Date(time);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
  }

  function parts(content) {
    if (typeof content === 'string') return content;
    const items = Array.isArray(content) ? content : content?.parts;
    if (!Array.isArray(items)) return text(content?.text);
    return items.map((item) => {
      if (typeof item === 'string') return item;
      const kind = item?.content_type || item?.type;
      if (['image_asset_pointer', 'input_image', 'image'].includes(kind)) return '[Image]';
      if (kind === 'audio_asset_pointer') return text(item.transcript) || '[Audio]';
      if (!kind || ['text', 'input_text', 'output_text', 'audio_transcription', 'summary_text'].includes(kind)) {
        return text(item?.text);
      }
      return '';
    }).filter(Boolean).join('\n');
  }

  function summary(item) {
    if (item.content_type === 'thoughts') {
      return array(item.thoughts).map((thought) => text(thought?.summary)).filter(Boolean).join('\n');
    }
    if (item.content_type === 'reasoning_recap') return text(item.content);
    return parts(item.summary);
  }

  function hidden(message) {
    return !message || message.metadata?.is_visually_hidden_from_conversation ||
      message.channel === 'analysis' || message.metadata?.is_hidden;
  }

  function chatMessage(message, options) {
    if (hidden(message)) return null;
    const role = message.author?.role;
    if (!['user', 'assistant', 'tool'].includes(role)) return null;
    const content = message.content || {};
    if (['thoughts', 'reasoning_recap', 'reasoning'].includes(content.content_type)) {
      return options.includeThinking ? { role: 'summary', text: summary(content) } : null;
    }
    const tool = role === 'tool' || (message.recipient && message.recipient !== 'all') ||
      ['code', 'execution_output'].includes(content.content_type);
    if (tool && !options.includeTools) return null;
    if (!['text', 'multimodal_text', 'code', 'execution_output'].includes(content.content_type)) return null;
    const attachments = array(message.metadata?.attachments)
      .map((file) => text(file?.name)).filter(Boolean).map((name) => '[Attachment: ' + name + ']');
    return { role: tool ? 'tool' : role, text: [parts(content), ...attachments].filter(Boolean).join('\n') };
  }

  function chat(data, record, options) {
    if (!data?.mapping || typeof data.mapping !== 'object' || Array.isArray(data.mapping)) {
      throw new Error(t('Missing ChatGPT message tree.'));
    }
    const nodes = new Map(Object.entries(data.mapping));
    let leaf = data.current_node;
    if (!nodes.has(leaf)) {
      // Some downloads omit current_node. Use the most recent known leaf.
      const parents = new Set([...nodes.values()].map((node) => node?.parent));
      const leaves = [...nodes.keys()].filter((id) => !parents.has(id));
      const time = (id) => date(nodes.get(id)?.message?.create_time) || '';
      for (const id of leaves) if (!nodes.has(leaf) || time(id) >= time(leaf)) leaf = id;
      if (!nodes.has(leaf)) throw new Error(t('Invalid ChatGPT message tree.'));
      record.warnings.push(t('No current branch was marked. Used the newest leaf.'));
    }
    const visible = new Map();
    for (const [id, node] of nodes) {
      const message = chatMessage(node?.message, options);
      if (!message?.text) continue;
      const entry = { id, ...message };
      if (options.includeMetadata) {
        entry.timestamp = date(node.message.create_time);
        entry.model = text(node.message.metadata?.model_slug) || null;
      }
      visible.set(id, entry);
    }

    // Keep the branch connected across hidden nodes and omitted summaries.
    function nearest(id) {
      const visited = new Set();
      while (id && nodes.has(id) && !visible.has(id)) {
        if (visited.has(id)) throw new Error(t('Cycle in ChatGPT message tree.'));
        visited.add(id);
        id = nodes.get(id)?.parent;
      }
      return visible.has(id) ? id : null;
    }
    record.current_node = nearest(leaf);
    for (const [id, message] of visible) message.parent_id = nearest(nodes.get(id).parent);
    const branch = [];
    const visited = new Set();
    for (let id = record.current_node; id; id = visible.get(id).parent_id) {
      if (visited.has(id)) throw new Error(t('Cycle in ChatGPT message tree.'));
      visited.add(id);
      branch.push(visible.get(id));
    }
    record.messages = options.format === 'json' ? [...visible.values()] : branch.reverse();
  }

  function codexItem(item, defaultRole, options) {
    if (hidden(item)) return null;
    const role = item.role || item.author?.role ||
      (item.type === 'userMessage' ? 'user' : item.type === 'agentMessage' ? 'assistant' : defaultRole);
    if (role === 'system' || role === 'developer') return null;
    if (['thoughts', 'reasoning_recap', 'reasoning'].includes(item.content?.content_type)) {
      return options.includeThinking ? { role: 'summary', text: summary(item.content) } : null;
    }
    if (item.type === 'reasoning' || item.type === 'agent_reasoning') {
      if (!options.includeThinking) return null;
      return { role: 'summary', text: item.type === 'agent_reasoning' ? text(item.text) : summary(item) };
    }
    if (['message', 'userMessage', 'agentMessage'].includes(item.type) || !item.type) {
      if (!['user', 'assistant'].includes(role) && !(role === 'tool' && options.includeTools)) return null;
      const body = item.type === 'agentMessage' ? text(item.text) : parts(item.content);
      // IDE and CLI rollouts also contain context injected as user messages.
      if (role === 'user' && /^\s*(?:<environment_context>|<permissions instructions>|# AGENTS\.md instructions for )/.test(body)) return null;
      return { role, text: body };
    }
    if (!options.includeTools) return null;
    switch (item.type) {
      case 'commandExecution':
        return { role: 'tool', text: [text(item.command), text(item.aggregatedOutput)].filter(Boolean).join('\n') };
      case 'function_call':
      case 'custom_tool_call':
        return { role: 'tool', text: [text(item.name), text(item.arguments) || text(item.input)].filter(Boolean).join('\n') };
      case 'function_call_output':
      case 'custom_tool_call_output':
        return { role: 'tool', text: parts(item.output) };
      case 'output_diff':
      case 'pr':
        return { role: 'diff', text: text(item.diff) || text(item.output_diff?.diff) };
      default:
        return null;
    }
  }

  // Follow parent links, independent of the order of the mapping. JSON
  // retains alternate attempts. Other formats follow the current attempt.
  function cloudTurns(data, all, warnings) {
    const mapping = new Map(Object.entries(data.turn_mapping || {}));
    if (mapping.size) {
      const result = new Map();
      const current = data.current_turn_id;
      if (!mapping.has(current)) warnings.push(t('No current Codex turn was marked. Included all available turns.'));
      const ids = all || !mapping.has(current) ? mapping.keys() : [current];
      for (const id of ids) {
        const path = [];
        const visited = new Set();
        let cursor = id;
        while (cursor && !result.has(cursor)) {
          if (visited.has(cursor)) throw new Error(t('Cycle in Codex turn history.'));
          visited.add(cursor);
          const node = mapping.get(cursor);
          if (!node?.turn) {
            warnings.push(t('Missing Codex turn. History may be incomplete.'));
            break;
          }
          path.push({ ...node.turn, id: cursor, parent: node.parent ?? null });
          cursor = node.parent;
        }
        for (const turn of path.reverse()) result.set(turn.id, turn);
      }
      if (result.size) return [...result.values()];
    }
    // Some task detail responses only expose the current pair of turns.
    // Do not present that as the full history of a multi-turn task.
    let turns = array(data.turns).length ? data.turns : array(data.task?.turns);
    if (turns.length && data.historyWarning) warnings.push(data.historyWarning);
    if (!turns.length) {
      turns = [data.current_user_turn, data.current_assistant_turn, data.current_diff_task_turn].filter(Boolean);
      if (turns.length) warnings.push([t('Only the current Codex turns were available.'), data.historyWarning].filter(Boolean).join(' '));
    }
    return turns;
  }

  function cloud(data, record, options) {
    const turns = cloudTurns(data, options.format === 'json', record.warnings);
    if (data.turn_mapping) record.current_turn_id = data.current_turn_id ?? null;
    const seen = new Set();
    for (const turn of turns) {
      if (!turn || (turn.id && seen.has(turn.id))) continue;
      if (turn.id) seen.add(turn.id);
      const add = (item, role) => {
        const message = codexItem(item, role, options);
        if (!message?.text) return;
        if (data.turn_mapping) {
          message.turn_id = turn.id;
          message.parent_turn_id = turn.parent;
        }
        if (options.includeMetadata) message.timestamp = date(item.created_at ?? item.startedAtMs ?? turn.created_at);
        record.messages.push(message);
      };
      for (const item of array(turn.input_items)) add(item, 'user');
      const output = array(turn.output_items);
      // Worklogs can mirror the final output. Keep distinct progress messages.
      const replies = new Set(output.filter((item) => item?.type === 'message').map((item) => parts(item.content)));
      for (const item of array(turn.worklog?.messages)) {
        if (!replies.has(parts(item?.content))) add(item, 'assistant');
      }
      for (const item of output) add(item, 'assistant');
      if (turn.error?.message) record.messages.push({ role: 'error', text: text(turn.error.message) });
    }
  }

  function local(raw, record, options, onItem) {
    // The same visible message can be recorded as both an event and a
    // response_item. Pair those copies without deleting repeated prompts.
    const unpaired = new Map();
    let invalid = 0;
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch (error) { invalid++; continue; }
      const item = row?.payload;
      if (!item) continue;
      if (row.type === 'session_meta') {
        record.id = text(item.id) || record.id;
        if (options.includeMetadata) record.created_at = date(item.timestamp || row.timestamp) || record.created_at;
      }
      if (row.type === 'turn_context') {
        unpaired.clear();
        if (options.includeMetadata && item.model) record.model = text(item.model);
      }
      let message;
      if (row.type === 'response_item') {
        message = codexItem(item, '', options);
        if (onItem) onItem(item);
      }
      if (row.type === 'event_msg' && !hidden(item)) {
        if (onItem && item.type === 'turn_diff') onItem(item);
        if (item.type === 'user_message') message = { role: 'user', text: text(item.message) };
        if (item.type === 'agent_message') message = { role: 'assistant', text: text(item.message) };
        if (item.type === 'agent_reasoning') message = codexItem(item, 'assistant', options);
        if (options.includeTools && item.type === 'turn_diff') message = { role: 'diff', text: text(item.unified_diff) };
      }
      if (!message?.text) continue;
      if (message.role !== 'tool') {
        const key = message.role + '\n' + message.text;
        const delta = row.type === 'event_msg' ? 1 : -1;
        const count = unpaired.get(key) || 0;
        unpaired.set(key, count + delta);
        if (count * delta < 0) continue;
      }
      if (options.includeMetadata) message.timestamp = date(row.timestamp);
      record.messages.push(message);
    }
    if (invalid) record.warnings.push(t('Skipped {0} malformed JSONL lines.', invalid));
  }

  function normalize(row, data, options, { files, onLocalItem } = {}) {
    const info = data?.task || data;
    const record = {
      source: row.source, id: row.id,
      title: text(info?.title) || row.title || row.id,
      archived: info?.is_archived ?? info?.archived ?? row.archived ?? null,
      messages: [], warnings: []
    };
    if (options.includeMetadata) {
      record.created_at = date(info?.create_time ?? info?.created_at ?? row.created_at);
      record.updated_at = date(info?.update_time ?? info?.updated_at ?? row.updated_at);
      record.model = text(info?.default_model_slug) || text(info?.model) || null;
      if (row.source !== 'local' && !row.cloudThread) {
        record.url = 'https://chatgpt.com/' + (row.source === 'codex' ? 'codex/tasks/' : 'c/') + encodeURIComponent(row.id);
      }
    }
    if (row.source === 'chatgpt') chat(data, record, options);
    else if (row.source === 'codex') cloud(data, record, options);
    else if (row.source === 'local') local(data, record, options, onLocalItem);
    if (!record.messages.length) {
      if (!files?.length) throw new Error(t('No readable messages with these export settings.'));
      record.warnings.push(t('No readable messages with these export settings.'));
    }
    return record;
  }

  function render(record, format) {
    if (format === 'json') {
      return { content: JSON.stringify(record, null, 2), ext: 'json', type: 'application/json' };
    }
    const md = format === 'markdown';
    const labels = {
      user: 'User', assistant: record.source === 'chatgpt' ? 'ChatGPT' : 'Codex',
      summary: 'Thinking summary', tool: 'Tool', diff: 'Diff', error: 'Error'
    };
    const blocks = [(md ? '# ' : '') + record.title];
    const meta = [
      record.created_at && 'Created ' + record.created_at,
      record.updated_at && 'Updated ' + record.updated_at,
      record.model, record.url
    ].filter(Boolean);
    if (meta.length) blocks.push(meta.join(' · '));
    for (const warning of record.warnings) blocks.push((md ? '> ' : '') + warning);
    for (const message of record.messages) {
      const label = labels[message.role];
      let body = message.text;
      if (md && ['tool', 'diff'].includes(message.role)) {
        let ticks = 3;
        for (const [run] of body.matchAll(/`+/g)) ticks = Math.max(ticks, run.length + 1);
        const fence = '`'.repeat(ticks);
        body = fence + (message.role === 'diff' ? 'diff' : '') + '\n' + body + '\n' + fence;
      }
      blocks.push(md ? '## ' + label + '\n\n' + body : label + ': ' + body);
    }
    return { content: blocks.join('\n\n') + '\n', ext: md ? 'md' : 'txt', type: md ? 'text/markdown' : 'text/plain' };
  }

  return { date, normalize, render, hidden, parts, cloudTurns };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = openAITranscripts;
