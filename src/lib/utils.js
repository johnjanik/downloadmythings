// Conversion, artifact, model, backup and diagnostics helpers shared by every
// page and by the content script.
//
// Plain script, no modules: only function declarations and `var` at the top
// level, so the file can be injected into a tab more than once.

if (typeof module !== 'undefined' && module.exports && typeof t === 'undefined') {
  Object.assign(globalThis, require('./i18n.js'));
}

// Helper function to reconstruct the current branch from the message tree
function getCurrentBranch(data) {
  if (!data.chat_messages || !data.current_leaf_message_uuid) {
    return [];
  }
  
  // Create a map of UUID to message for quick lookup
  const messageMap = new Map();
  data.chat_messages.forEach(msg => {
    messageMap.set(msg.uuid, msg);
  });
  
  // Trace back from the current leaf to the root
  const branch = [];
  let currentUuid = data.current_leaf_message_uuid;
  
  while (currentUuid && messageMap.has(currentUuid)) {
    const message = messageMap.get(currentUuid);
    branch.unshift(message); // Add to beginning to maintain order
    currentUuid = message.parent_message_uuid;
    
    // Stop if we hit the root (parent UUID that doesn't exist in our messages)
    if (!messageMap.has(currentUuid)) {
      break;
    }
  }
  
  return branch;
}

// Convert to markdown format
function convertToMarkdown(data, includeMetadata, conversationId = null, includeArtifacts = true, includeThinking = true) {
  console.log('🔧 convertToMarkdown - conversationId:', conversationId, 'includeArtifacts:', includeArtifacts, 'includeThinking:', includeThinking);
  let markdown = `# ${data.name || 'Untitled Conversation'}\n\n`;

  if (includeMetadata) {
    markdown += `**Created:** ${new Date(data.created_at).toLocaleString()}\n`;
    markdown += `**Updated:** ${new Date(data.updated_at).toLocaleString()}\n`;
    markdown += `**Exported:** ${new Date().toLocaleString()}\n`;
    markdown += `**Model:** ${data.model}\n`;
    if (conversationId) {
      markdown += `**Link:** [https://claude.ai/chat/${conversationId}](https://claude.ai/chat/${conversationId})\n`;
    }
    if (data.truncated !== undefined) {
      markdown += `**Truncated:** ${data.truncated}\n`;
    }
    markdown += `\n---\n\n`;
  }

  // Get only the current branch messages
  const branchMessages = getCurrentBranch(data);

  for (const message of branchMessages) {
    const sender = message.sender === 'human' ? '## User' : '## Claude';
    markdown += `${sender}\n`;

    if (includeMetadata && message.created_at) {
      markdown += `**${new Date(message.created_at).toISOString()}**\n`;
    }
    markdown += `\n`;

    // Extract artifacts from the entire message (handles both old and new formats)
    const messageArtifacts = includeArtifacts ? extractArtifactsFromMessage(message) : [];
    if (messageArtifacts.length > 0) {
      console.log('📦 Found', messageArtifacts.length, 'artifact(s) in message:', messageArtifacts.map(a => a.title));
    }

    // Render message text (excluding tool_use and artifact tags)
    if (message.content) {
      for (const content of message.content) {
        // Handle thinking blocks (extended thinking)
        if (content.type === 'thinking' && content.thinking && includeThinking) {
          markdown += `### Thinking\n\`\`\`\`\n${content.thinking}\n\`\`\`\`\n\n`;
        }
        // Handle regular text content (skip tool_use, we handle artifacts separately)
        else if (content.type === 'text' && content.text) {
          // Remove old-format artifact tags from text
          let textWithoutArtifacts = content.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
          if (textWithoutArtifacts) {
            markdown += `${textWithoutArtifacts}\n\n`;
          }
        }
      }
    } else if (message.text) {
      // Handle old format - remove artifact tags from text
      let textWithoutArtifacts = message.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
      if (textWithoutArtifacts) {
        markdown += `${textWithoutArtifacts}\n\n`;
      }
    }

    // Handle attachments (file uploads and pasted content)
    if (message.attachments && message.attachments.length > 0) {
      for (const attachment of message.attachments) {
        if (attachment.file_name) {
          // File attachment — show file metadata + extracted content if present
          let header = `### Attachment: ${attachment.file_name}`;
          const meta = [];
          if (attachment.file_size) {
            meta.push(`${(attachment.file_size / 1024).toFixed(1)} KB`);
          }
          if (attachment.file_type) {
            meta.push(attachment.file_type);
          }
          if (meta.length > 0) {
            header += ` _(${meta.join(', ')})_`;
          }
          markdown += `${header}\n`;
          if (attachment.extracted_content) {
            markdown += `\`\`\`\`\n${attachment.extracted_content}\n\`\`\`\`\n\n`;
          } else {
            markdown += `\n`;
          }
        } else if (attachment.extracted_content) {
          // Pasted content (no file_name) — legacy label
          markdown += `### Pasted\n\`\`\`\`\n${attachment.extracted_content}\n\`\`\`\`\n\n`;
        }
      }
    }

    // Render all artifacts found in the message
    for (const artifact of messageArtifacts) {
      markdown += `#### 📦 Artifact: ${artifact.title}\n`;
      markdown += `**Type:** ${artifact.type} | **Language:** ${artifact.language}\n\n`;

      if (artifact.type === 'code' || isProgrammingLanguage(artifact.language)) {
        markdown += `\`\`\`${artifact.language}\n${artifact.content}\n\`\`\`\n\n`;
      } else {
        markdown += `${artifact.content}\n\n`;
      }
    }
  }

  return markdown;
}

// Convert to plain text
function convertToText(data, includeMetadata, includeArtifacts = true, includeThinking = true) {
  let text = '';

  // Add metadata header if requested
  if (includeMetadata) {
    text += `${data.name || 'Untitled Conversation'}\n`;
    text += `Created: ${new Date(data.created_at).toLocaleString()}\n`;
    text += `Updated: ${new Date(data.updated_at).toLocaleString()}\n`;
    text += `Model: ${data.model}\n\n`;
    text += '---\n\n';
  }

  // Get only the current branch messages
  const branchMessages = getCurrentBranch(data);

  branchMessages.forEach((message) => {
    // Extract artifacts from the entire message (handles both old and new formats)
    const artifacts = includeArtifacts ? extractArtifactsFromMessage(message) : [];

    // Get the message text (excluding artifacts)
    let messageText = '';
    let thinkingText = '';
    if (message.content) {
      for (const content of message.content) {
        // Handle thinking blocks
        if (content.type === 'thinking' && content.thinking && includeThinking) {
          const summary = content.summaries && content.summaries.length > 0
            ? content.summaries[content.summaries.length - 1].summary
            : 'Thought process';
          thinkingText += `[Thinking: ${summary}]\n${content.thinking}\n[End Thinking]\n\n`;
        }
        // Only include text content, skip tool_use
        else if (content.type === 'text' && content.text) {
          // Remove old-format artifact tags
          messageText += content.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim() + ' ';
        }
      }
    } else if (message.text) {
      // Handle old format - remove artifact tags
      messageText = message.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
    }

    messageText = messageText.trim();

    // Use full label for all messages
    let senderLabel;
    if (message.sender === 'human') {
      senderLabel = 'User';
    } else {
      senderLabel = 'Claude';
    }

    // Add thinking text if present
    if (thinkingText) {
      text += thinkingText;
    }

    text += `${senderLabel}: ${messageText}\n`;

    // Add artifacts if present
    if (artifacts.length > 0) {
      for (const artifact of artifacts) {
        text += `\n[Artifact: ${artifact.title} (${artifact.language})]\n`;
        text += `${artifact.content}\n`;
        text += `[End Artifact]\n`;
      }
    }

    // Add pasted content if present
    if (message.attachments && message.attachments.length > 0) {
      for (const attachment of message.attachments) {
        if (attachment.extracted_content) {
          const size = attachment.file_size ? ` (${attachment.file_size} bytes)` : '';
          text += `\n[Pasted content${size}]\n`;
          text += `${attachment.extracted_content}\n`;
          text += `[End Pasted content]\n`;
        }
      }
    }

    text += `\n`;
  });

  return text.trim();
}

