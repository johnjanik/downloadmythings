// Also used in the offline checker, without a workspace comparison callback.
function setupBackupVerification({ run, status, report, compare, initial }) {
  const $ = (id) => document.getElementById(id);
  let archive, live, folder;

  function reset() {
    archive = live = folder = null;
    for (const prefix of ['verify', 'live', 'folder']) {
      $(prefix + 'Names').replaceChildren();
      $(prefix + 'Types').replaceChildren();
      $(prefix + 'Result').hidden = true;
      $(prefix + 'Details').open = false;
    }
    for (const id of ['folderCheck', 'workspaceCheck', 'verifyReport', 'verifyClear']) $(id).hidden = true;
    status('');
  }

  function table(id, types, fields) {
    const body = $(id);
    body.replaceChildren();
    for (const [type, counts] of Object.entries(types)) {
      const row = body.insertRow();
      row.insertCell().textContent = type;
      for (const field of fields) {
        const cell = row.insertCell();
        cell.textContent = counts[field]?.toLocaleString() ?? '—';
        if ((field === 'missingReferences' || field === 'unavailable') && counts[field]) cell.className = 'alert';
      }
    }
  }

  function problems(prefix, result) {
    const list = $(prefix + 'Names');
    list.replaceChildren();
    for (const entry of [...(result.issues || []), ...(result.missing || []), ...(result.edits || [])]) {
      const li = document.createElement('li');
      const reason = entry.fidelity === 'patch-only' && Array.isArray(entry.patchPaths)
        ? t('Patch only') + ' · ' + entry.patchPaths.join(' · ')
        : entry.reason || entry.message || t('Unavailable');
      li.textContent = [entry.name, reason].filter(Boolean).join(' · ');
      const paths = result.candidates?.get(entry);
      if (paths) li.textContent += ' · ' + t('Same filename in Library, contents may differ') + ' · ' + paths.join(' · ');
      list.append(li);
    }
    $(prefix + 'Details').hidden = !list.childElementCount;
  }

  function render(result) {
    archive = result;
    const s = result.summary;
    const build = openAIVerify.buildLabel(s);
    $('verifyBuild').hidden = !build;
    $('verifyBuild').textContent = build ? t('Backup created with {0}.', build) : '';
    $('verifyHeading').textContent = s.zip
      ? t('{0} of {1} listed originals verified', s.zip.verifiedOriginals, s.originals)
      : t('Manifest only · ZIP contents unchecked');
    $('verifySummary').textContent = (s.requested === null ? '' : t('Saved {0} of {1} items, including {2} ChatGPT chats.', s.saved, s.requested, s.chats) + ' ') +
      t('{0} ZIP parts expected. {1} original files with {2} distinct hashes. {3} missing references across the export.',
      s.parts, s.originals, s.distinctHashes, s.missingReferences) + ' ' +
      t('{0} original bytes listed.', s.originalBytes.toLocaleString());
    table('verifyTypes', s.types, ['listed', 'verified', 'missingReferences', 'patchOnly', 'snippets', 'nestedNames']);
    $('verifyCodex').textContent = t('ChatGPT projects {0}. Codex environments {1}, cloud tasks {2}, local sessions {3}, local project folders {4}.',
      s.chatgptProjects, s.codexEnvironments, s.codexTasks, s.localSessions, s.localProjects);
    if (!s.codexTasks && !s.localSessions && !s.localProjects) $('verifyCodex').textContent += ' ' +
      t('No Codex sessions or local source folders are recorded. To back up source files, use Local Codex → Add project folder… in the extension.');
    const alerts = [];
    if (s.zip?.issues) alerts.push(t('ZIP issues {0}.', s.zip.issues));
    if (s.zip?.extraParts) alerts.push(t('Unexpected ZIP parts {0}.', s.zip.extraParts));
    if (s.zip?.unreadableNested) alerts.push(t('Unreadable nested ZIP directories {0}.', s.zip.unreadableNested));
    if (s.zip?.sameNameReferences) alerts.push(t('Library files share a name with {0} missing references. Review the affected files below.', s.zip.sameNameReferences));
    if (s.conflictingEntries) alerts.push(t('Manifest conflicts {0}.', s.conflictingEntries));
    if (s.warnings) alerts.push(t('Export warnings {0}.', s.warnings));
    if (s.failed) alerts.push(t('Failed items {0}.', s.failed));
    if (s.incomplete) alerts.push(t('Incomplete copies or text fallbacks {0}.', s.incomplete));
    if (s.patchOnly) alerts.push(t('Only patches were saved for {0} source files. See patchPaths in artifacts.json.', s.patchOnly));
    if (s.legacyEdits) alerts.push(t('This older manifest counts {0} edits without complete source among the missing references. Other missing references {1}.',
      s.legacyEdits, s.missingReferences - s.legacyEdits));
    for (const [reason, count] of Object.entries(s.errors)) alerts.push(count + ' × ' + reason + '.');
    $('verifyIssues').textContent = alerts.join(' ');
    $('verifyIssues').classList.toggle('alert', !!alerts.length);
    problems('verify', result);
    $('verifyResult').hidden = $('verifyReport').hidden = $('verifyClear').hidden = false;
    $('folderCheck').hidden = !result.verified;
    $('workspaceCheck').hidden = !compare || !result.verified;
    status('');
  }

  $('verifyClear').addEventListener('click', reset);
  $('verifyChoose').addEventListener('click', () => $('verifyParts').click());
  $('verifyParts').addEventListener('change', () => {
    const parts = [...$('verifyParts').files];
    $('verifyParts').value = '';
    if (!parts.length) return;
    reset();
    run(async (signal) => {
      const json = parts.filter((file) => /\.json$/i.test(file.name));
      if (json.length) {
        if (parts.length !== 1 || parts[0].size > 32 * 1024 * 1024) throw new Error(t('Select all ZIP parts together, or one manifest.json by itself.'));
        const source = await parts[0].text();
        if (!signal.aborted) render(openAIVerify.inventory(JSON.parse(source)));
      } else {
        const result = await openAIVerify.check(parts, { signal, report });
        if (result && !signal.aborted) render(result);
      }
    });
  });
  $('verifyReport').addEventListener('click', () => {
    // Reports contain aggregate numbers only. Keep names, hashes, URLs,
    // conversations and workspace IDs in memory on this page.
    const data = JSON.stringify({ archive: archive.summary, folder: folder?.summary, comparison: live?.summary }, null, 2);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    link.download = 'backup-check.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
  $('verifyFolder').addEventListener('click', () => $('verifyFolderFiles').click());
  $('verifyFolderFiles').addEventListener('change', () => {
    const inputs = [...$('verifyFolderFiles').files];
    $('verifyFolderFiles').value = '';
    if (!inputs.length) return;
    run(async (signal) => {
      folder = null;
      $('folderResult').hidden = true;
      folder = await openAIVerify.compareFolder(archive, inputs, { signal, report });
      if (!folder || signal.aborted) return;
      const s = folder.summary;
      $('folderSummary').textContent = t('{0} of {1} files match verified originals. Matching project paths {2}. Unreadable files {3}.',
        s.matched, s.selected, s.projectPaths, s.unreadable);
      if (s.matchingProjectNames !== 1) $('folderSummary').textContent += ' ' +
        t('The backup lists {0} local projects with this folder name.', s.matchingProjectNames);
      table('folderTypes', s.types, ['selected', 'matched', 'projectPaths']);
      problems('folder', folder);
      $('folderResult').hidden = false;
      status('');
    });
  });
  if (compare) $('verifyLive').addEventListener('click', () => run(async (signal) => {
    live = null;
    $('liveResult').hidden = true;
    const current = await compare(signal);
    if (!current || signal.aborted) return;
    live = openAIVerify.compare(archive, current);
    const c = live.summary;
    $('liveSummary').textContent = t('{0} of {1} available originals match ZIP files by type, size and SHA-256. Unavailable references {2}. Absent items {3}. Failed items {4}. Warnings {5}.',
      c.matchedOriginals, c.availableOriginals, c.missingReferences, c.absentRows, c.failedRows, c.warnings);
    if (c.patchOnly) $('liveSummary').textContent += ' ' + t('Only patches were available for {0} source files.', c.patchOnly);
    table('liveTypes', c.types, ['available', 'matched', 'unavailable']);
    $('liveCodex').textContent = c.tasks || c.environments
      ? t('Missing task IDs {0} of {1}. Missing environment IDs {2} of {3}. A task record cannot verify a full source tree.',
        c.absentTasks, c.tasks, c.absentEnvironments, c.environments)
      : t('Codex coverage unknown. No cloud tasks or environments were returned. Local projects require their source folders.');
    problems('live', live);
    $('liveResult').hidden = false;
    status('');
  }));
  if (initial) render({ summary: initial });
}
