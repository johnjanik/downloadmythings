// Browser smoke checks called by smoke.js. The permission prompt is a
// browser surface, so simulate both choices. Intercept every web request.
const { chat, task, rollout } = require('../openai-fixtures.js');

module.exports = async function testOpenAI({ context, panel, watch, check, readDownload, JSZip }) {
  const calls = [];
  const [page] = await Promise.all([context.waitForEvent('page'), panel.click('#openOpenAI')]);
  watch(page, 'ChatGPT & Codex');
  await page.waitForSelector('#load');
  check('the panel opens the ChatGPT and Codex exporter in its own extension tab', page.url().endsWith('/openai.html'));
  await page.route('https://chatgpt.com/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).protocol + '//' + new URL(page.url()).host,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,chatgpt-account-id'
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    calls.push({ url, method: request.method(), auth: request.headers().authorization });
    const reply = (json) => route.fulfill({ status: 200, headers, json });
    if (url.pathname === '/api/auth/session') return reply({ accessToken: 'fixture' });
    if (url.pathname === '/backend-api/conversations') {
      const archived = url.searchParams.get('is_archived') === 'true';
      return reply({ items: [{ id: archived ? 'old' : 'new', title: archived ? 'Older' : 'Newer' }], total: 1 });
    }
    if (url.pathname.startsWith('/backend-api/conversation/')) {
      const id = url.pathname.split('/').pop();
      return reply(chat(id, id === 'old'));
    }
    if (url.pathname === '/backend-api/wham/tasks/list') {
      return reply({ items: url.searchParams.get('task_filter') === 'current' ? [task().task] : [], cursor: null });
    }
    if (url.pathname === '/backend-api/wham/tasks/task_a') return reply(task());
    return route.abort();
  });

  const download = async (selector) => {
    const [saved] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.click(selector)]);
    return readDownload(saved);
  };
  await page.evaluate(() => {
    window.grants = [];
    chrome.permissions.request = (request, callback) => {
      window.grants.push(request.origins);
      callback(Boolean(window.allowWeb));
    };
  });

  const data = chat();
  data.title = '<img src=x onerror=alert(1)>';
  const zip = new JSZip();
  zip.file('conversations.json', JSON.stringify([data]));
  await page.setInputFiles('#chats', { name: 'data.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await page.waitForSelector('#rows li');
  await page.selectOption('#format', 'pdf');
  await page.click('#saveAll');
  check('ChatGPT files print as inert text with no web access',
    await page.evaluate(() => window.__printCalls === 1 && !document.querySelector('#printable img, #rows img')
      && document.querySelector('#printable').textContent.includes('Ready chat1')) && !calls.length);

  await page.click('[data-source="local"]');
  await page.setInputFiles('#files', {
    name: 'rollout-test.jsonl', mimeType: 'application/json', buffer: Buffer.from(rollout())
  });
  await page.waitForSelector('#rows li');
  await page.selectOption('#format', 'text');
  const local = await download('#saveAll');
  check('local Codex export works with no web permission, omits tool output and pairs events',
    local.name.endsWith('.txt') && local.data.toString().includes('User: Review code')
      && local.data.toString().split('Looks good').length === 2 && !/NEVER|tool output/.test(local.data.toString())
      && !calls.length && await page.evaluate(() => window.grants.length === 0));

  await page.click('[data-source="chatgpt"]');
  await page.click('#load');
  check('denying the optional permission makes no requests',
    !calls.length && (await page.textContent('#status')).includes('Allow access'));
  await page.evaluate(() => { window.allowWeb = true; });
  await page.click('#load');
  await page.waitForSelector('#rows li:nth-child(2)', { timeout: 8000 });
  await page.selectOption('#format', 'markdown');
  await page.check('#thinking');
  const history = await JSZip.loadAsync((await download('#saveAll')).data);
  const manifest = JSON.parse(await history.file('manifest.json').async('string'));
  const saved = await history.file(manifest.saved[0].path).async('string');
  check('web history saves active and archived transcripts, a manifest and optional summaries',
    manifest.saved.length === 2 && manifest.saved.some((item) => item.path.startsWith('Archived/'))
      && manifest.saved.some((item) => item.path.startsWith('Active/')) && saved.includes('Checking totals')
      && !/NEVER|Other branch/.test(saved));

  await page.selectOption('#scope', 'archived');
  await page.check('#all');
  await page.selectOption('#format', 'json');
  const picked = JSON.parse((await download('#save')).data.toString());
  check('archive filter and selection download just the matching JSON with both branches',
    picked.id === 'old' && picked.archived && picked.messages.some((m) => m.text === 'Other branch'));

  await page.click('#web summary');
  await page.fill('#url', 'https://chatgpt.com/g/project/c/new?model=test');
  await page.click('#byLink');
  await page.waitForFunction(() => document.querySelectorAll('#rows li').length === 1 && document.querySelector('#rows input').checked);
  const linked = JSON.parse((await download('#save')).data.toString());
  check('a direct project chat link selects one item without another list request',
    linked.id === 'new' && calls.filter((r) => r.url.pathname === '/backend-api/conversations').length === 2);

  await page.click('[data-source="codex"]');
  await page.click('#load');
  await page.waitForSelector('#rows li');
  await page.check('#tools');
  const cloud = JSON.parse((await download('#saveAll')).data.toString());
  check('Codex cloud exports the task prompt, response, diff and current-only warning',
    cloud.id === 'task_a' && cloud.messages.some((m) => m.text === 'Run the tests')
      && cloud.messages.some((m) => m.text === 'All passed') && cloud.messages.some((m) => m.role === 'diff')
      && cloud.warnings.length === 1);
  check('web exports only request chatgpt.com and only use signed-in reads',
    await page.evaluate(() => window.grants.length === 4 && window.grants.every((origins) => origins.join() === 'https://chatgpt.com/*'))
      && calls.every((req) => req.method === 'GET' && (req.url.pathname === '/api/auth/session' || req.auth === 'Bearer fixture')));
  await page.close();
};