// Download file utility
function downloadFile(content, filename, type = 'application/json') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoking synchronously can cancel the download in Firefox
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Make a conversation title safe to use as a file or folder name
function sanitizeFilename(name) {
  const safe = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 150);
  return safe || 'Untitled';
}

// Return a name not already in `used` (and add it), suffixing " (2)", " (3)", ... on collision.
// `ext` may be empty for folder names. Comparison is case-insensitive (Windows/macOS filesystems).
function uniqueFilename(base, ext, used) {
  const suffix = ext ? `.${ext}` : '';
  let name = `${base}${suffix}`;
  for (let n = 2; used.has(name.toLowerCase()); n++) {
    name = `${base} (${n})${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

// ============================================================================
// Artifact Extraction Functions
// ============================================================================

// Extract artifacts from message content (supports both old and new formats)
function extractArtifactsFromMessage(message) {
  const artifacts = [];

  // Check if message has content array (new format)
  if (message.content && Array.isArray(message.content)) {
    for (const content of message.content) {
      // NEW FORMAT: tool_use with display_content.
      // Allowlist real file/artifact producers:
      //   - `artifacts` — legacy artifacts tool (still used when
      //     `enabled_artifacts_attachments` is true)
      //   - `create_file` — skills-runner MCP tool that replaced artifacts
      //     when `enabled_artifacts_attachments` is false. Same json_block
      //     display_content shape (language / code / filename).
      // bash, web_search, repl, view, list_directory, etc. are filtered out.
      if (content.type === 'tool_use' &&
          (content.name === 'artifacts' || content.name === 'create_file') &&
          content.display_content) {
        const displayContent = content.display_content;

        // Check for code_block format (newer artifact format)
        if (displayContent.type === 'code_block' && displayContent.code) {
          const language = displayContent.language || 'txt';
          const code = displayContent.code || '';
          const filename = displayContent.filename || 'artifact';

          // Extract title from filename (remove path and extension)
          const title = filename.split('/').pop().replace(/\.[^.]+$/, '');

          artifacts.push({
            title: title || 'Untitled',
            language: language,
            type: isProgrammingLanguage(language) ? 'code' : 'document',
            identifier: null,
            content: code.trim(),
          });
        }
        // Check for json_block format (older artifact format)
        else if (displayContent.type === 'json_block' && displayContent.json_block) {
          try {
            const artifactData = JSON.parse(displayContent.json_block);

            // Only treat as artifact if it has a filename (real artifacts, not tool uses like bash)
            if (artifactData.filename) {
              // Extract artifact details
              const language = artifactData.language || 'txt';
              const code = artifactData.code || '';
              const filename = artifactData.filename;

              // Extract title from filename (remove path and extension)
              const title = filename.split('/').pop().replace(/\.[^.]+$/, '');

              artifacts.push({
                title: title || 'Untitled',
                language: language,
                type: isProgrammingLanguage(language) ? 'code' : 'document',
                identifier: null,
                content: code.trim(),
              });
            }
          } catch (e) {
            // JSON parse failed, skip this artifact
            console.warn('Failed to parse artifact json_block:', e);
          }
        }
      }

      // OLD FORMAT: Check text content for <antArtifact> tags
      if (content.text) {
        const textArtifacts = extractArtifactsFromText(content.text);
        artifacts.push(...textArtifacts);
      }
    }
  }

  // Fallback: Check message.text directly (older format)
  if (message.text) {
    const textArtifacts = extractArtifactsFromText(message.text);
    artifacts.push(...textArtifacts);
  }

  return artifacts;
}

// Extract artifacts from text using regex (OLD FORMAT: <antArtifact> tags)
function extractArtifactsFromText(text) {
  const artifactRegex = /<antArtifact[^>]*>([\s\S]*?)<\/antArtifact>/g;
  const artifacts = [];
  let match;

  while ((match = artifactRegex.exec(text)) !== null) {
    const fullTag = match[0];
    const content = match[1];

    // Extract attributes - handle both old and new formats
    const titleMatch = fullTag.match(/title="([^"]*)"/);
    const typeMatch = fullTag.match(/type="([^"]*)"/);
    const languageMatch = fullTag.match(/language="([^"]*)"/);
    const identifierMatch = fullTag.match(/identifier="([^"]*)"/);

    // Determine the artifact type and language
    let artifactType = 'text';
    let language = 'txt';

    if (typeMatch) {
      const type = typeMatch[1];
      // Map type to language/format
      if (type === 'text/html') {
        language = 'html';
        artifactType = 'code';
      } else if (type === 'text/markdown') {
        language = 'markdown';
        artifactType = 'document';
      } else if (type === 'application/vnd.ant.code') {
        language = languageMatch ? languageMatch[1] : 'txt';
        artifactType = 'code';
      } else if (type === 'text/css') {
        language = 'css';
        artifactType = 'code';
      } else if (type === 'application/vnd.ant.mermaid') {
        language = 'mermaid';
        artifactType = 'document';
      } else if (type === 'application/vnd.ant.react') {
        language = 'jsx';
        artifactType = 'code';
      } else if (type === 'image/svg+xml') {
        language = 'svg';
        artifactType = 'code';
      }
    } else if (languageMatch) {
      // Old format - just language attribute
      language = languageMatch[1];
      artifactType = 'code';
    }

    artifacts.push({
      title: titleMatch ? titleMatch[1] : 'Untitled',
      language: language,
      type: artifactType,
      identifier: identifierMatch ? identifierMatch[1] : null,
      content: content.trim(),
    });
  }

  return artifacts;
}

// Legacy function name for backward compatibility
function extractArtifacts(text) {
  return extractArtifactsFromText(text);
}

// Get file extension from language
function getFileExtension(language) {
  const languageToExt = {
    javascript: '.js',
    html: '.html',
    css: '.css',
    python: '.py',
    java: '.java',
    c: '.c',
    cpp: '.cpp',
    'c++': '.cpp',
    ruby: '.rb',
    php: '.php',
    swift: '.swift',
    go: '.go',
    rust: '.rs',
    typescript: '.ts',
    tsx: '.tsx',
    jsx: '.jsx',
    shell: '.sh',
    bash: '.sh',
    sql: '.sql',
    kotlin: '.kt',
    scala: '.scala',
    r: '.r',
    matlab: '.m',
    json: '.json',
    xml: '.xml',
    yaml: '.yaml',
    yml: '.yml',
    markdown: '.md',
    md: '.md',
    text: '.txt',
    txt: '.txt',
    latex: '.tex',
    tex: '.tex',
    bibtex: '.bib',
    bib: '.bib',
    mermaid: '.mmd',
    svg: '.svg',
    csv: '.csv',
    toml: '.toml',
    ini: '.ini',
    perl: '.pl',
    lua: '.lua',
    dart: '.dart',
    elixir: '.ex',
    erlang: '.erl',
    haskell: '.hs',
    clojure: '.clj',
    fsharp: '.fs',
    'f#': '.fs',
    'c#': '.cs',
    csharp: '.cs',
    'objective-c': '.m',
    ocaml: '.ml',
    scheme: '.scm',
    lisp: '.lisp',
    fortran: '.f90',
    assembly: '.asm',
    asm: '.asm',
    scss: '.scss',
    sass: '.sass',
    less: '.less',
    stylus: '.styl',
    dockerfile: '.dockerfile',
    makefile: '.mk',
    gradle: '.gradle',
    groovy: '.groovy',
  };
  return languageToExt[language.toLowerCase()] || '.txt';
}

// Check if a language is a programming language (should be saved in original format only)
function isProgrammingLanguage(language) {
  const programmingLanguages = [
    'javascript', 'typescript', 'python', 'java', 'c', 'cpp', 'c++', 'ruby', 'php',
    'swift', 'go', 'rust', 'jsx', 'tsx', 'shell', 'bash', 'sql', 'kotlin', 'scala',
    'r', 'perl', 'lua', 'dart', 'elixir', 'erlang', 'haskell', 'clojure', 'fsharp',
    'f#', 'c#', 'csharp', 'objective-c', 'ocaml', 'scheme', 'lisp', 'fortran',
    'assembly', 'asm', 'groovy', 'html', 'css', 'scss', 'sass', 'less', 'stylus'
  ];
  return programmingLanguages.includes(language.toLowerCase());
}

// Convert artifact content and filename based on selected format
function convertArtifactFormat(content, language, baseFilename, format) {
  // Get original extension
  const originalExtension = getFileExtension(language);

  // Keep code files and non-markdown files in original format
  if (isProgrammingLanguage(language) || originalExtension !== '.md') {
    return {
      filename: `${baseFilename}${originalExtension}`,
      content: content
    };
  }

  // For markdown documents, convert based on selected format
  switch (format) {
    case 'markdown':
    case 'original':
      // Keep as markdown
      return {
        filename: `${baseFilename}.md`,
        content: content
      };

    case 'text':
      // Convert to plain text (remove markdown formatting)
      let plainText = content;

      // Remove code blocks
      plainText = plainText.replace(/```[\s\S]*?```/g, (match) => {
        // Extract just the code content without backticks and language
        return match.replace(/```\w*\n?/, '').replace(/\n?```$/, '');
      });

      // Remove inline code
      plainText = plainText.replace(/`([^`]+)`/g, '$1');

      // Remove bold/italic
      plainText = plainText.replace(/\*\*([^*]+)\*\*/g, '$1');
      plainText = plainText.replace(/\*([^*]+)\*/g, '$1');
      plainText = plainText.replace(/__([^_]+)__/g, '$1');
      plainText = plainText.replace(/_([^_]+)_/g, '$1');

      // Remove headers (replace with just the text)
      plainText = plainText.replace(/^#{1,6}\s+(.+)$/gm, '$1');

      // Remove links but keep text
      plainText = plainText.replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1');

      // Remove images
      plainText = plainText.replace(/!\[([^\]]*)\]\([^\)]+\)/g, '');

      // Remove horizontal rules
      plainText = plainText.replace(/^[-*_]{3,}$/gm, '');

      // Clean up excessive newlines
      plainText = plainText.replace(/\n{3,}/g, '\n\n');

      return {
        filename: `${baseFilename}.txt`,
        content: plainText.trim()
      };

    case 'json':
      // Convert to JSON format
      const jsonData = {
        title: baseFilename,
        language: language,
        content: content,
        format: 'markdown'
      };

      return {
        filename: `${baseFilename}.json`,
        content: JSON.stringify(jsonData, null, 2)
      };

    default:
      // Default to original format
      return {
        filename: `${baseFilename}${originalExtension}`,
        content: content
      };
  }
}

