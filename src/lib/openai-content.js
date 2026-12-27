// Shared by the export page and the isolated tab reader. Accept only file
// delivery routes, never an arbitrary API path. Resolve relative Estuary
// references under the production API, keeping signed queries byte-for-byte.
function openAIContentPath(pathname) {
  const match = /^\/(?:(?:backend-api|__codex-api)\/)?(estuary\/(?:content\/?|decryption_proxy\/?|public_content\/enc\/[\w-]+))$/.exec(pathname);
  return match ? '/backend-api/' + match[1] : null;
}

// Unlike a signed link, this Library API needs the workspace session.
// Check the entire relative request. Direct downloads have no query.
function openAILibraryContent(path) {
  const download = /^\/api\/library\/files\/(libfile_[\w-]{1,128})\/download$/.exec(path);
  if (download) return { libraryId: download[1] };
  const match = /^\/api\/library\/files\/(libfile_[\w-]{1,128})\/project-content\?file_id=(file[-_][\w-]{1,128})$/.exec(path);
  return match && { libraryId: match[1], id: match[2] };
}

// A file API can answer with a named download or a JSON lookup. Never
// treat a login page, unnamed response or partial range as an attachment.
function openAINamedFile(response) {
  const header = response.headers.get('content-disposition') || '';
  return response.status === 200 && /^(?:attachment|inline)\s*;/i.test(header) &&
    /;\s*filename\*?\s*=\s*(?:"[^"]+"|[^\s";]+)/i.test(header);
}

function openAIFileResolver(pathname) {
  return /^\/backend-api\/conversation\/[\w-]+\/(?:interpreter|attachment\/file[-_][\w-]+)\/download$/.test(pathname) ||
    /^\/backend-api\/files\/(?:download\/[\w-]+|[\w-]+\/download|library\/files\/libfile_[\w-]+\/(?:content|download)_url)$/.test(pathname);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { openAIContentPath, openAILibraryContent, openAINamedFile, openAIFileResolver };
}
