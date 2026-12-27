// Optional, on-demand fallback, like directOrRelay in api.js. Run only in
// the extension's isolated world on a top-level chatgpt.com tab. No page
// messages, DOM access, persistent listeners across navigations or redirects.
(function () {
  if (location.origin !== 'https://chatgpt.com' || window !== window.top || globalThis.dmtFileRelay) return;
  globalThis.dmtFileRelay = true;
  chrome.runtime.onConnect.addListener((port) => {
    const sender = port.sender;
    if (port.name !== 'dmt-chatgpt-file' || sender.id !== chrome.runtime.id ||
        sender.url?.split('#')[0] !== chrome.runtime.getURL('openai.html')) return;
    const controller = new AbortController();
    port.onDisconnect.addListener(() => controller.abort());
    async function read({ path, authorization, account, project }) {
      port.onMessage.removeListener(read);
      try {
        const url = new URL(path, location.origin);
        const library = openAILibraryContent(path);
        const signed = openAIContentPath(url.pathname) === url.pathname;
        if (url.origin !== 'https://chatgpt.com' || url.username || url.password ||
            (!signed && !library && !openAIFileResolver(url.pathname))) throw new Error();
        const headers = {};
        if (!signed) {
          headers.Authorization = authorization;
          if (account) headers['ChatGPT-Account-Id'] = account;
          if (project) headers['ChatGPT-Project-Id'] = project;
        }
        const response = await fetch(url, {
          method: 'GET', headers, credentials: 'include', cache: 'no-store',
          referrerPolicy: 'origin', redirect: 'error', signal: controller.signal
        });
        if (!response.ok) return port.postMessage({ status: response.status });
        if (library && !openAINamedFile(response)) throw new Error();
        if (!signed && !library && !openAINamedFile(response)) {
          return port.postMessage({ info: await response.json() });
        }
        // Ports are JSON-only in Chrome. Stream bounded messages, including
        // files larger than Chrome's single-message limit.
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (let i = 0; i < value.length; i += 32768) {
            port.postMessage({ chunk: btoa(String.fromCharCode(...value.subarray(i, i + 32768))) });
          }
        }
        port.postMessage({ done: true, mime: response.headers.get('content-type') });
      } catch (error) {
        if (!controller.signal.aborted) port.postMessage({ status: 0 });
      }
    }
    port.onMessage.addListener(read);
  });
})();