// ============================================================================
// Everything a conversation produced as files
// ============================================================================
//
// A conversation can hold three kinds of file:
//   - artifacts written inline as <antArtifact> tags (older chats)
//   - artifacts made with the `artifacts` tool: created, then changed by
//     "update" (replace one passage) and "rewrite" (replace everything)
//   - files Claude made in its sandbox with its file tools (create_file,
//     str_replace, ...), some of which it hands over from
//     /mnt/user-data/outputs/
//
// The functions here read all three out of the conversation itself, on every
// branch, and give each artifact and file its final content. Bytes that exist
// only in the sandbox (a .docx built by a script, say) are fetched separately:
// see attachSandboxFiles in files.js.

var DMT_SANDBOX_OUTPUTS = '/mnt/user-data/outputs/';

// "application/vnd.ant.code" + "python" -> { language: 'python', type: 'code' }
function artifactKind(mimeType, language) {
  switch (mimeType) {
    case 'text/html': return { language: 'html', type: 'code' };
    case 'text/markdown': return { language: 'markdown', type: 'document' };
    case 'text/css': return { language: 'css', type: 'code' };
    case 'application/vnd.ant.mermaid': return { language: 'mermaid', type: 'document' };
    case 'application/vnd.ant.react': return { language: 'jsx', type: 'code' };
    case 'image/svg+xml': return { language: 'svg', type: 'code' };
    case 'application/vnd.ant.code': return { language: language || 'txt', type: 'code' };
    default:
      if (language) return { language, type: isProgrammingLanguage(language) ? 'code' : 'document' };
      return { language: 'txt', type: 'document' };
  }
}

// What a tool call shows in the chat, when claude.ai attaches it: { filename, language, code }
function toolDisplayContent(block) {
  const display = block && block.display_content;
  if (!display) return null;
  if (display.type === 'code_block' && typeof display.code === 'string') {
    return { filename: display.filename || '', language: display.language || '', code: display.code };
  }
  if (display.type === 'json_block' && typeof display.json_block === 'string') {
    try {
      const parsed = JSON.parse(display.json_block);
      if (parsed && typeof parsed.code === 'string') {
        return { filename: parsed.filename || '', language: parsed.language || '', code: parsed.code };
      }
    } catch (error) {
      // not JSON after all
    }
  }
  return null;
}

