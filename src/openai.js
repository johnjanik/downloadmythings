// A full extension tab survives popup closure. Everything related to this
// selection (including local File handles) lives only in this page.
(function () {
  const $ = (id) => document.getElementById(id);
  const build = openAIVerify.buildLabel({ appVersion: document.documentElement.dataset.version,
    exporterBuild: document.documentElement.dataset.build });
  $('exporterBuild').textContent = build;
  const tabId = Number(location.hash.slice(1));
  const selected = new Set();
  let source = 'chatgpt';
  let rows = [];
  let shown = [];
  let warnings = [];
  let job;
  let lastResult;
  const standalone = (row) => ['project', 'file', 'environment', 'folder'].includes(row.source);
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

  // A tab can outlive an unpacked extension reload. Check synchronously
  // so a site permission prompt can still run during the user's click.
  function currentPage() {
    try {
      if (chrome.runtime.getManifest().version === document.documentElement.dataset.version) return true;
    } catch (error) { /* the browser invalidated this tab */ }
    status(t('This tab no longer matches the installed extension. Reload DownloadMyThings and open ChatGPT & Codex in a new tab.'), true);
    $('feedback').scrollIntoView({ block: 'nearest' });
    return false;
  }

  // Call permissions.request synchronously from the user's click. The user
  // can always use a file without granting access to chatgpt.com.
  function requestSite(cloudThreads = false) {
    return new Promise((resolve, reject) => {
      if (!chrome.permissions?.request) {
        reject(new Error(t('This browser cannot request site access. Use a file or a current desktop browser.')));
        return;
      }
      const origins = [DMT_CHATGPT_ORIGIN + '/*', 'https://files.oaiusercontent.com/*'];
      if (cloudThreads) origins.push(DMT_CODEX_ORIGIN + '/*');
      chrome.permissions.request({ origins }, (granted) => {
        if (chrome.runtime.lastError || !granted) reject(new Error(cloudThreads
          ? t('Allow the requested sites or turn off Include Codex Cloud threads and try again.')
          : t('Allow access to chatgpt.com to load web history.')));
        else resolve();
      });
    });
  }

  async function run(action, scrollToWarnings = true) {
    if (job || !currentPage()) return;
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
      if ($('status').textContent || (scrollToWarnings && !$('warnings').hidden)) $('feedback').scrollIntoView({ block: 'nearest' });
    }
  }

  function updateCount() {
    $('count').textContent = t('{0} selected of {1} matches', selected.size, shown.length);
    $('all').checked = shown.length > 0 && selected.size === shown.length;
    $('all').indeterminate = selected.size > 0 && selected.size < shown.length;
    $('all').disabled = $('saveAll').disabled = !shown.length;
    $('save').disabled = !selected.size;
    $('onlyFiles').disabled = !shown.length;
    $('onlyChats').disabled = !shown.some((row) => !standalone(row));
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
      detail.textContent = [type, row.project?.title, row.environment?.title, ...(row.folders || []).map((folder) => folder.title),
        row.source === 'folder' && tn('{n} file', '{n} files', row.files.length),
        !standalone(row) && scope, date && new Date(date).toLocaleDateString(dmtLocaleTag())]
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
      if (!files && standalone(row)) return false;
      if (!$('includeKnowledge').checked && ['file', 'folder'].includes(row.source)) return false;
      if (kind !== 'all' && kind !== row.source) return false;
      const group = row.archived == null ? 'unknown' : row.archived ? 'archived' : 'active';
      return (scope === 'all' || scope === group) &&
        [row.title, row.project?.title, row.environment?.title].join(' ').toLowerCase().includes(term);
    });
    pageSize = 100;
    $('rows').scrollTop = 0;
    renderRows();
  }

  // Count the entire deduplicated list. Filters and Show more only change
  // the matches below, never the number loaded from each source.
  function showTotals() {
    const web = source === 'all' || source === 'codex';
    $('total').textContent = web ? tn('{n} web item loaded', '{n} web items loaded', rows.length)
      : tn('{n} item', '{n} items', rows.length);
    $('sourceCounts').hidden = !web || !rows.length;
    if ($('sourceCounts').hidden) return;
    const counts = { chatgpt: 0, project: 0, file: 0, image: 0, codex: 0, environment: 0 };
    for (const row of rows) counts[row.source === 'file' && row.image ? 'image' : row.source]++;
    $('chatgptCounts').hidden = source !== 'all';
    $('chatgptCounts').textContent = t('ChatGPT chats {0} · ChatGPT projects {1} · Library files {2} · Images {3}',
      counts.chatgpt, counts.project, counts.file, counts.image);
    $('codexCounts').textContent = t('Codex cloud tasks {0} · Codex environments {1}', counts.codex, counts.environment);
  }

  function setRows(result, append = false) {
    lastResult = null;
    $('retry').hidden = $('retryFailures').hidden = true;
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
    $('codexNotice').textContent = result.codexNotice || '';
    $('codexNotice').hidden = !result.codexNotice;
    const problems = warnings.filter((warning) => warning !== result.codexNotice);
    $('warnings').textContent = problems.join(' ');
    $('warnings').hidden = !problems.length;
    $('history').hidden = $('actions').hidden = !rows.length;
    showTotals();
    $('project').replaceChildren();
    for (const row of rows.filter((item) => ['project', 'environment', 'folder'].includes(item.source))) {
      const label = row.source === 'project' ? row.title : 'Codex · ' + row.title;
      $('project').add(new Option(label, row.key));
    }
    const localProjects = new Set();
    for (const row of rows) {
      if (row.source !== 'local' || !row.environment || localProjects.has(row.environment.id)) continue;
      localProjects.add(row.environment.id);
      $('project').add(new Option(t('Sessions for {0}', row.environment.title), row.key));
    }
    $('projectActions').hidden = !includeFiles() || !$('project').length;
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
    $('kind').hidden = $('allNote').hidden = $('everything').hidden = source !== 'all';
  }

  async function loadWeb(signal, mode) {
    let target;
    if (mode === 'link') {
      target = openAITarget($('url').value.trim());
      if (!target) throw new Error(t('Use a chatgpt.com chat or Codex task link.'));
    }
    const cloudThreads = mode === 'all' && (source === 'all' || source === 'codex') && $('cloudThreads').checked;
    await requestSite(cloudThreads);
    if (mode === 'tab') {
      const url = await new Promise((resolve) => chrome.tabs.get(tabId, (tab) => {
        resolve(chrome.runtime.lastError ? '' : tab?.url);
      }));
      target = openAITarget(url);
      if (!target) throw new Error(t('The original tab must show a chatgpt.com chat or Codex task.'));
    }
    const client = await createOpenAIClient(signal, { cloudThreads });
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

  function offerRetries(manifest) {
    const all = openAIRetryRows(rows, manifest);
    const failed = openAIRetryRows(rows, manifest, true);
    lastResult = manifest;
    $('retry').hidden = !all.matches.length;
    $('retryFailures').hidden = !failed.matches.length || failed.matches.length === all.matches.length;
    return { all, failed };
  }

  function selectIncomplete(manifest, failuresOnly = false) {
    const { all, failed } = offerRetries(manifest);
    const { matches, unmatched } = failuresOnly ? failed : all;
    $('includeFiles').checked = $('includeKnowledge').checked = true;
    if ($('format').value === 'pdf') $('format').value = 'markdown';
    $('scope').value = $('kind').value = 'all';
    $('search').value = $('from').value = $('to').value = '';
    fileSettings();
    filterRows();
    for (const row of matches) selected.add(row.key);
    renderRows();
    const previous = openAIVerify.buildLabel(manifest);
    const versions = previous ? t('Backup created with {0}. Active exporter {1}.', previous, build) + ' ' : '';
    const selection = failuresOnly
      ? t('Selected {0} failed items. {1} were absent from this history. Review the selection and use Download selected.', matches.length, unmatched)
      : t('Selected {0} incomplete items. {1} were absent from this history. Review the selection and use Download selected.', matches.length, unmatched);
    status(versions + selection, !!unmatched);
  }

  async function save(signal, items, mode) {
    if (!items.length) return;
    const options = {
      format: $('format').value, includeThinking: $('thinking').checked,
      includeMetadata: $('metadata').checked, includeTools: $('tools').checked, includeFiles: includeFiles() && mode !== 'chats',
      includeChats: mode !== 'files', accountLayout: source === 'all' || mode === 'project',
      zipFilename: $('zipFilename').value, historyRows: rows
    };
    for (const key of ['includeAttachments', 'includeInstructions', 'includeCode', 'includeSnippets',
      'includeKnowledge', 'extractArtifacts', 'flattenArtifacts', 'frontMatter']) options[key] = $(key).checked;
    if (mode === 'everything') {
      Object.assign(options, { includeFiles: true, includeKnowledge: true, includeInstructions: true,
        includeAttachments: true, extractArtifacts: true, includeCode: true, includeSnippets: true, includeMemory: true });
      if (options.format === 'pdf') options.format = 'markdown';
    }
    const web = items.some((item) => !item.read && !['folder', 'environment'].includes(item.source) && (!item.cached || options.includeFiles));
    const cloudThreads = $('cloudThreads').checked && items.some((row) => row.cloudThread);
    const client = web ? await createOpenAIClient(signal, { cloudThreads }) : null;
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
      if (options.includeChats && single?.ext && !single.files.length) {
        const name = single.base + '.' + single.ext;
        downloadFile(single.content, name, single.type);
        status([t('Saved {0}', name), ...single.record.warnings].join(' '), !!single.record.warnings.length);
        return;
      }
      const result = await exportOpenAIZip(items, options, client, { signal, report, warnings, single });
      if (!result) return;
      offerRetries(result);
      const { missing, incomplete, patchOnly } = result.files;
      const counts = result.counts;
      const problems = missing || incomplete || patchOnly || counts.extractedText || result.warnings.length || result.failures.length ||
        result.saved.some((item) => item.warnings.length);
      let message = t('Saved {0} of {1} in {2}.', result.saved.length, items.length,
        tn('{n} ZIP file', '{n} ZIP files', result.parts.length));
      if (options.includeFiles) {
        message += ' ' + t('Original files saved {0} ({1} bytes). Missing references {2}.',
          counts.originals, counts.originalBytes.toLocaleString(), missing);
        message += ' ' + t('Inline files {0}, reconstructed {1}, incomplete {2}, text fallbacks {3}, snippets {4}.',
          counts.inline, counts.reconstructed, incomplete, counts.extractedText, counts.snippets);
        if (patchOnly) message += ' ' + t('Only patches were saved for {0} source files. See patchPaths in artifacts.json.', patchOnly);
        if (result.skipped.length) message += ' ' + t('No matching files in {0} items.', result.skipped.length);
      }
      if (source === 'all' || source === 'codex') message += ' ' + t('Codex environments {0}, sessions {1}.', counts.environments, counts.codex);
      if (problems) {
        const errors = new Map();
        for (const item of [...result.saved, ...result.failures]) {
          for (const entry of item.files?.length ? item.files : [item]) {
            if (!entry.message) continue;
            const key = [entry.stage, entry.cloudStage, entry.message].filter(Boolean).join(' · ');
            errors.set(key, (errors.get(key) || 0) + 1);
          }
        }
        for (const [key, count] of [...errors].sort((a, b) => b[1] - a[1])) message += ' ' + count + ' × ' + key;
      }
      message += ' ' + t('Exported with {0}. Find manifest.json in {1}.', build, result.parts.at(-1));
      if (options.includeMemory && !result.memory) message += ' ' + t('Saved memories were unavailable.');
      status(message, Boolean(problems));
    }
  }

  setupBackupVerification({ run: (action) => run(action, false), report, status, compare: async (signal) => {
    const cloudThreads = $('cloudThreads').checked;
    await requestSite(cloudThreads);
    const client = await createOpenAIClient(signal, { cloudThreads });
    return inspectOpenAIWorkspace(client, signal, report);
  } });
  $('cloudThreads').addEventListener('change', clear);
  for (const button of document.querySelectorAll('[data-source]')) {
    button.addEventListener('click', () => {
      if (button.dataset.source !== source) chooseSource(button.dataset.source);
    });
  }
  $('openTab').hidden = !Number.isInteger(tabId) || tabId <= 0;
  $('openTab').addEventListener('click', () => run((signal) => loadWeb(signal, 'tab')));
  $('load').addEventListener('click', () => run((signal) => loadWeb(signal, 'all')));
  $('everything').addEventListener('click', () => run(async (signal) => {
    await loadWeb(signal, 'all');
    if (!signal.aborted) await save(signal, rows, 'everything');
  }));
  $('byLink').addEventListener('click', () => run((signal) => loadWeb(signal, 'link')));
  picker('chooseChats', 'chats', readChatGPTFiles);
  picker('chooseExport', 'exportFolder', readChatGPTFiles);
  picker('chooseFolder', 'folder', indexCodexFiles);
  picker('chooseFiles', 'files', indexCodexFiles);
  picker('chooseProject', 'projectFolder', indexCodexProject);
  $('clear').addEventListener('click', clear);
  for (const id of ['search', 'scope', 'kind', 'from', 'to']) $(id).addEventListener('input', filterRows);
  let filesShown = includeFiles();
  function fileSettings() {
    const files = includeFiles();
    $('includeFiles').disabled = $('format').value === 'pdf';
    $('fileHint').hidden = !files;
    $('onlyFiles').hidden = !files;
    $('onlyChats').hidden = !files;
    $('projectActions').hidden = !files || !$('project').length;
    $('zipLabel').hidden = $('format').value === 'pdf';
    $('frontMatterLabel').hidden = $('format').value !== 'markdown';
    $('transcriptHint').hidden = files;
    for (const kind of ['project', 'file', 'environment']) $('kind').querySelector('[value="' + kind + '"]').disabled = !files;
    if (!files && ['project', 'file', 'environment'].includes($('kind').value)) $('kind').value = 'all';
    if (files !== filesShown && rows.some(standalone)) filterRows();
    filesShown = files;
  }
  for (const id of ['includeFiles', 'format']) $(id).addEventListener('change', fileSettings);
  $('includeKnowledge').addEventListener('change', filterRows);
  fileSettings();
  $('more').addEventListener('click', () => { pageSize += 100; renderRows(); });
  $('all').addEventListener('change', () => {
    selected.clear();
    if ($('all').checked) for (const row of shown) selected.add(row.key);
    renderRows();
  });
  $('save').addEventListener('click', () => run((signal) => save(signal, shown.filter((row) => selected.has(row.key)))));
  $('saveAll').addEventListener('click', () => run((signal) => save(signal, shown)));
  $('onlyFiles').addEventListener('click', () => run((signal) => save(signal, shown, 'files')));
  $('onlyChats').addEventListener('click', () => run((signal) => save(signal, shown.filter((row) => !standalone(row)), 'chats')));
  $('saveProject').addEventListener('click', () => run((signal) => {
    const project = rows.find((row) => row.key === $('project').value);
    const items = rows.filter((row) => row === project ||
      (project.source === 'project' && row.project?.id === project.id) ||
      (project.source === 'environment' && row.environment?.id === project.id) ||
      (project.source === 'local' && row.environment?.id === project.environment.id));
    return save(signal, items, 'project');
  }));
  $('loadManifest').addEventListener('click', () => $('manifest').click());
  $('manifest').addEventListener('change', () => {
    const file = $('manifest').files[0];
    $('manifest').value = '';
    if (file) run(async () => selectIncomplete(JSON.parse(await file.text())));
  });
  $('retry').addEventListener('click', () => selectIncomplete(lastResult));
  $('retryFailures').addEventListener('click', () => selectIncomplete(lastResult, true));
  $('stop').addEventListener('click', () => job?.abort());
  window.addEventListener('afterprint', () => $('printable').replaceChildren());
})();
