// A full extension tab survives popup closure. Everything related to this
// selection (including local File handles) lives only in this page.
(function () {
  const $ = (id) => document.getElementById(id);
  const tabId = Number(location.hash.slice(1));
  const selected = new Set();
  let source = 'chatgpt';
  let rows = [];
  let shown = [];
  let warnings = [];
  let job;
  let pageSize;
  const includeFiles = () => $('includeFiles').checked && $('format').value !== 'pdf';

  function status(message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }

  function report(message, percent) {
    status(message);
    if (percent === undefined) $('progress').removeAttribute('value');
    else $('progress').value = percent;
  }

  // Call permissions.request synchronously from the user's click. The user
  // can always use a file without granting access to chatgpt.com.
  function requestSite() {
    return new Promise((resolve, reject) => {
      if (!chrome.permissions?.request) {
        reject(new Error(t('This browser cannot request site access. Use a file or a current desktop browser.')));
        return;
      }
      chrome.permissions.request({ origins: [DMT_CHATGPT_ORIGIN + '/*'] }, (granted) => {
        if (chrome.runtime.lastError || !granted) reject(new Error(t('Allow access to chatgpt.com to load web history.')));
        else resolve();
      });
    });
  }

  async function run(action) {
    if (job) return;
    job = new AbortController();
    $('controls').disabled = true;
    $('job').hidden = false;
    report(t('Working...'));
    try {
      await action(job.signal);
    } catch (error) {
      status(error.message, true);
    } finally {
      if (job.signal.aborted) status(t('Stopped. Any ZIP parts already downloaded remain on disk.'));
      job = null;
      $('job').hidden = true;
      $('controls').disabled = false;
      if ($('status').textContent || warnings.length) $('feedback').scrollIntoView({ block: 'nearest' });
    }
  }

  function updateCount() {
    $('count').textContent = t('{0} selected of {1} matches', selected.size, shown.length);
    $('all').checked = shown.length > 0 && selected.size === shown.length;
    $('all').indeterminate = selected.size > 0 && selected.size < shown.length;
    $('all').disabled = $('saveAll').disabled = !shown.length;
    $('save').disabled = !selected.size;
  }

  function renderRows() {
    const list = $('rows');
    const scroll = list.scrollTop;
    list.replaceChildren();
    for (const row of shown.slice(0, pageSize)) {
      const li = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = selected.has(row.key);
      box.addEventListener('change', () => {
        if (box.checked) selected.add(row.key);
        else selected.delete(row.key);
        updateCount();
      });
      const title = document.createElement('span');
      title.dir = 'auto';
      title.className = 'grow';
      title.textContent = row.title;
      const detail = document.createElement('small');
      const scope = row.archived == null ? t('Unclassified') : row.archived ? t('Archived') : t('Active');
      const date = row.updated_at || row.created_at;
      const type = source === 'all' ? $('kind').querySelector('[value="' + row.source + '"]').textContent : '';
      detail.textContent = [type, row.project?.title, ...(row.folders || []).map((folder) => folder.title),
        !['file', 'project'].includes(row.source) && scope, date && new Date(date).toLocaleDateString(dmtLocaleTag())]
        .filter(Boolean).join(' · ');
      label.append(box, title, detail);
      li.append(label);
      list.append(li);
    }
    list.scrollTop = scroll;
    $('more').hidden = shown.length <= pageSize;
    updateCount();
  }

  function filterRows() {
    selected.clear(); // never export a hidden selection
    const term = $('search').value.toLowerCase();
    const scope = $('scope').value;
    const kind = $('kind').value;
    const files = includeFiles();
    shown = filterConversationsByUpdated(rows, $('from').value, $('to').value).filter((row) => {
      if (!files && ['project', 'file'].includes(row.source)) return false;
      if (kind !== 'all' && kind !== row.source) return false;
      const group = row.archived == null ? 'unknown' : row.archived ? 'archived' : 'active';
      return (scope === 'all' || scope === group) && (row.title + ' ' + (row.project?.title || '')).toLowerCase().includes(term);
    });
    pageSize = 100;
    $('rows').scrollTop = 0;
    renderRows();
  }

  function setRows(result, append = false) {
    const byId = new Map(append ? rows.map((row) => [row.key, row]) : []);
    for (const row of result.rows) {
      const key = row.source + ':' + row.id;
      byId.set(key, {
        ...row, key, title: String(row.title || row.id),
        created_at: openAITranscripts.date(row.created_at), updated_at: openAITranscripts.date(row.updated_at)
      });
    }
    rows = [...byId.values()].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
    warnings = append ? warnings.concat(result.warnings) : result.warnings;
    $('warnings').textContent = warnings.join(' ');
    $('warnings').hidden = !warnings.length;
    $('history').hidden = $('actions').hidden = !rows.length;
    $('total').textContent = tn('{n} item', '{n} items', rows.length);
    $('scope').value = $('kind').value = 'all';
    $('search').value = $('from').value = $('to').value = '';
    filterRows();
    status(rows.length || warnings.length ? '' : t('No history found.'));
  }

  function clear() {
    setRows({ rows: [], warnings: [] });
    $('url').value = '';
    $('printable').replaceChildren();
    status('');
  }

  function chooseSource(value) {
    clear();
    source = value;
    for (const button of document.querySelectorAll('[data-source]')) {
      button.setAttribute('aria-pressed', String(button.dataset.source === source));
    }
    $('web').hidden = source === 'local';
    $('local').hidden = source !== 'local';
    $('webTitle').textContent = source === 'all' ? t('All web data') : source === 'chatgpt' ? t('ChatGPT chats') : t('Codex cloud tasks');
    $('chooseChats').hidden = $('chooseExport').hidden = $('chatNote').hidden = source !== 'chatgpt';
    $('cloudNote').hidden = source !== 'codex' && source !== 'all';
    $('kind').hidden = $('allNote').hidden = source !== 'all';
  }

  async function loadWeb(signal, mode) {
    let target;
    if (mode === 'link') {
      target = openAITarget($('url').value.trim());
      if (!target) throw new Error(t('Use a chatgpt.com chat or Codex task link.'));
    }
    await requestSite();
    if (mode === 'tab') {
      const url = await new Promise((resolve) => chrome.tabs.get(tabId, (tab) => {
        resolve(chrome.runtime.lastError ? '' : tab?.url);
      }));
      target = openAITarget(url);
      if (!target) throw new Error(t('The original tab must show a chatgpt.com chat or Codex task.'));
    }
    const client = await createOpenAIClient(signal);
    if (target) {
      const data = await client.detail(target);
      if (signal.aborted) return;
      const info = data.task || data;
      chooseSource(target.source);
      setRows({
        warnings: [],
        rows: [{ ...target, title: info.title, archived: info.is_archived ?? info.archived,
          created_at: info.create_time ?? info.created_at, updated_at: info.update_time ?? info.updated_at, cached: data }]
      });
      selected.add(rows[0].key);
      renderRows();
    } else {
      const result = await client.list(source, (count) => report(t('Found {0} items…', count)));
      if (!signal.aborted) setRows(result);
    }
  }

  function picker(button, input, reader) {
    $(button).addEventListener('click', () => $(input).click());
    $(input).addEventListener('change', () => {
      const files = Array.from($(input).files);
      $(input).value = '';
      if (!files.length) return;
      run(async (signal) => {
        const result = await reader(files, signal, (count) => report(t('Found {0} items…', count)));
        if (!signal.aborted) setRows(result, source === 'local');
      });
    });
  }

  async function save(signal, items) {
    if (!items.length) return;
    const options = {
      format: $('format').value, includeThinking: $('thinking').checked,
      includeMetadata: $('metadata').checked, includeTools: $('tools').checked, includeFiles: includeFiles()
    };
    const web = items.some((item) => !item.read && (!item.cached || options.includeFiles));
    const client = web ? await createOpenAIClient(signal) : null;
    if (options.format === 'pdf') {
      const pages = $('printable');
      pages.replaceChildren();
      try {
        for (const [index, row] of items.entries()) {
          report(t('Loading {0} of {1}...', index + 1, items.length), 100 * index / items.length);
          const file = await openAIFile(row, options, client);
          if (signal.aborted) return;
          const article = document.createElement('article');
          article.dir = 'auto';
          article.textContent = file.content; // never interpret chat HTML or load remote images
          pages.append(article);
        }
        status(t('Choose “Save as PDF” in the print dialog.'));
        window.print();
      } catch (error) {
        pages.replaceChildren();
        throw error;
      }
    } else {
      const single = items.length === 1 ? await openAIFile(items[0], options, client) : null;
      if (signal.aborted) return;
      if (single?.ext && !single.files.length) {
        const name = single.base + '.' + single.ext;
        downloadFile(single.content, name, single.type);
        status([t('Saved {0}', name), ...single.record.warnings].join(' '), !!single.record.warnings.length);
        return;
      }
      const result = await exportOpenAIZip(items, options, client, { signal, report, warnings, single });
      if (!result) return;
      const { saved, missing, incomplete } = result.files;
      const problems = missing || incomplete || result.warnings.length || result.failures.length || result.saved.some((item) => item.warnings.length);
      let message = t('Saved {0} of {1} in {2}.', result.saved.length, items.length,
        tn('{n} ZIP file', '{n} ZIP files', result.parts.length));
      if (saved || missing) message += ' ' + t('Files saved {0}, missing {1}, incomplete {2}.', saved, missing, incomplete);
      if (problems) message += ' ' + t('See manifest.json for warnings and failures.');
      status(message, Boolean(problems));
    }
  }

  for (const button of document.querySelectorAll('[data-source]')) {
    button.addEventListener('click', () => {
      if (button.dataset.source !== source) chooseSource(button.dataset.source);
    });
  }
  $('openTab').hidden = !Number.isInteger(tabId) || tabId <= 0;
  $('openTab').addEventListener('click', () => run((signal) => loadWeb(signal, 'tab')));
  $('load').addEventListener('click', () => run((signal) => loadWeb(signal, 'all')));
  $('byLink').addEventListener('click', () => run((signal) => loadWeb(signal, 'link')));
  picker('chooseChats', 'chats', readChatGPTFiles);
  picker('chooseExport', 'exportFolder', readChatGPTFiles);
  picker('chooseFolder', 'folder', indexCodexFiles);
  picker('chooseFiles', 'files', indexCodexFiles);
  $('clear').addEventListener('click', clear);
  for (const id of ['search', 'scope', 'kind', 'from', 'to']) $(id).addEventListener('input', filterRows);
  let filesShown = includeFiles();
  function fileSettings() {
    const files = includeFiles();
    $('includeFiles').disabled = $('format').value === 'pdf';
    $('fileHint').hidden = !files;
    $('transcriptHint').hidden = files;
    for (const kind of ['project', 'file']) $('kind').querySelector('[value="' + kind + '"]').disabled = !files;
    if (!files && ['project', 'file'].includes($('kind').value)) $('kind').value = 'all';
    if (files !== filesShown && source === 'all' && rows.length) filterRows();
    filesShown = files;
  }
  for (const id of ['includeFiles', 'format']) $(id).addEventListener('change', fileSettings);
  fileSettings();
  $('more').addEventListener('click', () => { pageSize += 100; renderRows(); });
  $('all').addEventListener('change', () => {
    selected.clear();
    if ($('all').checked) for (const row of shown) selected.add(row.key);
    renderRows();
  });
  $('save').addEventListener('click', () => run((signal) => save(signal, shown.filter((row) => selected.has(row.key)))));
  $('saveAll').addEventListener('click', () => run((signal) => save(signal, shown)));
  $('stop').addEventListener('click', () => job?.abort());
  window.addEventListener('afterprint', () => $('printable').replaceChildren());
})();