// Paths under /mnt/user-data/outputs/ named anywhere in a piece of text,
// including "computer:///mnt/..." links
function sandboxOutputPaths(text) {
  const paths = [];
  const pattern = /\/mnt\/user-data\/outputs\/[^\s"'`<>()\[\]{}|\\]+/g;
  let match;
  while ((match = pattern.exec(String(text || ''))) !== null) {
    let path = match[0].replace(/[.,;:!?]+$/, '');
    try {
      path = decodeURIComponent(path);
    } catch (error) {
      // a literal % in a file name
    }
    if (path.length > DMT_SANDBOX_OUTPUTS.length && !path.endsWith('/')) paths.push(path);
  }
  return paths;
}

function emptyArtifactState() {
  return { artifacts: new Map(), files: new Map(), outputs: new Set() };
}

// Apply one message to the state its parent left behind. The parent's state is
// never changed: a message that adds nothing shares it, any other gets a copy.
function applyMessageToArtifactState(message, parentState) {
  let state = parentState;
  const own = () => {
    if (state === parentState) {
      state = { artifacts: new Map(parentState.artifacts), files: new Map(parentState.files), outputs: new Set(parentState.outputs) };
    }
    return state;
  };
  const noteOutputs = (text) => {
    for (const path of sandboxOutputPaths(text)) {
      if (!state.outputs.has(path)) own().outputs.add(path);
    }
  };
  const setArtifact = (key, artifact) => {
    own().artifacts.delete(key); // a rewrite moves the artifact to where it was last touched
    state.artifacts.set(key, artifact);
  };

  const readText = (text) => {
    for (const artifact of extractArtifactsFromText(text)) {
      setArtifact(artifact.identifier || artifact.title, artifact);
    }
    noteOutputs(text);
  };

  const readToolUse = (block, position) => {
    const input = block.input && typeof block.input === 'object' ? block.input : {};
    const shown = toolDisplayContent(block);

    if (block.name === 'artifacts') {
      // Without an id there is no telling a new version from a new artifact: keep each one
      const key = input.id || input.title || `${message.uuid || ''}#${position}`;
      const existing = state.artifacts.get(key);
      const command = input.command || (typeof input.content === 'string' ? 'create' : (shown ? 'create' : ''));
      if (command === 'update') {
        if (!existing) return; // an update to an artifact this conversation never showed
        const found = typeof input.old_str === 'string' && input.old_str.length > 0 && existing.content.includes(input.old_str);
        setArtifact(key, found
          ? { ...existing, content: existing.content.replace(input.old_str, () => String(input.new_str || '')) }
          : { ...existing, incomplete: true });
        return;
      }
      const content = typeof input.content === 'string' ? input.content : (shown ? shown.code : null);
      if (content === null) return;
      const kind = artifactKind(input.type || (existing && existing.mimeType), input.language || (shown && shown.language) || (existing && existing.language));
      const shownTitle = shown && shown.filename ? shown.filename.split('/').pop().replace(/\.[^.]+$/, '') : '';
      setArtifact(key, {
        identifier: input.id || null,
        title: input.title || (existing && existing.title) || shownTitle || 'Untitled',
        mimeType: input.type || (existing && existing.mimeType) || null,
        language: kind.language,
        type: kind.type,
        content: content.trim(),
        incomplete: false
      });
      return;
    }

    if (block.name === 'present_files') {
      for (const path of Array.isArray(input.filepaths) ? input.filepaths : []) {
        if (typeof path === 'string' && !state.outputs.has(path)) own().outputs.add(path);
      }
      return;
    }

    // File tools: create_file, str_replace, and the editor tool with a `command`
    const path = typeof input.path === 'string' ? input.path : (typeof input.file_path === 'string' ? input.file_path : '');
    if (path) {
      const existing = state.files.get(path);
      const wholeText = typeof input.file_text === 'string' ? input.file_text : (typeof input.content === 'string' && block.name === 'create_file' ? input.content : null);
      if (block.name === 'create_file' || input.command === 'create' || wholeText !== null) {
        const text = wholeText !== null ? wholeText : (shown ? shown.code : null);
        if (text !== null) own().files.set(path, { path, content: text, incomplete: false });
      } else if (typeof input.old_str === 'string' && existing) {
        own().files.set(path, existing.content.includes(input.old_str) && input.old_str.length > 0
          ? { ...existing, content: existing.content.replace(input.old_str, () => String(input.new_str || '')) }
          : { ...existing, incomplete: true });
      } else if (input.command === 'insert' && existing && Number.isFinite(input.insert_line)) {
        const lines = existing.content.split('\n');
        lines.splice(Math.max(0, Math.min(lines.length, input.insert_line)), 0, String(input.new_str || input.insert_text || ''));
        own().files.set(path, { ...existing, content: lines.join('\n') });
      }
    } else if (shown && shown.filename && block.name === 'create_file') {
      own().files.set(shown.filename, { path: shown.filename, content: shown.code, incomplete: false });
    }

    // A command line that writes into the outputs folder names a file to fetch
    if (typeof input.command === 'string' && input.command.includes(DMT_SANDBOX_OUTPUTS)) noteOutputs(input.command);
  };

  const readToolResult = (block) => {
    const items = Array.isArray(block.content) ? block.content : [];
    for (const item of items) {
      if (!item) continue;
      if (item.type === 'local_resource' && typeof item.file_path === 'string') {
        if (!state.outputs.has(item.file_path)) own().outputs.add(item.file_path);
      } else if (typeof item.text === 'string' && item.text.includes(DMT_SANDBOX_OUTPUTS)) {
        noteOutputs(item.text);
      }
    }
  };

  if (Array.isArray(message.content)) {
    for (let position = 0; position < message.content.length; position++) {
      const block = message.content[position];
      if (!block) continue;
      if (block.type === 'tool_use') readToolUse(block, position);
      else if (block.type === 'tool_result') readToolResult(block);
      else if (typeof block.text === 'string') readText(block.text);
    }
  } else if (typeof message.text === 'string') {
    readText(message.text); // the oldest conversations carry plain text only
  }
  return state;
}

// Every artifact and sandbox file in a conversation, each in its final state.
// What the branch on screen holds comes first; anything that exists only on
// another branch, or differs there, follows with `otherBranch: true`.
//   artifacts: [{ identifier, title, language, type, content, incomplete, otherBranch }]
//   files:     [{ path, content, incomplete, otherBranch }]   content is null
//              for a file in the outputs folder whose text the conversation
//              never shows (it has to be fetched from the sandbox)
function findConversationArtifacts(data) {
  const messages = (data && Array.isArray(data.chat_messages)) ? data.chat_messages : [];
  const byId = new Map();
  for (const message of messages) {
    if (message && message.uuid) byId.set(message.uuid, message);
  }
  const children = new Map();
  const roots = [];
  for (const message of messages) {
    if (!message) continue;
    const parent = message.parent_message_uuid;
    if (parent && byId.has(parent) && parent !== message.uuid) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(message);
    } else {
      roots.push(message);
    }
  }

  // Walk the tree without recursion: a long chat is a deep tree
  const leaves = [];
  const stack = roots.map((message) => ({ message, parentState: emptyArtifactState() })).reverse();
  const seen = new Set();
  while (stack.length > 0) {
    const { message, parentState } = stack.pop();
    if (seen.has(message)) continue;
    seen.add(message);
    const state = applyMessageToArtifactState(message, parentState);
    const replies = (message.uuid && children.get(message.uuid)) || [];
    if (replies.length === 0) leaves.push({ message, state });
    for (let i = replies.length - 1; i >= 0; i--) stack.push({ message: replies[i], parentState: state });
  }

  // The branch being shown first, then the others in the order they appear
  const shown = leaves.findIndex((leaf) => leaf.message.uuid && leaf.message.uuid === (data && data.current_leaf_message_uuid));
  if (shown > 0) leaves.unshift(leaves.splice(shown, 1)[0]);

  const artifacts = [];
  const files = [];
  const seenArtifacts = new Set();
  const seenFiles = new Set();
  const outputs = new Set();
  leaves.forEach((leaf, index) => {
    for (const [key, artifact] of leaf.state.artifacts) {
      const mark = `${key}\u0000${artifact.content}`;
      if (seenArtifacts.has(mark)) continue;
      seenArtifacts.add(mark);
      artifacts.push({ ...artifact, otherBranch: index > 0 });
    }
    for (const [path, file] of leaf.state.files) {
      const mark = `${path}\u0000${file.content}`;
      if (seenFiles.has(mark)) continue;
      seenFiles.add(mark);
      files.push({ ...file, otherBranch: index > 0 });
    }
    for (const path of leaf.state.outputs) outputs.add(path);
  });

  // A file made in the working folder and then copied to outputs is one file:
  // keep the copy Claude handed over
  const outputNames = new Set([...outputs].map((path) => path.split('/').pop()));
  const kept = files.filter((file) => file.path.startsWith(DMT_SANDBOX_OUTPUTS) || !outputNames.has(file.path.split('/').pop()));
  const known = new Set(kept.map((file) => file.path));
  for (const path of outputs) {
    if (known.has(path)) continue;
    // Claude wrote it elsewhere and copied it: its text is known, its bytes may still differ
    const twin = files.find((file) => !file.otherBranch && file.path.split('/').pop() === path.split('/').pop());
    kept.push({ path, content: twin ? twin.content : null, incomplete: twin ? twin.incomplete : false, otherBranch: false });
  }
  return { artifacts, files: kept, stored: findStoredAssistantFiles(messages) };
}

