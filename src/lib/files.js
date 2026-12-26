// Downloading files (project knowledge, chat uploads) and saying honestly how
// faithful each saved copy is to what was uploaded.
//
// Plain script, no modules: function declarations and `var` only (see store.js).

if (typeof module !== 'undefined' && module.exports && typeof getFileBlob === 'undefined') {
  Object.assign(globalThis, require('./utils.js'), require('./store.js'), require('./api.js'));
}

// File types whose content is not plain text. For these, the text claude.ai
// extracted is a stand-in for the file, not the file.
var DMT_BINARY_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'rtf', 'odt', 'pages', 'xls', 'xlsx', 'ods', 'numbers', 'ppt', 'pptx', 'odp', 'key',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'avif', 'ico',
  'zip', 'gz', 'tar', '7z', 'epub', 'mp3', 'wav', 'm4a', 'mp4', 'mov', 'webm'
];

var DMT_MEDIA_TYPE_EXTENSIONS = {
  'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'application/pdf': 'pdf'
};

var DMT_FIDELITY_LEGEND = {
  'original': 'The stored file as claude.ai serves it, or the text of a text file.',
  'extracted-text': 'Only the text claude.ai extracted from the file. Formatting and images are lost.',
  'pdf-rendition': 'The PDF claude.ai serves for this document.',
  'preview': 'A preview image, usually smaller than the upload and often WebP.',
  'thumbnail': 'A small thumbnail. Nothing better was available.',
  'missing': 'claude.ai returned neither the file nor its text.',
  'reconstructed': 'A file Claude made in its sandbox, rebuilt from the tool calls that wrote it. Commands Claude ran afterwards may have changed the real file.',
  'incomplete': 'An artifact or file whose last change could not be applied. The content is the last version the conversation holds in full.'
};

// "report.final.PDF" -> { base: "report.final", ext: "PDF" }; no dot -> ext ""
function splitExtension(name) {
  const match = /^(.*)\.([A-Za-z0-9]{1,10})$/.exec(name || '');
  return match && match[1] ? { base: match[1], ext: match[2] } : { base: name || '', ext: '' };
}

function isBinaryFilename(name) {
  return DMT_BINARY_EXTENSIONS.includes(splitExtension(name).ext.toLowerCase());
}

function contentByteLength(content) {
  return typeof content === 'string' ? new TextEncoder().encode(content).length : content.size ?? content.byteLength;
}

