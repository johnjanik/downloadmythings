// A single reader per export. Install the file-only relay on demand after
// a refused direct file request. A closed tab never prevents a direct read.
function openAIFileRelay(signal) {
  let tabId;

  return async (path, headers) => {
    if (tabId == null) {
      tabId = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ action: 'ensureOpenAIFileRelay' }, (id) => {
          if (chrome.runtime.lastError || !Number.isInteger(id)) reject(new Error());
          else resolve(id);
        });
      });
    }
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const port = chrome.tabs.connect(tabId, { name: 'dmt-chatgpt-file', frameId: 0 });
    return new Promise((resolve, reject) => {
      const chunks = [];
      let finished = false;
      const stop = () => finish(null);
      const timer = setTimeout(stop, 120000);
      function finish(result, status) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        port.onDisconnect.removeListener(disconnected);
        port.disconnect();
        if (result) resolve(result);
        else reject(Object.assign(new Error(t('Could not read file data.')), { status }));
      }
      function disconnected() {
        void chrome.runtime.lastError;
        tabId = null;
        stop();
      }
      signal.addEventListener('abort', stop, { once: true });
      port.onDisconnect.addListener(disconnected);
      port.onMessage.addListener(async (message) => {
        if (message.chunk) {
          const raw = atob(message.chunk);
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          chunks.push(bytes);
        } else if (message.done) {
          const content = new Uint8Array(await new Blob(chunks).arrayBuffer());
          finish({ content, mime: message.mime });
        } else finish(message.info, message.status);
      });
      port.postMessage({ path, authorization: headers.Authorization,
        account: headers['ChatGPT-Account-Id'], project: headers['ChatGPT-Project-Id'] });
    });
  };
}
