// Discover files without fetching them. Only explicit file fields and
// user-facing artifacts are eligible, never arbitrary links or raw tool logs.
if (typeof module !== 'undefined' && module.exports) {
  Object.assign(globalThis, require('./utils.js'));
  globalThis.openAITranscripts = require('./openai-transcripts.js');
  globalThis.openAICodeFiles = require('./openai-code.js');
}

var openAIAssets = (function () {
  const text = (value) => typeof value === 'string' ? value : '';
  const array = (value) => Array.isArray(value) ? value : [];

  function documentName(title, type) {
    const name = text(title).trim() || 'Canvas';
    const language = text(type).replace(/^code\//, '').toLowerCase();
    const ext = { js: '.js', ts: '.ts', py: '.py', python3: '.py', react: '.jsx', sh: '.sh', zsh: '.zsh',
      objc: '.m', h: '.h', hpp: '.hpp', cc: '.cc', 'c++17': '.cpp', 'c++20': '.cpp', rs: '.rs', rb: '.rb',
      'c99': '.c', 'c11': '.c', 'c17': '.c', 'swiftui': '.swift', 'mdx': '.mdx', 'diff': '.diff',
      'patch': '.patch', 'tex': '.tex', 'latex': '.tex', 'plain': '.txt' }[language] || getFileExtension(language);
    const suffix = language && !['document', 'email', 'standard'].includes(language) && typeof ext === 'string' ? ext : '.md';
    return /\.[\w]{1,10}$/.test(name) ? name : name + suffix;
  }

  function writingBlocks(message, body, add) {
    const blocks = new Map(Object.entries(message.metadata?.writing_blocks || {}));
    // Metadata holds edits made in the panel after the reply was written.
    const inline = /<WritingBlock\b([^>]*)>([\s\S]*?)<\/WritingBlock>|:::writing\s*\{([^}]*)\}\s*\n([\s\S]*?)\n:::/g;
    for (const match of body.matchAll(inline)) {
      const attrs = match[1] || match[3] || '';
      const attr = (key) => new RegExp('\\b' + key + '=["\']([^"\']*)["\']').exec(attrs)?.[1];
      const id = attr('id') || 'inline-' + match.index;
      const block = blocks.get(id);
      blocks.set(id, {
        title: attr('title') || attr('subject'), variant: attr('variant'), ...block,
        content: typeof block?.content === 'string' ? block.content : match[2] ?? match[4]
      });
    }
    for (const block of blocks.values()) {
      if (typeof block?.content !== 'string') continue;
      const heading = /^#\s+(.+)$/m.exec(block.content)?.[1];
      add({ kind: 'canvas', name: documentName(block.title || block.subject || heading, block.language || block.variant),
        content: block.content });
    }
    for (const ref of array(message.metadata?.content_references)) {
      const widget = ref?.data;
      if (widget?.widget_type === 'writing_block' && typeof widget.content === 'string') {
        add({ kind: 'canvas', name: documentName(widget.subject || ref.title), content: widget.content });
      }
    }
  }

  // Legacy canmore updates use patterns supplied by the conversation.
  // Apply whole rewrites and literal edits only. Never execute a chat regex.
  function edit(previous, operation) {
    const { meta, input, create } = operation;
    const doc = {
      title: meta.title || input?.name || previous?.title, type: meta.textdoc_type || input?.type || previous?.type,
      version: meta.version, content: previous?.content, fidelity: 'reconstructed'
    };
    if (create && typeof input?.content === 'string') return { ...doc, content: input.content };
    let body = previous?.fidelity === 'incomplete' ? undefined : previous?.content;
    if (meta.from_version != null && meta.from_version !== previous?.version) body = undefined;
    const updates = array(input?.updates);
    if (!updates.length) body = undefined;
    for (const change of updates) {
      const pattern = text(change?.pattern);
      if (!pattern || typeof change.replacement !== 'string') { body = undefined; break; }
      if (['.*', '(?s).*', '^.*$', '(?s)^.*$', '[\\s\\S]*', '^[\\s\\S]*$'].includes(pattern)) {
        body = change.replacement;
      } else if (body !== undefined && !/[.*+?^$(){}|[\]\\]/.test(pattern) && body.includes(pattern)) {
        // Bound growth even on a malicious offline export.
        let count = 1;
        if (change.multiple) {
          let at = body.indexOf(pattern);
          while ((at = body.indexOf(pattern, at + pattern.length)) !== -1) count++;
        }
        if (body.length + count * (change.replacement.length - pattern.length) > 16 * 1024 * 1024) {
          body = undefined;
          break;
        }
        body = change.multiple ? body.replaceAll(pattern, () => change.replacement) : body.replace(pattern, () => change.replacement);
      } else body = undefined;
    }
    if (body === undefined) doc.fidelity = 'incomplete';
    else doc.content = body;
    return doc;
  }

  function canvases(nodes, add) {
    const replies = new Map();
    for (const node of nodes.values()) {
      const message = node?.message;
      if (message?.author?.role === 'tool' && message.metadata?.canvas) replies.set(node.parent, message.metadata.canvas);
    }
    const operations = new Map();
    for (const [id, node] of nodes) {
      const message = node?.message;
      if (openAITranscripts.hidden(message) || message.author?.role !== 'assistant' ||
          !['canmore.create_textdoc', 'canmore.update_textdoc'].includes(message.recipient)) continue;
      const meta = replies.get(id) || message.metadata?.canvas || {};
      if (meta.is_failure) continue;
      let input;
      try { input = JSON.parse(openAITranscripts.parts(message.content)); } catch (error) { /* incomplete */ }
      operations.set(id, { meta, input, key: meta.textdoc_id || input?.textdoc_id,
        create: message.recipient === 'canmore.create_textdoc' });
    }

    // Derive each version from its own ancestors. Edits on a sibling
    // branch must not overwrite it. Keep each final, distinct version.
    for (const [id, operation] of operations) {
      if (operation.create) continue;
      const visited = new Set([id]);
      for (let parent = nodes.get(id).parent; parent && !visited.has(parent); parent = nodes.get(parent)?.parent) {
        visited.add(parent);
        const earlier = operations.get(parent);
        if (earlier && (!operation.key || !earlier.key || earlier.key === operation.key)) {
          operation.previous = earlier;
          earlier.superseded = true;
          break;
        }
      }
    }
    for (const operation of operations.values()) {
      if (operation.superseded) continue;
      const chain = [];
      const visited = new Set();
      for (let step = operation; step && !visited.has(step); step = step.previous) {
        visited.add(step);
        chain.push(step);
      }
      const doc = chain.reverse().reduce(edit, null);
      add({ kind: 'canvas', name: documentName(doc.title, doc.type), content: doc.content, fidelity: doc.fidelity });
    }
  }

  function snippets(body, add) {
    const code = /^ {0,3}(\x60{3,}|~{3,})[ \t]*([^\r\n]*)\r?\n([\s\S]*?)\r?\n {0,3}\1[ \t]*\r?$|<CodeBlock\b([^>]*)>([\s\S]*?)<\/CodeBlock>/gm;
    for (const match of body.matchAll(code)) {
      const attrs = match[2] || match[4] || '';
      const lang = /\blanguage=\{?["']([^"']+)/i.exec(attrs)?.[1] || /^\.?([\w+#.-]+)/.exec(attrs)?.[1];
      const title = /\b(?:file(?:name)?|title)=\{?(?:["']([^"']+)["']|([^\s}]+))/i.exec(attrs);
      const named = title?.[1] || title?.[2] || (/^[\w-]+\.\w+$/.test(lang) ? lang : '');
      if (!lang && !named) continue;
      add({ kind: 'code', name: documentName(named || 'Code', lang), content: match[3] ?? match[5], fidelity: 'snippet' });
    }
  }

  // The CLI can embed user images and image generation results in a
  // rollout. Keep only those bytes. Never resolve file paths or URLs.
  function embeddedImages(item, files) {
    const role = item.role || item.author?.role;
    if (openAITranscripts.hidden(item) || ['system', 'developer'].includes(role)) return;
    if (['image_generation_call', 'imageGeneration'].includes(item.type) && text(item.result)) {
      const ext = /^\/9j\//.test(item.result) ? 'jpg' : /^UklGR/.test(item.result) ? 'webp' : 'png';
      files.push({ kind: 'generated', name: 'Image.' + ext, encoded: item.result });
    }
    if (item.type !== 'userMessage' && (item.type !== 'message' || !['user', 'assistant'].includes(role))) return;
    for (const part of array(item.content)) {
      if (!['input_image', 'image'].includes(part?.type)) continue;
      const image = /^data:image\/(png|jpeg|gif|webp);base64,(.+)$/i.exec(text(part.image_url || part.url));
      if (image) files.push({ kind: 'upload', name: 'Image.' + image[1], encoded: image[2] });
    }
  }

  function collect(row, data, options = {}) {
    const files = [];
    const seen = new Map();
    const linkedPaths = new Set();
    const aliases = new Map();
    function add(file) {
      // Structured attachments are read before links in the same answer.
      // A known ID can resolve that precise link even if the sandbox expired.
      // Keep separate versions in other messages and distinct stored IDs.
      const prior = file.id && seen.get(file.id);
      if (file.sandboxPath && file.messageId && (!prior || file.messageId === prior.messageId)) {
        const path = file.messageId + ':' + file.sandboxPath;
        if (!file.id && linkedPaths.has(path)) return;
        linkedPaths.add(path);
      }
      if (prior) {
        // A message part can repeat the attachment with a better path.
        // Don't borrow paths from another turn, even with the same name.
        if (!prior.sandboxPath && file.sandboxPath && file.messageId === prior.messageId) {
          prior.sandboxPath = file.sandboxPath;
          prior.storedFirst = file.storedFirst;
        }
        if (!prior.name) prior.name = file.name;
        if (!prior.libraryId) prior.libraryId = file.libraryId;
        if (prior.sizeBytes == null) prior.sizeBytes = file.sizeBytes;
        return;
      }
      if (file.id) seen.set(file.id, file);
      files.push(file);
    }

    const nativeId = (value) => typeof value === 'string' && /^(?:file[-_]|libfile_)[\w-]+$/.test(value);
    const shortId = (value) => typeof value === 'string' && /^[a-f0-9]{15}$/i.test(value);
    const pointerId = (value) => /^(?:sediment|file-service):\/\/([\w-]+)(?:[?#].*)?$/.exec(text(value))?.[1];
    function descriptorIds(file) {
      return [text(file.file_id), text(file.fileId), pointerId(file.asset_pointer), pointerId(file.pointer),
        text(file.id), text(file.library_file_id), text(file.library_id)];
    }
    function fileTargets(ids) {
      // A file and its Library ID can describe one object.
      const native = ids.filter(nativeId);
      const stored = native.filter((id) => !id.startsWith('libfile_'));
      return stored.length ? stored : native;
    }
    function fileReference(file) {
      return file && (file.file_id || file.fileId || file.library_file_id || file.library_id ||
        file.asset_pointer || pointerId(file.pointer) || nativeId(file.id) || file.sandbox_path);
    }
    function rememberAlias(alias, id) {
      if (!shortId(alias) || !nativeId(id)) return;
      // Keep ambiguous aliases unresolved. These associations are valid
      // only inside this conversation and come from one file descriptor.
      aliases.set(alias, aliases.has(alias) && aliases.get(alias) !== id ? null : id);
    }
    function stored(file, kind, context) {
      if (!file) return;
      const libraryId = text(file.library_file_id) || text(file.library_id);
      // Some references carry a short citation or widget ID together with
      // a real file pointer. Prefer the latter. Never invent an ID prefix.
      const ids = descriptorIds(file);
      const targets = fileTargets(ids);
      const id = targets[0] || ids.find(Boolean);
      for (const alias of ids.filter(shortId)) {
        for (const target of targets) rememberAlias(alias, target);
      }
      const extracted = text(file.extracted_text) || text(file.extracted_content);
      let path = text(file.sandbox_path);
      let name = text(file.name) || text(file.file_name) || text(file.filename) || text(file.fileName);
      let storedFirst = false;
      if (kind === 'generated' && context.messageId) {
        // Generated images can carry a storage key as their filename. The
        // interpreter needs only the sandbox suffix and the owning message.
        const storage = /^user-[\w-]+\/[a-f0-9]{32}(\/mnt\/data\/.+)$/i.exec(name);
        if (storage) name = storage[1].split('/').pop();
        if (!path) {
          path = [file.url, file.file_path, file.path].find((v) => /^(?:sandbox:)?\/mnt\/data\//.test(text(v))) || '';
          if (!path && storage && !/[\\\x00-\x1f]/.test(storage[1]) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(storage[1])) {
            path = storage[1];
            storedFirst = true;
          }
        }
        if (path.startsWith('sandbox:/mnt/data/')) {
          path = path.slice('sandbox:'.length);
          try { path = decodeURIComponent(path); } catch (error) { /* keep literal percent signs */ }
        }
      }
      name ||= path.split('/').pop();
      if (id || name || file.asset_pointer || path) add({ kind, id, name, libraryId, extracted, sandboxPath: path, storedFirst,
        sizeBytes: file.file_size_bytes ?? file.size_bytes ?? (file.size > 0 ? file.size : undefined),
        mime: file.mime_type || file.mimeType, ...context });
      return id;
    }

    function attachments(item, role, context) {
      const kind = role === 'user' ? 'upload' : 'generated';
      for (const file of [...array(item.metadata?.attachments), ...array(item.metadata?.files), ...array(item.attachments), ...array(item.files)]) {
        stored(file, kind, context);
      }
      for (const file of array(item.metadata?.generated_files)) stored(file, 'generated', context);
      for (const file of array(item.metadata?.content_references)) {
        // A nested file descriptor may be the only place with a usable
        // ID. Keep the outer path and title for that same reference.
        if (!file) continue;
        const nested = [file.data, file.file, file.data?.file].filter(fileReference);
        if (nested.length) {
          const ids = [file, ...nested].map(descriptorIds);
          const targets = new Set(ids.flatMap(fileTargets));
          for (const alias of ids.flat().filter(shortId)) {
            for (const id of targets) rememberAlias(alias, id);
          }
          // Never assign the outer filename or sandbox path to one of
          // several competing files, even when they share a citation.
          if (targets.size === 1) {
            const [id] = targets;
            const descriptor = nested.reduce((outer, inner) => ({ ...outer, ...inner }), file);
            stored({ ...descriptor, file_id: id }, kind, context);
            continue;
          }
        }
        if (fileReference(file)) stored(file, kind, context);
        for (const part of nested) stored(part, kind, context);
      }
      const parts = array(item.content?.parts || item.content);
      for (const part of [...parts, item.content]) {
        if (fileReference(part)) stored(part, kind, context);
        if (fileReference(part?.audio_asset_pointer)) stored(part.audio_asset_pointer, kind, context);
      }
    }

    if (row.source === 'project') {
      const info = data.gizmo || data;
      if (text(info.instructions)) add({ kind: 'instructions', name: 'instructions.md', content: info.instructions });
      for (const file of [...array(data.files), ...array(info.files), ...array(info.knowledge_files)]) {
        stored(file.file || file, 'project', { projectId: row.id });
      }
    } else if (row.source === 'file') {
      add({ kind: row.image ? 'image' : 'library', name: row.image ? '' : row.title,
        id: row.id, libraryId: row.libraryId, conversationId: row.conversationId, mime: row.mime, sizeBytes: row.sizeBytes });
    } else if (row.source === 'chatgpt') {
      const nodes = new Map(Object.entries(data?.mapping || {}));
      for (const [id, node] of nodes) {
        const message = node?.message;
        const role = message?.author?.role;
        if (openAITranscripts.hidden(message) || !['user', 'assistant', 'tool'].includes(role)) continue;
        const context = { conversationId: row.id, messageId: message.id || id, projectId: row.project?.id };
        attachments(message, role, context);
        if (options.includeSnippets && role === 'assistant' && message.content?.content_type === 'code' &&
            (message.recipient === 'python' || message.content.language && (!message.recipient || message.recipient === 'all'))) {
          const language = message.recipient === 'python' ? 'python' : message.content.language;
          const content = openAITranscripts.parts(message.content);
          if (content) add({ kind: 'code', name: documentName('Code', language), content, fidelity: 'snippet' });
        }
        if (role === 'user' && options.includeSnippets) snippets(openAITranscripts.parts(message.content), add);
        if (role !== 'assistant' || (message.recipient && message.recipient !== 'all') ||
            !['text', 'multimodal_text'].includes(message.content?.content_type)) continue;
        const body = openAITranscripts.parts(message.content);
        writingBlocks(message, body, add);
        if (options.includeSnippets !== false) snippets(body, add);
        const links = /sandbox:(\/mnt\/data\/(?:[^()\n<>]|\([^()\n]*\))+?)(?=\)|>|["'\n]|$)/g;
        for (const match of body.matchAll(links)) {
          let path = match[1].trim();
          try { path = decodeURIComponent(path); } catch (error) { /* keep literal percent signs */ }
          add({ kind: 'sandbox', name: path.split('/').pop(), ...context, sandboxPath: path });
        }
      }
      canvases(nodes, add);
    } else if (row.source === 'codex') {
      const turns = [...openAITranscripts.cloudTurns(data, true, [])];
      const current = data.current_diff_task_turn;
      if (current && !turns.some((turn) => turn === current || (current.id && turn.id === current.id))) turns.push(current);
      for (const turn of turns) {
        if (options.includeCode) codexChanges(turn, files);
        // A worklog can mirror a completed output item. Replaying the
        // same edit twice would invalidate an otherwise complete file.
        const changes = new Map();
        for (const item of [...array(turn.input_items), ...array(turn.output_items), ...array(turn.worklog?.messages)]) {
          if (openAITranscripts.hidden(item) || ['developer', 'system'].includes(item.role || item.author?.role)) continue;
          embeddedImages(item, files);
          if (options.includeCode && item.type === 'fileChange' && item.status === 'completed' && text(item.id)) {
            const prior = changes.get(item.id);
            if (prior && JSON.stringify(prior) === JSON.stringify(item.changes)) continue;
            changes.set(item.id, item.changes);
          }
          if (options.includeCode) codexChanges(item, files);
          if (!item.type || ['message', 'userMessage', 'agentMessage'].includes(item.type)) {
            attachments(item, item.type === 'userMessage' ? 'user' : item.role, {});
          }
          if (['file', 'input_file', 'output_file'].includes(item.type)) stored(item, 'generated', {});
        }
      }
    }
    // A bare citation can precede the descriptor with its actual ID. The
    // native attachment is already in files, so fetch and count it once.
    return files.filter((file) => !(file.kind === 'generated' && !file.name && !file.sandboxPath &&
      !file.extracted && aliases.get(file.id) && seen.has(aliases.get(file.id))));
  }

  function codexChanges(item, files) {
    if (openAITranscripts.hidden(item) || ['system', 'developer'].includes(item.role || item.author?.role)) return;
    if (item.type === 'fileChange' && item.status === 'completed') {
      for (const change of array(item.changes)) {
        const path = text(change?.path);
        const type = change?.kind?.type;
        if (!path || !['add', 'update', 'delete'].includes(type) || typeof change.diff !== 'string') continue;
        const display = (value) => /^(?:[a-z]:)?[\\/]/i.test(value) ? value.split(/[\\/]/).pop() : value;
        const move = text(change.kind.movePath) || text(change.kind.move_path);
        const stored = { path: display(path), type, diff: change.diff };
        if (move) stored.move = display(move);
        files.push({ kind: 'diff', name: 'Changes.json', content: JSON.stringify(stored, null, 2),
          change: { path, type, diff: change.diff, move } });
      }
    }
    const diff = text(item.unified_diff) || text(item.diff) || text(item.output_diff?.diff) || text(item.output_diff);
    if (diff) files.push({ kind: 'diff', name: 'Changes.diff', content: diff });
    if (item.name !== 'apply_patch') return;
    let patch = text(item.input) || text(item.arguments);
    if (patch.startsWith('{')) {
      try { patch = text(JSON.parse(patch).patch); } catch (error) { return; }
    }
    if (patch.startsWith('*** Begin Patch')) files.push({ kind: 'diff', name: 'Changes.patch', content: patch });
  }

  function codexFiles(record, files, options) {
    for (const message of record.messages) {
      if (message.role === 'diff' && !options.includeCode) files.push({ kind: 'diff', name: 'Changes.diff', content: message.text });
      if (['user', 'assistant'].includes(message.role) && options.includeSnippets !== false) snippets(message.text, (file) => files.push(file));
      if (!options.includeCode && message.role === 'tool' && message.text.startsWith('apply_patch\n*** Begin Patch')) {
        files.push({ kind: 'diff', name: 'Changes.patch', content: message.text.slice('apply_patch\n'.length) });
      }
    }
  }

  return { collect, codexFiles, codexChanges, embeddedImages };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = openAIAssets;