async function sha256Hex(content) {
  const bytes = typeof content === 'string'
    ? new TextEncoder().encode(content)
    : ArrayBuffer.isView(content) ? content : new Uint8Array(await content.arrayBuffer());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// The filename to save a file under, given how its bytes were obtained.
function fidelityFilename(name, fidelity, mediaType, usedNames) {
  const safe = sanitizeFilename(name);
  let { base, ext } = splitExtension(safe);

  if (fidelity === 'extracted-text') {
    // Keep the original name visible: "notes.docx" -> "notes.docx.txt"
    base = safe;
    ext = 'txt';
  } else if (fidelity === 'pdf-rendition' && ext.toLowerCase() !== 'pdf') {
    base = safe;
    ext = 'pdf';
  } else if (fidelity === 'preview' || fidelity === 'thumbnail') {
    // A preview is often a different image format than the upload
    const servedExt = DMT_MEDIA_TYPE_EXTENSIONS[String(mediaType || '').split(';')[0].trim().toLowerCase()];
    if (servedExt && servedExt !== ext.toLowerCase() && !(servedExt === 'jpg' && ext.toLowerCase() === 'jpeg')) {
      ext = servedExt;
    }
  }
  return uniqueFilename(base, ext, usedNames);
}

// For the "Markdown" file format: the .md name a file's text is saved under,
// or null when the file should keep its own format (code, data, images).
function markdownFilename(name, usedNames) {
  const safe = sanitizeFilename(name);
  const { base, ext } = splitExtension(safe);
  if (isBinaryFilename(name)) return uniqueFilename(safe, 'md', usedNames); // notes.docx -> notes.docx.md
  if (['', 'txt', 'text', 'md', 'markdown'].includes(ext.toLowerCase())) return uniqueFilename(base, 'md', usedNames);
  return null;
}

// Get one file's content. `item` is { name, file, text }: `file` is an API file
// entry (bytes are downloaded), `text` is extracted or pasted text (the
// fallback, or the whole content when there is no file). `folder` is where the
// file goes, such as 'files/'. Resolves with { content, record }; content is
// null when nothing could be fetched.
async function fetchFileItem(orgId, item, usedNames, folder) {
  const record = { name: item.name, path: null, fidelity: 'missing', source: null, bytes: 0, sha256: null };
  let content = null;
  let mediaType = null;
  const attempts = [];

  // Markdown chosen in the export settings: where claude.ai holds the file's
  // text, save that as .md instead of downloading the file.
  if (item.preferText && typeof item.text === 'string' && item.text.length > 0) {
    const markdownName = markdownFilename(item.name, usedNames);
    if (markdownName) {
      record.fidelity = isBinaryFilename(item.name) ? 'extracted-text' : 'original';
      record.source = item.textSource || 'docs';
      record.note = 'Saved as Markdown, as chosen in the export settings';
      record.path = `${folder}${markdownName}`;
      record.bytes = contentByteLength(item.text);
      record.sha256 = await sha256Hex(item.text);
      return { content: item.text, record };
    }
  }

  if (item.file) {
    for (const candidate of fileDownloadCandidates(orgId, item.file)) {
      try {
        const blob = await getFileBlob(candidate.url);
        content = blob;
        mediaType = blob.type || null;
        record.fidelity = candidate.fidelity;
        record.source = candidate.source;
        break;
      } catch (error) {
        attempts.push(`${candidate.source}: ${error.message}`);
      }
    }
  }

  if (content === null && typeof item.text === 'string' && item.text.length > 0) {
    content = item.text;
    record.fidelity = isBinaryFilename(item.name) ? 'extracted-text' : 'original';
    record.source = item.textSource || 'docs';
  }

  if (content === null) {
    record.note = attempts.length > 0 ? `Tried ${attempts.join('; ')}` : 'No file and no text were returned';
    return { content: null, record };
  }

  record.path = `${folder}${fidelityFilename(item.name, record.fidelity, mediaType, usedNames)}`;
  record.bytes = contentByteLength(content);
  record.sha256 = await sha256Hex(content);
  if (mediaType) record.mediaType = mediaType;
  return { content, record };
}

// What a conversation's messages carry, on every branch:
//   files        uploads with an ID (images, PDFs, ...), fetched as bytes
//   attachments  pasted or uploaded text, already extracted by claude.ai
// Returns [{ name, file, text, textSource }], one per distinct upload.
function listConversationAttachments(data) {
  const items = [];
  const seenFiles = new Set();
  let pasted = 0;

  // Files on Claude's own replies are saved with the artifacts when those are
  // wanted (attachSandboxFiles marks the conversation); they are not uploads.
  const assistantFilesTaken = Boolean(data && data.__dmtStoredFiles);
  for (const message of (data && Array.isArray(data.chat_messages)) ? data.chat_messages : []) {
    const files = assistantFilesTaken && message.sender === 'assistant' ? [] : [].concat(message.files_v2 || [], message.files || []);
    for (const file of files) {
      const uuid = file && (file.file_uuid || file.uuid);
      if (!uuid || seenFiles.has(uuid)) continue;
      seenFiles.add(uuid);
      items.push({ name: file.file_name || `file-${uuid}`, file, text: null });
    }
    for (const attachment of message.attachments || []) {
      if (!attachment || typeof attachment.extracted_content !== 'string' || attachment.extracted_content.length === 0) continue;
      pasted++;
      items.push({
        name: attachment.file_name || `pasted-${pasted}.txt`,
        file: null,
        text: attachment.extracted_content,
        textSource: 'attachment'
      });
    }
  }
  return items;
}

// Download a conversation's attachments into `folder`.
// Resolves with { entries: [{ path, content }], records }.
async function collectAttachmentEntries(orgId, data, folder) {
  const entries = [];
  const records = [];
  const usedNames = new Set();
  for (const item of listConversationAttachments(data)) {
    const { content, record } = await fetchFileItem(orgId, item, usedNames, folder);
    if (content !== null) entries.push({ path: record.path, content });
    records.push(record);
  }
  return { entries, records };
}

// ---- Files Claude made in its sandbox ---------------------------------------
// When Claude creates a file with code (a .docx, a chart, a spreadsheet) it
// hands it over from /mnt/user-data/outputs/. The conversation names the file
// but does not hold its bytes: claude.ai serves those from the sandbox's store.

function sandboxFileUrl(orgId, conversationId, path) {
  return `/api/organizations/${orgId}/conversations/${conversationId}/wiggle/download-file?path=${encodeURIComponent(path)}`;
}

// The same file inside a ZIP: the address claude.ai's own download button uses
function sandboxFilesZipUrl(orgId, conversationId, path) {
  return `/api/organizations/${orgId}/conversations/${conversationId}/wiggle/download-files?paths=${encodeURIComponent(path)}`;
}

// One sandbox file's bytes, from wherever claude.ai will serve them:
//   1. the conversation's sandbox, the file itself
//   2. the conversation's sandbox, as a ZIP holding the one file
//   3. the Code session behind the conversation: a chat whose tools ran as
//      Claude Code has no sandbox of its own, and its files are kept there
// `lookup` is shared by the files of one conversation so the session is
// looked up once. Throws with every attempt named when none works.
async function fetchSandboxFile(orgId, conversationId, path, lookup) {
  const attempts = [];
  const failed = (source, error) => {
    if (error.cancelled) throw error;
    attempts.push(`${source}: ${error.message}`);
  };

  try {
    return await getFileBlob(sandboxFileUrl(orgId, conversationId, path));
  } catch (error) {
    failed('sandbox', error);
  }

  if (typeof JSZip !== 'undefined') {
    try {
      const packed = await getFileBlob(sandboxFilesZipUrl(orgId, conversationId, path));
      const archive = await JSZip.loadAsync(await packed.arrayBuffer());
      const names = Object.keys(archive.files).filter((name) => !archive.files[name].dir);
      if (names.length === 1) return await archive.file(names[0]).async('blob');
      attempts.push(`sandbox ZIP: ${names.length} files where one was expected`);
    } catch (error) {
      failed('sandbox ZIP', error);
    }
  }

  try {
    if (lookup.session === undefined) {
      lookup.session = '';
      lookup.session = await findConversationCodeSession(orgId, conversationId);
    }
    if (lookup.session) return await getCodeSessionFile(orgId, lookup.session, path);
  } catch (error) {
    failed('Code session', error);
  }

  const error = new Error(attempts.join('; '));
  error.status = -1;
  throw error;
}

// After this many refusals in a row with no success at all, stop asking: the
// addresses are wrong for this account or the feature is off, and an account of
// thousands of chats should not pay for failed requests on every file.
var DMT_SANDBOX_GIVE_UP_AFTER = 8;
var dmtSandboxStats = { served: 0, refusedInARow: 0 };

// Download the files Claude made that the conversation names but does not
// hold, and keep them on the conversation object for extractArtifactFiles:
//   - files in the sandbox's outputs folder
//   - files stored under an ID of their own (attached to a reply, sent by
//     Claude, or returned by a tool as an image)
// Never throws for a file that cannot be had: that file is listed as missing.
// Resolves with { wanted, fetched }.
async function attachSandboxFiles(orgId, data, conversationId) {
  const id = (data && data.uuid) || conversationId;
  const found = findConversationArtifacts(data);
  const wanted = found.files.filter((file) => file.path.startsWith(DMT_SANDBOX_OUTPUTS));
  const fetched = new Map();
  const refused = new Map();
  const storedFetched = new Map();
  const storedRefused = new Map();

  if (orgId && id) {
    const lookup = {};
    for (const file of wanted) {
      if (dmtSandboxStats.served === 0 && dmtSandboxStats.refusedInARow >= DMT_SANDBOX_GIVE_UP_AFTER) {
        refused.set(file.path, 'claude.ai is not serving sandbox files for this account');
        continue;
      }
      try {
        fetched.set(file.path, await fetchSandboxFile(orgId, id, file.path, lookup));
        dmtSandboxStats.served++;
        dmtSandboxStats.refusedInARow = 0;
      } catch (error) {
        if (error.cancelled) throw error;
        dmtSandboxStats.refusedInARow++;
        refused.set(file.path, `claude.ai did not serve the file (${error.message})`);
      }
    }

    for (const item of found.stored) {
      const attempts = [];
      for (const candidate of fileDownloadCandidates(orgId, item.file)) {
        try {
          const blob = await getFileBlob(candidate.url);
          storedFetched.set(item.fileUuid, { blob, fidelity: candidate.fidelity, source: candidate.source });
          break;
        } catch (error) {
          if (error.cancelled) throw error;
          attempts.push(`${candidate.source}: ${error.message}`);
        }
      }
      if (!storedFetched.has(item.fileUuid)) storedRefused.set(item.fileUuid, `Tried ${attempts.join('; ')}`);
    }
  }

  // Not enumerable: a JSON export of the conversation must not carry them
  Object.defineProperty(data, '__dmtSandboxFiles', { value: fetched, configurable: true });
  Object.defineProperty(data, '__dmtSandboxErrors', { value: refused, configurable: true });
  Object.defineProperty(data, '__dmtStoredFiles', { value: storedFetched, configurable: true });
  Object.defineProperty(data, '__dmtStoredErrors', { value: storedRefused, configurable: true });
  return { wanted: wanted.length + found.stored.length, fetched: fetched.size + storedFetched.size };
}

// What to write beside a conversation's artifacts: nothing while every one is
// an artifact saved as the conversation holds it, otherwise the full list.
function artifactRecordsWorthListing(records) {
  return (records || []).some((record) => record.kind === 'file' || record.fidelity !== 'original');
}

function countArtifactRecords(records) {
  const missing = (records || []).filter((record) => record.fidelity === 'missing').length;
  return { saved: (records || []).length - missing, missing };
}

// Node (vitest) only; in the browser these are plain globals.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    sandboxFileUrl,
    sandboxFilesZipUrl,
    fetchSandboxFile,
    attachSandboxFiles,
    artifactRecordsWorthListing,
    countArtifactRecords,
    dmtSandboxStats,
    DMT_BINARY_EXTENSIONS,
    DMT_MEDIA_TYPE_EXTENSIONS,
    DMT_FIDELITY_LEGEND,
    splitExtension,
    isBinaryFilename,
    contentByteLength,
    sha256Hex,
    fidelityFilename,
    markdownFilename,
    fetchFileItem,
    listConversationAttachments,
    collectAttachmentEntries,
  };
}