// Files Claude made that claude.ai stores under an ID of their own:
//   message      a file attached to one of Claude's replies
//   sent         a file Claude sent with its file-sending tool
//   tool-image   an image one of Claude's tools returned (a chart it drew, say)
// Returns [{ fileUuid, name, source, file }]; `file` is shaped like an API file
// entry, for fileDownloadCandidates.
function findStoredAssistantFiles(messages) {
  const stored = [];
  const seen = new Set();
  const add = (fileUuid, name, source, file) => {
    if (typeof fileUuid !== 'string' || !fileUuid || seen.has(fileUuid)) return;
    seen.add(fileUuid);
    stored.push({ fileUuid, name: name || '', source, file });
  };
  for (const message of messages || []) {
    if (!message) continue;
    if (message.sender === 'assistant') {
      for (const file of [].concat(message.files_v2 || [], message.files || [])) {
        if (file) add(file.file_uuid || file.uuid, file.file_name, 'message', file);
      }
    }
    for (const block of Array.isArray(message.content) ? message.content : []) {
      if (!block) continue;
      for (const delivery of Array.isArray(block.file_deliveries) ? block.file_deliveries : []) {
        if (!delivery) continue;
        const name = String(delivery.path || '').split('/').pop();
        add(delivery.file_uuid, name, 'sent', { file_uuid: delivery.file_uuid, file_name: name });
      }
      if (block.type !== 'tool_result' || !Array.isArray(block.content)) continue;
      for (const item of block.content) {
        if (item && item.type === 'image' && item.file_uuid) {
          add(item.file_uuid, '', 'tool-image', { file_uuid: item.file_uuid, preview_url: item.preview_url, thumbnail_url: item.thumbnail_url });
        }
      }
    }
  }
  return stored;
}

