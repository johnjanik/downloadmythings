// Build a self-contained offline checker. Optional input pre-fills only
// the aggregate counts. No filenames, IDs, hashes, or content are embedded.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import verify from '../src/lib/openai-verify.js';
import files from '../src/lib/files.js';

const read = (path) => readFile(new URL('../src/' + path, import.meta.url), 'utf8');
const [, , output, manifest] = process.argv;
const initial = manifest ? verify.inventory(JSON.parse(await readFile(manifest, 'utf8'))).summary : null;
const markup = await read('openai.html');
const section = markup.slice(markup.indexOf('<details id="verification">'), markup.indexOf('<div class="sources"'))
  .replace('<details id="verification">', '<details id="verification" open>');
const code = [
  await read('vendor/jszip.min.js'), await read('lib/i18n.js'), files.sha256Hex.toString(),
  await read('lib/openai-verify.js'), await read('verify.js'),
  `
  const message = document.getElementById('status');
  const cancel = document.getElementById('stop');
  const status = (text) => { message.textContent = text; };
  setupBackupVerification({
    initial: ${JSON.stringify(initial)},
    status, report: status,
    async run(action) {
      const controller = new AbortController();
      const controls = document.getElementById('controls');
      controls.disabled = true;
      cancel.hidden = false;
      cancel.onclick = () => controller.abort();
      try { await action(controller.signal); }
      catch (error) { status(error.message); }
      finally {
        if (controller.signal.aborted) status('Stopped.');
        controls.disabled = false;
        cancel.hidden = true;
        cancel.onclick = null;
      }
    }
  });`
].join('\n;\n').replace(/<\/script/gi, '<\\/script').replace(/\r\n?/g, '\n');
const hash = createHash('sha256').update(code).digest('base64');
await writeFile(output || 'backup-checker.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>DownloadMyThings · Offline backup check</title>
<style>${await read('theme.css')}\n${await read('openai.css')}</style>
</head><body><main>
<header>DownloadMyThings</header>
<h1>Offline backup check</h1>
<fieldset id="controls">${section}</fieldset>
<p id="status" role="status"></p><button id="stop" hidden>Stop</button>
<p>This page has no network access. A ZIP check verifies copies against the export manifest. Use the extension to compare with a signed-in workspace.</p>
</main><script>${code}</script></body></html>`);
