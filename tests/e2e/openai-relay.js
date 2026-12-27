// A disposable copy pre-grants the single optional site so a real content
// script and port can be tested without automating browser permission UI.
// All responses are intercepted. No external requests or real session.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dmt-tab-'));
  const build = path.join(root, 'build');
  fs.cpSync(path.resolve(__dirname, '../../dist/chrome'), build, { recursive: true });
  const file = path.join(build, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.host_permissions.push(manifest.optional_host_permissions.shift());
  fs.writeFileSync(file, JSON.stringify(manifest));
  const context = await chromium.launchPersistentContext(path.join(root, 'profile'), {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + build, '--load-extension=' + build]
  });
  try {
    const service = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const extension = new URL(service.url()).host;
    const website = await context.newPage();
    const app = await context.newPage();
    const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(500000, 0x92), Buffer.from('\n%%EOF')]);
    const received = [];
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.protocol === 'chrome-extension:') return route.continue();
      if (url.origin !== 'https://chatgpt.com') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<p>Fixture</p>' });
      if (url.pathname === '/api/auth/session') return route.fulfill({ json: { accessToken: 'test-only' } });
      if (request.frame().page() !== website) return route.fulfill({ status: 403, body: '' });
      received.push([url.pathname, request.headers().authorization]);
      if (url.pathname === '/backend-api/files/download/file_123') {
        return route.fulfill({ json: { download_url: '/backend-api/estuary/content?id=file_123&sig=fixture' } });
      }
      if (url.pathname === '/backend-api/files/download/file_456') {
        return route.fulfill({ json: { download_url: '/estuary/decryption_proxy?token=sample%2B%2F%3D' } });
      }
      if (url.pathname === '/backend-api/files/download/file_789') {
        return route.fulfill({ json: { download_url: '/api/library/files/libfile_789/project-content?file_id=file_789' } });
      }
      if (url.pathname === '/api/library/files/libfile_789/project-content' && url.search === '?file_id=file_789') {
        return route.fulfill({ body: '# Example', contentType: 'text/markdown',
          headers: { 'Content-Disposition': 'attachment; filename="notes.md"' } });
      }
      if (url.pathname === '/backend-api/estuary/decryption_proxy' && url.search === '?token=sample%2B%2F%3D') {
        return route.fulfill({ body: '\\section{Sample}', contentType: 'application/x-tex' });
      }
      if (url.pathname === '/backend-api/estuary/content') return route.fulfill({ body: bytes, contentType: 'application/pdf' });
      return route.abort();
    });
    await website.goto('https://chatgpt.com/');
    await app.goto('chrome-extension://' + extension + '/openai.html');
    const result = await app.evaluate(async () => {
      const client = await createOpenAIClient(new AbortController().signal);
      const file = await client.download({ id: 'file_123', name: 'notes.pdf' });
      const tex = await client.download({ id: 'file_456', name: 'notes.tex' });
      const md = await client.download({ id: 'file_789', name: 'notes.md', libraryId: 'libfile_789' });
      return [await sha256Hex(file.content), new TextDecoder().decode(tex.content), new TextDecoder().decode(md.content)];
    });
    assert.deepEqual(result, [require('node:crypto').createHash('sha256').update(bytes).digest('hex'), '\\section{Sample}', '# Example']);
    assert.deepEqual(received, [
      ['/backend-api/files/download/file_123', 'Bearer test-only'], ['/backend-api/estuary/content', undefined],
      ['/backend-api/files/download/file_456', 'Bearer test-only'], ['/backend-api/estuary/decryption_proxy', undefined],
      ['/backend-api/files/download/file_789', 'Bearer test-only'], ['/api/library/files/libfile_789/project-content', 'Bearer test-only']
    ]);
    console.log('PASS refused extension requests retried in a ChatGPT tab, signed PDF and TeX and authenticated Library Markdown verified');
  } finally {
    await context.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