// The files a conversation's artifacts become. Each item is
//   { filename, content, kind: 'artifact' | 'file', fidelity, sandboxPath, note }
// and the list carries `records`: the same items without their content, plus
// one for every sandbox file that could not be had (fidelity 'missing').
//
// Fidelity: 'original' is the artifact as the conversation holds it, or a
// sandbox file's own bytes (see attachSandboxFiles); 'reconstructed' is a
// sandbox file rebuilt from the tool calls that wrote it; 'incomplete' means a
// later change could not be applied, so the content is the last version known.
function extractArtifactFiles(data, artifactFormat = 'original') {
  const found = findConversationArtifacts(data);
  const usedFilenames = new Set();
  const files = [];
  const records = [];

  const unique = (filename) => {
    const extensionMatch = filename.match(/(\.[^.]+)$/);
    const extension = extensionMatch ? extensionMatch[1] : '';
    const stem = extension ? filename.slice(0, -extension.length) : filename;
    let candidate = filename;
    let counter = 1;
    while (usedFilenames.has(candidate.toLowerCase())) {
      candidate = `${stem}_${counter}${extension}`;
      counter++;
    }
    usedFilenames.add(candidate.toLowerCase());
    return candidate;
  };
  const add = (item) => {
    if (item.content !== null) files.push(item);
    const { content, ...record } = item;
    records.push(record);
  };

  for (const artifact of found.artifacts) {
    const base = (artifact.title || 'artifact').replace(/[<>:"/\\|?*]/g, '_');
    const converted = convertArtifactFormat(artifact.content, artifact.language, base, artifactFormat);
    add({
      filename: unique(converted.filename),
      content: converted.content,
      kind: 'artifact',
      fidelity: artifact.incomplete ? 'incomplete' : 'original',
      sandboxPath: null,
      note: artifact.incomplete
        ? 'A later update to this artifact could not be applied; this is the last version the conversation holds in full'
        : (artifact.otherBranch ? 'From another branch of the conversation' : '')
    });
  }

  const fetched = (data && data.__dmtSandboxFiles) || null;   // Map of path -> Blob
  const refused = (data && data.__dmtSandboxErrors) || null;  // Map of path -> reason
  for (const file of found.files) {
    const filename = unique((file.path.split('/').pop() || 'file').replace(/[<>:"/\\|?*]/g, '_'));
    const bytes = fetched && fetched.get(file.path);
    if (bytes) {
      add({ filename, content: bytes, kind: 'file', fidelity: 'original', sandboxPath: file.path, note: '' });
    } else if (file.content !== null) {
      add({
        filename,
        content: file.content,
        kind: 'file',
        fidelity: file.incomplete ? 'incomplete' : 'reconstructed',
        sandboxPath: file.path,
        note: file.incomplete
          ? 'A later edit to this file could not be applied; this is the last version the conversation holds in full'
          : 'Rebuilt from the tool calls that wrote the file. If Claude later changed it by running commands, the real file differs'
      });
    } else {
      add({
        filename,
        content: null,
        kind: 'file',
        fidelity: 'missing',
        sandboxPath: file.path,
        note: (refused && refused.get(file.path)) || 'The file exists only in Claude\'s sandbox and was not downloaded'
      });
    }
  }

  // Files stored under an ID of their own: see attachSandboxFiles for the download
  const storedFetched = (data && data.__dmtStoredFiles) || null;  // Map of file ID -> { blob, fidelity }
  const storedRefused = (data && data.__dmtStoredErrors) || null; // Map of file ID -> reason
  const storedNotes = {
    message: 'A file Claude attached to its reply',
    sent: 'A file Claude sent you',
    'tool-image': 'An image one of Claude\'s tools returned'
  };
  let images = 0;
  for (const item of found.stored) {
    const got = storedFetched && storedFetched.get(item.fileUuid);
    let name = item.name;
    if (!name) {
      images++;
      const mediaType = got && got.blob && got.blob.type ? String(got.blob.type).split(';')[0].trim().toLowerCase() : '';
      const extensions = typeof DMT_MEDIA_TYPE_EXTENSIONS !== 'undefined' ? DMT_MEDIA_TYPE_EXTENSIONS : {};
      name = `image-${images}.${extensions[mediaType] || 'png'}`;
    }
    const filename = unique(name.replace(/[<>:"/\\|?*]/g, '_'));
    if (got) {
      add({ filename, content: got.blob, kind: 'file', fidelity: got.fidelity, sandboxPath: null, fileUuid: item.fileUuid, note: storedNotes[item.source] || '' });
    } else {
      add({
        filename,
        content: null,
        kind: 'file',
        fidelity: 'missing',
        sandboxPath: null,
        fileUuid: item.fileUuid,
        note: (storedRefused && storedRefused.get(item.fileUuid)) || 'claude.ai stores this file, and it was not downloaded'
      });
    }
  }

  files.records = records;
  return files;
}
// ----- Model utilities -----

// Default model timeline for null models — each entry is when that model became the default
var DEFAULT_MODEL_TIMELINE = [
  { date: new Date('2024-01-01'), model: 'claude-3-sonnet-20240229' },
  { date: new Date('2024-06-20'), model: 'claude-3-5-sonnet-20240620' },
  { date: new Date('2024-10-22'), model: 'claude-3-5-sonnet-20241022' },
  { date: new Date('2025-02-24'), model: 'claude-3-7-sonnet-20250219' },
  { date: new Date('2025-05-22'), model: 'claude-sonnet-4-20250514' },
  { date: new Date('2025-09-29'), model: 'claude-sonnet-4-5-20250929' },
  { date: new Date('2026-02-17'), model: 'claude-sonnet-4-6' }
];

// Returns conversation.model if set; otherwise infers from created_at via the timeline
function inferModel(conversation) {
  if (conversation.model) {
    return conversation.model;
  }
  const conversationDate = new Date(conversation.created_at);
  for (let i = DEFAULT_MODEL_TIMELINE.length - 1; i >= 0; i--) {
    if (conversationDate >= DEFAULT_MODEL_TIMELINE[i].date) {
      return DEFAULT_MODEL_TIMELINE[i].model;
    }
  }
  return DEFAULT_MODEL_TIMELINE[0].model;
}

// Format a model ID like `claude-sonnet-4-5-20250929` into "Claude Sonnet 4.5".
// Schema reference: https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions
// Handles three documented shapes for any family name (sonnet, opus, haiku, fable, ...):
//   - Dateless 4.6+:        claude-{name}-{major}-{minor}            (canonical snapshot)
//   - Dated pre-4.6:        claude-{name}-{major}-{minor}-{YYYYMMDD}
//   - Convenience alias:    claude-{name}-{major}-{minor}            (resolves to most recent dated snapshot)
// The family is matched by shape (`[a-z]+`), not a whitelist, so new families format without code changes.
// Anything that doesn't fit either shape falls through to raw display.
function formatModelName(model) {
  if (!model || !model.startsWith('claude-')) {
    return model || 'Unknown';
  }

  // New format: claude-{type}-{major}[-{minor}][-{date}]
  const newFormatMatch = model.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i);
  if (newFormatMatch) {
    const [, modelType, major, minor] = newFormatMatch;
    const modelName = modelType.charAt(0).toUpperCase() + modelType.slice(1);
    const version = minor ? `${major}.${minor}` : major;
    return `Claude ${modelName} ${version}`;
  }

  // Old format: claude-{major}[-{minor}]-{type}-{date}
  const oldFormatMatch = model.match(/^claude-(\d+)(?:-(\d+))?-([a-z]+)-\d{8}$/i);
  if (oldFormatMatch) {
    const [, major, minor, modelType] = oldFormatMatch;
    const modelName = modelType.charAt(0).toUpperCase() + modelType.slice(1);
    const version = minor ? `${major}.${minor}` : major;
    return `Claude ${modelName} ${version}`;
  }

  return model;
}

// Returns CSS badge class name based on the model family
function getModelBadgeClass(model) {
  if (!model) return '';
  if (model.includes('sonnet')) return 'sonnet';
  if (model.includes('opus')) return 'opus';
  if (model.includes('haiku')) return 'haiku';
  if (model.includes('fable')) return 'fable';
  return '';
}

// ----- Extension data backup / restore -----

// Written into backup and diagnostics files. Backups made by Claude Exporter
// (the project this one was forked from) use the same layout and import fine.
var DMT_APP_ID = 'downloadmythings';
var DMT_BACKUP_APP_IDS = [DMT_APP_ID, 'claude-exporter'];

// Put conversationCreatedAt / conversationUpdatedAt first in each model snapshot
// record. Chrome storage returns object keys alphabetically, so order is fixed at
// export time.
function orderSnapshotKeys(snapshots) {
  const ordered = {};
  for (const [id, record] of Object.entries(snapshots || {})) {
    const { conversationCreatedAt, conversationUpdatedAt, ...rest } = record || {};
    ordered[id] = { conversationCreatedAt, conversationUpdatedAt, ...rest };
  }
  return ordered;
}

// Download all extension storage (local + sync) as a structured JSON file.
// onComplete(success, message) reports the result so each caller can show it
// its own way (options page status line vs. browse-page toast).
function backupExtensionData(onComplete) {
  chrome.storage.local.get(null, (local) => {
    chrome.storage.sync.get(null, (sync) => {
      const localData = { ...(local || {}) };
      if (localData.modelSnapshots) localData.modelSnapshots = orderSnapshotKeys(localData.modelSnapshots);
      const backup = {
        _meta: {
          app: DMT_APP_ID,
          backupVersion: 1,
          extensionVersion: chrome.runtime.getManifest().version,
          createdAt: new Date().toISOString()
        },
        local: localData,
        sync: sync || {}
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const now = new Date();
      const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
      const hms = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      a.download = `downloadmythings-backup-${ymd}-${hms}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      const snapCount = Object.keys(backup.local.modelSnapshots || {}).length;
      const exportCount = Object.keys(backup.local.exportTimestamps || {}).length;
      if (onComplete) onComplete(true, t('Backup exported. Model snapshots: {0}. Export records: {1}.', snapCount, exportCount));
    });
  });
}

// Conservative merge: for each top-level key in `backup`, if the key is absent
// locally, copy it over; if both sides are plain objects (UUID-keyed records
// like exportTimestamps / modelSnapshots), merge their sub-keys with local
// winning on overlap. Scalar conflicts (org ID, date format, etc.) keep the
// local value untouched.
function mergeStorageData(current, backup) {
  const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const result = { ...current };
  for (const [key, backupVal] of Object.entries(backup || {})) {
    if (!(key in current)) {
      result[key] = backupVal;
    } else if (isPlainObject(current[key]) && isPlainObject(backupVal)) {
      result[key] = { ...backupVal, ...current[key] };
    }
    // else: scalar conflict — current value is already in result, keep it
  }
  return result;
}

// Show a modal letting the user choose merge vs replace BEFORE the OS file
// picker opens. onConfirm(mode) fires with 'merge' / 'replace' when the user
// commits, or null on Cancel / Esc / overlay click. The caller is responsible
// for opening the file picker after a non-null mode.
function showImportModeModal(onConfirm) {
  if (!document.getElementById('dmt-modal-styles')) {
    const style = document.createElement('style');
    style.id = 'dmt-modal-styles';
    style.textContent = `
      .dmt-modal-overlay {
        position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55);
        display: flex; align-items: center; justify-content: center;
        z-index: 100000; font-family: var(--font-ui, -apple-system, BlinkMacSystemFont, sans-serif);
      }
      .dmt-modal {
        background: var(--bg-body, #ffffff);
        color: var(--text-primary, #2c313a);
        padding: 22px 24px;
        border-radius: 8px;
        max-width: 480px; width: 90%;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
        border: 1px solid var(--border-color, #e2e4e9);
      }
      .dmt-modal h2 { margin: 0 0 14px; font-size: 17px; font-weight: 600; }
      .dmt-modal-info {
        background: var(--section-bg, var(--bg-card, #f8f9fa));
        padding: 10px 12px;
        border-radius: 5px;
        margin-bottom: 14px;
        font-size: 13px;
        line-height: 1.5;
        border: 1px solid var(--border-color, #e2e4e9);
      }
      .dmt-modal-option {
        display: block; padding: 10px 12px; border-radius: 5px;
        margin-bottom: 8px; cursor: pointer;
        border: 1px solid var(--border-color, #e2e4e9);
        background: var(--bg-body, #ffffff);
        font-size: 13px;
      }
      .dmt-modal-option:hover { border-color: var(--primary-color, #9ED6C2); }
      .dmt-modal-option input { margin-right: 6px; vertical-align: middle; }
      .dmt-modal-option strong { font-weight: 600; }
      .dmt-modal-option-desc {
        display: block; margin: 4px 0 0 22px;
        font-size: 12px;
        color: var(--text-secondary, #666666);
      }
      .dmt-modal-actions {
        display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px;
      }
      .dmt-modal-actions button {
        padding: 8px 16px; border-radius: 5px; border: none;
        cursor: pointer; font-size: 14px;
        display: inline-flex; align-items: center; justify-content: center;
        line-height: 1;
      }
      .dmt-modal-cancel {
        background: var(--section-bg, var(--bg-card, #e9ecef));
        color: var(--text-primary, #2c313a);
        border: 1px solid var(--border-color, #e2e4e9) !important;
      }
      .dmt-modal-import {
        background: var(--primary-color, #9ED6C2);
        color: var(--on-primary, #0B0D0E);
      }
      .dmt-modal-import:hover { background: var(--primary-hover, #C6EBDD); }
    `;
    document.head.appendChild(style);
  }

  // Remove any stale modal before showing a new one
  const stale = document.querySelector('.dmt-modal-overlay');
  if (stale) stale.remove();

  const overlay = document.createElement('div');
  overlay.className = 'dmt-modal-overlay';
  overlay.innerHTML = `
    <div class="dmt-modal" role="dialog" aria-modal="true" aria-labelledby="dmt-modal-title">
      <h2 id="dmt-modal-title">${dmtEscape(t('Import Backup'))}</h2>
      <div class="dmt-modal-info">${dmtEscape(t('Choose how the imported data should be combined with your current data, then pick a backup file.'))}</div>
      <label class="dmt-modal-option">
        <input type="radio" name="dmt-import-mode" value="merge" checked>
        <strong>${dmtEscape(t('Merge with current data'))}</strong>
        <span class="dmt-modal-option-desc">${dmtEscape(t('Adds entries not present locally; keeps your current values when they overlap.'))}</span>
      </label>
      <label class="dmt-modal-option">
        <input type="radio" name="dmt-import-mode" value="replace">
        <strong>${dmtEscape(t('Replace all current data'))}</strong>
        <span class="dmt-modal-option-desc">${dmtEscape(t('Overwrites everything with the contents of this backup.'))}</span>
      </label>
      <div class="dmt-modal-actions">
        <button type="button" class="dmt-modal-cancel">${dmtEscape(t('Cancel'))}</button>
        <button type="button" class="dmt-modal-import">${dmtEscape(t('Choose File...'))}</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const cleanup = (mode) => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    onConfirm(mode);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') cleanup(null);
    else if (e.key === 'Enter') cleanup(overlay.querySelector('input[name="dmt-import-mode"]:checked').value);
  };
  document.addEventListener('keydown', onKey);

  overlay.querySelector('.dmt-modal-cancel').addEventListener('click', () => cleanup(null));
  overlay.querySelector('.dmt-modal-import').addEventListener('click', () => {
    cleanup(overlay.querySelector('input[name="dmt-import-mode"]:checked').value);
  });
  overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(null); });

  // Focus the default radio so keyboard users can act immediately
  const firstRadio = overlay.querySelector('input[name="dmt-import-mode"]');
  if (firstRadio) firstRadio.focus();
}

// Import extension storage from a file produced by backupExtensionData.
// Validates the file, then writes to local + sync using the supplied mode
// ('merge' or 'replace'). The mode choice is made BEFORE the file picker
// opens (see showImportModeModal), so this function just executes.
function importBackup(file, mode, onComplete) {
  const reader = new FileReader();
  reader.onload = (e) => {
    let backup;
    try {
      backup = JSON.parse(e.target.result);
    } catch (err) {
      if (onComplete) onComplete(false, t('Import failed: the file is not valid JSON.'));
      return;
    }

    if (!backup || typeof backup !== 'object' || !backup._meta ||
        !DMT_BACKUP_APP_IDS.includes(backup._meta.app) || typeof backup.local !== 'object') {
      if (onComplete) onComplete(false, t('Import failed: this does not look like a DownloadMyThings backup file.'));
      return;
    }

    const snapCount = Object.keys(backup.local.modelSnapshots || {}).length;
    const exportCount = Object.keys(backup.local.exportTimestamps || {}).length;
    const syncData = (backup.sync && typeof backup.sync === 'object') ? backup.sync : {};

    if (mode === 'replace') {
      chrome.storage.local.set(backup.local, () => {
        chrome.storage.sync.set(syncData, () => {
          if (onComplete) onComplete(true, t('Import complete, replacing what was there. Model snapshots: {0}. Export records: {1}. Reload any open Claude pages and the browse page to see the changes.', snapCount, exportCount));
        });
      });
    } else {
      // Merge: missing keys added, conflicts keep local
      chrome.storage.local.get(null, (currentLocal) => {
        chrome.storage.sync.get(null, (currentSync) => {
          const mergedLocal = mergeStorageData(currentLocal || {}, backup.local);
          const mergedSync = mergeStorageData(currentSync || {}, syncData);
          chrome.storage.local.set(mergedLocal, () => {
            chrome.storage.sync.set(mergedSync, () => {
              if (onComplete) onComplete(true, t('Import complete, merged with what was there: missing entries were added and your current values were kept where they overlap. Reload any open Claude pages and the browse page to see the changes.'));
            });
          });
        });
      });
    }
  };
  reader.readAsText(file);
}

// ----- Error capture & diagnostics -----
// Captures unhandled errors and rejected promises into a ring buffer in
// chrome.storage.local. The user can later download a sanitized diagnostics
// bundle (Options page → Contact & Diagnostics) to attach to a bug report.
// Sanitization runs at capture time: any UUID-looking substring (chat / org /
// project IDs that may appear in fetch URLs or stack traces) is replaced with
// "<id>" so we never persist identifiers.

var DMT_UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
var DMT_ERROR_LOG_MAX = 50;

function sanitizeForDiagnostics(value) {
  if (typeof value !== 'string') return value;
  return value.replace(DMT_UUID_REGEX, '<id>');
}

function initErrorCapture(context) {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

  // Re-entry guard: if our own push() throws, don't loop into the listener.
  let suppressed = false;

  const push = (entry) => {
    if (suppressed) return;
    suppressed = true;
    try {
      chrome.storage.local.get(['errorLog'], (result) => {
        try {
          const log = Array.isArray(result.errorLog) ? result.errorLog : [];
          log.push(entry);
          if (log.length > DMT_ERROR_LOG_MAX) {
            log.splice(0, log.length - DMT_ERROR_LOG_MAX);
          }
          chrome.storage.local.set({ errorLog: log }, () => { suppressed = false; });
        } catch (e) { suppressed = false; }
      });
    } catch (e) { suppressed = false; }
  };

  const target = (typeof globalThis !== 'undefined') ? globalThis : self;

  target.addEventListener('error', (event) => {
    push({
      ts: new Date().toISOString(),
      level: 'error',
      context,
      msg: sanitizeForDiagnostics(String(event.message || '')),
      source: event.filename ? sanitizeForDiagnostics(String(event.filename)) : null,
      line: event.lineno || null,
      col: event.colno || null,
      stack: event.error && event.error.stack ? sanitizeForDiagnostics(String(event.error.stack)) : null
    });
  });

  target.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason && reason.message ? String(reason.message)
              : (reason !== undefined ? String(reason) : '(no reason)');
    push({
      ts: new Date().toISOString(),
      level: 'unhandledrejection',
      context,
      msg: sanitizeForDiagnostics(msg),
      stack: reason && reason.stack ? sanitizeForDiagnostics(String(reason.stack)) : null
    });
  });
}

// Build a sanitized diagnostics bundle and trigger a download. Callers may
// pass an onComplete(success, message) callback for status reporting.
function generateDiagnostics(onComplete) {
  const manifest = chrome.runtime.getManifest();

  chrome.storage.local.get(
    ['errorLog', 'modelSnapshots', 'exportTimestamps', 'dateFormat', 'timeFormat', 'modelDisplay'],
    (local) => {
      chrome.storage.sync.get(['organizationId'], (sync) => {
        const errorLog = Array.isArray(local.errorLog) ? local.errorLog : [];
        const diagnostics = {
          _meta: {
            app: DMT_APP_ID,
            diagnosticsVersion: 1,
            generatedAt: new Date().toISOString()
          },
          extension: {
            name: manifest.name,
            version: manifest.version
          },
          environment: {
            userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) || null,
            platform: (typeof navigator !== 'undefined' && navigator.platform) || null,
            language: (typeof navigator !== 'undefined' && navigator.language) || null
          },
          preferences: {
            dateFormat: local.dateFormat || 'mdy',
            timeFormat: local.timeFormat || '12h',
            modelDisplay: local.modelDisplay === 'current' ? 'current' : 'original',
            orgIdConfigured: !!(sync && sync.organizationId)
          },
          counts: {
            modelSnapshots: Object.keys(local.modelSnapshots || {}).length,
            exportTimestamps: Object.keys(local.exportTimestamps || {}).length,
            errors: errorLog.length
          },
          errors: errorLog
        };

        const now = new Date();
        const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const hms = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

        const blob = new Blob([JSON.stringify(diagnostics, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `downloadmythings-diagnostics-${ymd}-${hms}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);

        if (onComplete) {
          onComplete(true, t('Diagnostics downloaded. Errors captured: {0}. All IDs are removed.', errorLog.length));
        }
      });
    }
  );
}

// Functions are available globally in the browser context
// In Node (vitest), expose them via module.exports for testing
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getCurrentBranch,
    convertToMarkdown,
    convertToText,
    downloadFile,
    sanitizeFilename,
    uniqueFilename,
    extractArtifactsFromMessage,
    extractArtifactsFromText,
    extractArtifacts,
    getFileExtension,
    isProgrammingLanguage,
    convertArtifactFormat,
    extractArtifactFiles,
    findConversationArtifacts,
    findStoredAssistantFiles,
    sandboxOutputPaths,
    DMT_SANDBOX_OUTPUTS,
    DEFAULT_MODEL_TIMELINE,
    inferModel,
    formatModelName,
    getModelBadgeClass,
    backupExtensionData,
    orderSnapshotKeys,
    importBackup,
    mergeStorageData,
    sanitizeForDiagnostics,
  };
}
