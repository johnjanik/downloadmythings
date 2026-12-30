// Browser smoke checks called by smoke.js. The permission prompt is a
// browser surface, so simulate both choices. Intercept every web request.
const { chat, task, rollout } = require('../openai-fixtures.js');

module.exports = async function testOpenAI({ context, panel, watch, check, readDownload, JSZip }) {
  const calls = [];
  let allWeb = false;
  let emptyCloud = false;
  let cloudThreads = false;
  const [page] = await Promise.all([context.waitForEvent('page'), panel.click('#openOpenAI')]);
  watch(page, 'ChatGPT & Codex');
  await page.waitForSelector('#load');
  check('the panel opens the ChatGPT and Codex exporter in its own extension tab', page.url().endsWith('/openai.html'));
  const cloudOrigin = 'https://codex-cloud-backend.chatgpt.com';
  await page.route(/^https:\/\/(?:codex-cloud-backend\.)?chatgpt\.com\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).protocol + '//' + new URL(page.url()).host,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization,chatgpt-account-id,chatgpt-project-id'
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    calls.push({ url, method: request.method(), auth: request.headers().authorization });
    const reply = (json) => route.fulfill({ status: 200, headers, json });
    if (url.pathname === '/api/auth/session') return reply({ accessToken: 'fixture' });
    if (url.pathname === '/backend-api/memories') return reply({ memories: [
      { id: 'one', content: 'Saved preference', updated_at: '2026-01-01', private: 'not in archive' }
    ] });
    if (url.pathname === '/backend-api/conversations') {
      const archived = url.searchParams.get('is_archived') === 'true';
      return reply({ items: [{ id: archived ? 'old' : 'new', title: archived ? 'Older' : 'Newer' }], total: 1 });
    }
    if (url.pathname === '/backend-api/gizmos/snorlax/sidebar') {
      const gizmo = { id: 'g-p-work', display: { name: 'Work' } };
      return reply({ items: allWeb ? [{ gizmo: { gizmo } }] : [], cursor: null });
    }
    if (url.pathname === '/backend-api/gizmos/g-p-work/conversations') return reply({ items: [{ id: 'project-chat' }] });
    if (url.pathname === '/backend-api/gizmos/g-p-work') return reply({
      gizmo: { instructions: 'Be direct' }, files: [{ id: 'file-brief', name: 'Brief.pdf' }]
    });
    if (emptyCloud && url.pathname === '/backend-api/files/library/nodes') return reply({
      items: Array.from({ length: 101 }, (_, i) => ({ id: 'libfile_' + i, file_id: 'file-' + i, name: 'Book ' + i }))
    });
    if (emptyCloud && url.pathname === '/backend-api/my/recent/image_gen') return reply({
      items: [{ file_id: 'file-1' }, { file_id: 'file-image' }]
    });
    if (url.pathname === '/backend-api/files/library/nodes') return reply({
      items: [{ id: 'libfile_1', kind: 'file', file_id: 'file-lib', name: 'Book.xlsx' }], cursor: null
    });
    if (url.pathname === '/backend-api/my/recent/image_gen') return reply({ items: [], cursor: null });
    if (url.pathname.startsWith('/backend-api/files/download/')) {
      const id = url.pathname.split('/').pop();
      return reply({ download_url: '/backend-api/estuary/content?id=' + id + '&sig=private' });
    }
    if (url.pathname === '/backend-api/estuary/content') {
      return route.fulfill({ status: 200, headers, contentType: 'application/octet-stream',
        body: Buffer.from(url.searchParams.get('id') === 'file-brief' ? '%PDF-1.7 bytes for file-brief\n%%EOF'
          : 'bytes for ' + url.searchParams.get('id')) });
    }
    if (url.pathname.startsWith('/backend-api/conversation/')) {
      const id = url.pathname.split('/').pop();
      const data = chat(id, id === 'old');
      data.mapping.user.message.metadata.attachments[0].id = 'file-upload';
      data.mapping.user.message.content.parts[1].asset_pointer = 'sediment://file-upload';
      data.mapping.answer.message.metadata = { writing_blocks: { a: { title: 'Memo', content: 'Final draft' } } };
      return reply(data);
    }
    if (url.pathname === '/backend-api/wham/environments') return reply([]);
    if (cloudThreads && url.pathname === '/api/codex-cloud/v1/environment-configs') {
      if (url.searchParams.get('scope') === 'workspace') return reply({ data: [] });
      return reply({ data: { items: [{ environmentConfigId: 'config', name: 'Example', setup_script: 'NEVER' }] } });
    }
    if (url.origin === cloudOrigin && url.pathname === '/v1/threads') {
      return reply({ data: cloudThreads && url.searchParams.get('archived') === 'false'
        ? [{ id: 'thread', name: 'Review', environmentConfigId: 'config' }] : [] });
    }
    if (cloudThreads && url.origin === cloudOrigin && url.pathname === '/v2/threads/thread/turns') {
      return reply({ data: [{ id: 'turn', items: [
        { type: 'userMessage', content: [{ type: 'text', text: 'Check this' }] },
        { type: 'agentMessage', text: 'Done' }
      ] }] });
    }
    if (url.pathname === '/api/codex-cloud/v1/environment-configs') return reply({ data: [] });
    if (url.pathname.startsWith('/api/codex-cloud/')) return route.fulfill({ status: 404, headers, json: {} });
    if (url.pathname === '/backend-api/wham/tasks/list') {
      if (Number(url.searchParams.get('limit')) > 19) return route.fulfill({ status: 400, headers, json: {} });
      return reply({ items: !emptyCloud && url.searchParams.get('task_filter') === 'current' ? [task().task] : [], cursor: null });
    }
    if (url.pathname === '/backend-api/wham/tasks/task_a') return reply(task());
    if (url.pathname === '/backend-api/wham/tasks/task_a/turns') return reply(allWeb ? {
      current_turn_id: 'last', turn_mapping: {
        last: { parent: 'first', turn: task().current_assistant_turn },
        first: { parent: null, turn: task().current_user_turn }
      }
    } : {});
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
  data.mapping.user.message.metadata.attachments[0].id = 'file-offline';
  data.mapping.user.message.content.parts[1].asset_pointer = 'file-service://file-offline';
  const zip = new JSZip();
  zip.file('conversations.json', JSON.stringify([data]));
  zip.file('file-offline-list.csv', 'a,b,c');
  await page.setInputFiles('#chats', { name: 'data.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await page.waitForSelector('#rows li');
  await page.selectOption('#format', 'pdf');
  await page.click('#saveAll');
  check('ChatGPT files print as inert text with no web access',
    await page.evaluate(() => window.__printCalls === 1 && !document.querySelector('#printable img, #rows img')
      && document.querySelector('#printable').textContent.includes('Ready chat1')) && !calls.length);
  await page.selectOption('#format', 'markdown');
  const offline = await JSZip.loadAsync((await download('#saveAll')).data);
  check('a single offline chat includes the referenced ZIP file without site permission',
    (await offline.file(/\/files\/list\.csv$/)[0].async('string')) === 'a,b,c' && !calls.length);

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
  check('the visible version and exporter build match the ZIP manifest',
    manifest.appVersion === require('../../package.json').version && /^[a-f0-9]{12}$/.test(manifest.exporterBuild) &&
    await page.textContent('#exporterBuild') === 'v' + manifest.appVersion + ' · ' + manifest.exporterBuild);
  const completion = await page.textContent('#status');
  check('the ZIP summary identifies the running build and which part holds the root manifest',
    completion.includes(manifest.exporterBuild) && completion.includes(manifest.parts.at(-1)));
  const saved = await history.file(manifest.saved[0].path).async('string');
  check('web history saves active and archived transcripts, a manifest and optional summaries',
    manifest.saved.length === 2 && manifest.saved.some((item) => item.path.startsWith('Archived/'))
      && manifest.saved.some((item) => item.path.startsWith('Active/')) && saved.includes('Checking totals')
      && !/NEVER|Other branch/.test(saved));
  check('a shared upload is downloaded once, alongside each Canvas and transcript',
    manifest.files.saved === 3 && manifest.files.missing === 0 && history.file(/\/Memo\.md$/).length === 2 &&
    (await history.file(/\/list\.csv$/)[0].async('string')) === 'bytes for file-upload' && !JSON.stringify(manifest).includes('sig='));

  await page.uncheck('#includeFiles');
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
  allWeb = true;
  await page.click('[data-source="all"]');
  await page.check('#includeFiles');
  await page.click('#load');
  await page.waitForSelector('#rows li:nth-child(6)');
  const taskLists = calls.filter(({ url }) => url.pathname === '/backend-api/wham/tasks/list');
  check('Codex cloud and All web data use smaller pages for both Codex lists',
    taskLists.length === 4 && taskLists.every(({ url }) => url.searchParams.get('limit') === '19') &&
    taskLists.map(({ url }) => url.searchParams.get('task_filter')).join() === 'current,archived,current,archived');
  await page.selectOption('#kind', 'file');
  check('the type filter includes a standalone Library file', (await page.locator('#rows li').count()) === 1 &&
    (await page.textContent('#rows')).includes('Book.xlsx'));
  await page.selectOption('#kind', 'all');
  const full = await JSZip.loadAsync((await download('#saveAll')).data);
  const report = JSON.parse(await full.file('manifest.json').async('string'));
  check('one web download includes project chats, instructions, project and Library files and Codex changes',
    report.saved.length === 6 && !report.failures.length && !report.warnings.length &&
    !report.saved.find((item) => item.source === 'codex').warnings.length &&
    full.file(/^Projects\/Work\/chats\/.+\.json$/).length === 1 &&
    full.file('Projects/Work/manifest.json') &&
    await full.file('Projects/Work/instructions.md').async('string') === 'Be direct' &&
    await full.file('Projects/Work/files/Brief.pdf').async('string') === '%PDF-1.7 bytes for file-brief\n%%EOF' &&
    await full.file('Library/Book.xlsx').async('string') === 'bytes for file-lib' &&
    full.file(/^Codex\/Active\/.*Changes\.diff$/).length === 1);
  check('only Cloud and combined lists request thread permission, signed file downloads receive no bearer token',
    await page.evaluate(() => window.grants.length === 5 && window.grants.every((origins, i) =>
      origins.join() === 'https://chatgpt.com/*,https://files.oaiusercontent.com/*' +
        (i < 3 ? '' : ',https://codex-cloud-backend.chatgpt.com/*')))
      && calls.filter(({ url }) => url.origin === cloudOrigin).length === 4
      && calls.every((req) => req.method === 'GET' && (['/api/auth/session', '/backend-api/estuary/content'].includes(req.url.pathname)
        ? !req.auth : req.auth === 'Bearer fixture')));
  await page.fill('#zipFilename', 'Workspace');
  const onlyFiles = await download('#onlyFiles');
  const files = await JSZip.loadAsync(onlyFiles.data);
  check('files-only keeps the PDF and omits transcripts and memory', onlyFiles.name === 'Workspace.zip' &&
    files.file('Projects/Work/files/Brief.pdf') && !files.file('memory.json') &&
    !files.file(/^Projects\/Work\/chats\/.+\.json$/).length);
  const project = await JSZip.loadAsync((await download('#saveProject')).data);
  check('whole project has a chat, project files, instructions and a separate manifest',
    project.file('Projects/Work/manifest.json') && project.file('Projects/Work/instructions.md') &&
    project.file('Projects/Work/files/Brief.pdf') && project.file(/^Projects\/Work\/chats\/.+\.json$/).length === 1 &&
    !project.file('Library/Book.xlsx'));
  const previous = { appVersion: '0.1.2', exporterBuild: '0123456789ab', failures: [{ source: 'file', id: 'file-lib' }], saved: [
    { source: 'chatgpt', id: 'old', files: [{ fidelity: 'missing' }] }
  ] };
  await page.setInputFiles('#manifest', { name: 'manifest.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(previous)) });
  await page.waitForFunction(() => document.querySelectorAll('#rows input:checked').length === 2);
  const selection = await page.textContent('#status');
  check('previous and active exporter versions are shown before retry', selection.includes('v0.1.2 · 0123456789ab') &&
    selection.includes(await page.textContent('#exporterBuild')));
  await page.click('#retryFailures');
  check('retry can isolate failures while excluding saved rows with missing attachments',
    await page.locator('#rows input:checked').count() === 1 && (await page.locator('#rows li:has(input:checked)').textContent()).includes('Book.xlsx'));
  await page.click('#retry');
  const recovered = await JSZip.loadAsync((await download('#save')).data);
  check('previous manifest selects only known incomplete entries', recovered.file('Library/Book.xlsx') &&
    JSON.parse(await recovered.file('manifest.json').async('string')).saved.length === 2);
  await page.selectOption('#kind', 'file');
  const accountFile = await download('#everything');
  const account = await JSZip.loadAsync(accountFile.data);
  check('Export everything loads the whole account and includes saved memories',
    JSON.parse(await account.file('manifest.json').async('string')).saved.length === 6 &&
    JSON.stringify(JSON.parse(await account.file('memory.json').async('string'))) ===
      JSON.stringify([{ id: 'one', content: 'Saved preference', updated_at: '2026-01-01' }]));
  const beforeVerify = calls.length;
  await page.click('#verification > summary');
  await page.setInputFiles('#verifyParts', { name: accountFile.name, mimeType: 'application/zip', buffer: accountFile.data });
  await page.waitForSelector('#verifyResult:not([hidden])', { timeout: 6000 });
  check('checking an account ZIP stays offline and verifies original bytes separately from transcripts',
    calls.length === beforeVerify && (await page.textContent('#verifyHeading')).includes('3 of 3'));
  await page.click('#verifyLive');
  await page.waitForSelector('#liveResult:not([hidden])', { timeout: 6000 });
  const summary = JSON.parse((await download('#verifyReport')).data.toString());
  check('the archive label and report identify the exporter version and build', summary.archive.exporterBuild === manifest.exporterBuild &&
    summary.archive.appVersion === manifest.appVersion && (await page.textContent('#verifyBuild')).includes(manifest.exporterBuild));
  check('a separate workspace comparison checks fresh original hashes and task IDs without exporting memory again',
    summary.comparison.matchedOriginals === 3 && summary.comparison.tasks === 1 && !summary.comparison.absentTasks &&
    calls.length > beforeVerify && calls.slice(beforeVerify).every(({ url, method }) =>
      method === 'GET' && !url.pathname.endsWith('/memories')));
  check('a counts-only report omits titles, IDs, paths, file hashes and contents',
    !/file-brief|Book.xlsx|task_a|\.pdf|fixture|[a-f0-9]{64}|Saved preference/.test(JSON.stringify(summary)));
  await page.click('#verification > summary');
  emptyCloud = true;
  await page.click('#load');
  await page.waitForSelector('#codexNotice:not([hidden])');
  check('empty Codex lists explain a populated web total without reporting a request failure',
    await page.textContent('#total') === '106 web items loaded' &&
    await page.textContent('#chatgptCounts') === 'ChatGPT chats 3 · ChatGPT projects 1 · Library files 101 · Images 1' &&
    await page.textContent('#codexCounts') === 'Codex cloud tasks 0 · Codex environments 0' &&
    await page.isHidden('#warnings') && await page.locator('#rows li').count() === 100);
  await page.selectOption('#kind', 'codex');
  check('the Codex filter shows zero matches without changing loaded totals',
    await page.textContent('#count') === '0 selected of 0 matches' && await page.isDisabled('#saveAll') &&
    await page.textContent('#total') === '106 web items loaded');
  await page.click('[data-source="codex"]');
  emptyCloud = false;
  await page.click('#load');
  await page.waitForSelector('#rows li');
  check('the cloud-only list shows tasks without stale combined totals or notices',
    await page.isHidden('#chatgptCounts') && await page.isHidden('#codexNotice') &&
    (await page.textContent('#codexCounts')).includes('Codex cloud tasks 1'));
  emptyCloud = true;
  await page.click('#load');
  await page.waitForSelector('#codexNotice:not([hidden])');
  check('an empty Codex reload clears the old task and download actions',
    await page.isHidden('#history') && await page.isHidden('#actions') &&
    await page.locator('#rows li').count() === 0 && await page.isHidden('#warnings'));
  cloudThreads = true;
  await page.click('#load');
  await page.waitForSelector('#rows li:nth-child(2)');
  const threads = await JSZip.loadAsync((await download('#saveAll')).data);
  const thread = JSON.parse(await threads.file('Codex/Example/Active/Review.json').async('string'));
  check('a Cloud thread and its environment export when dashboard lists are empty',
    await page.isHidden('#codexNotice') && thread.messages.map((m) => m.text).join() === 'Check this,Done' &&
    !(await threads.file('Codex/Example/environment.json').async('string')).includes('NEVER'));
  const beforeOptOut = calls.length;
  await page.uncheck('#cloudThreads');
  await page.click('#load');
  await page.waitForSelector('#rows li');
  check('disabling Cloud threads clears old results and skips the permission and all thread requests',
    await page.locator('#rows li').count() === 1 && (await page.textContent('#warnings')).includes('excluded') &&
    await page.evaluate(() => window.grants.at(-1).length === 2) &&
    calls.slice(beforeOptOut).every(({ url }) => url.origin !== cloudOrigin));
  const beforeMismatch = calls.length;
  await page.evaluate(() => { document.documentElement.dataset.version = '0.1.2'; });
  await page.click('#load');
  check('a mismatched exporter tab gives reload instructions before any web reads',
    calls.length === beforeMismatch && (await page.textContent('#status')).includes('Reload DownloadMyThings'));
  await page.close();
};
