// Shared by the export page and the isolated tab reader. Accept only file
// delivery routes, never an arbitrary API path. Resolve relative Estuary
// references under the production API, keeping signed queries byte-for-byte.
function openAIContentPath(pathname) {
  const match = /^\/(?:(?:backend-api|__codex-api)\/)?(estuary\/(?:content\/?|decryption_proxy\/?|public_content\/enc\/[\w-]+))$/.exec(pathname);
  return match ? '/backend-api/' + match[1] : null;
}

if (typeof module !== 'undefined' && module.exports) module.exports = openAIContentPath;
