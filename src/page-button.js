// A download button on claude.ai's own pages: on a conversation it saves that
// conversation, on a project page it saves the whole project. It uses the
// export options last chosen in the panel.
//
// The button floats above the page instead of being wired into claude.ai's
// layout, so a redesign of the site cannot break it. Because it floats, it can
// sit on top of something the user wants to read: it can be dragged anywhere
// in the window, where it stays, and its "x" hides it. It carries its own
// inline styles because scripts injected after an install or update arrive
// without a stylesheet.

// ---- Where the button sits ------------------------------------------------
// The place is kept as a distance from the nearest side and from the nearest
// of top and bottom, so a button parked in a corner stays in that corner when
// the window changes size:  { side: 'left' | 'right', x, edge: 'top' | 'bottom', y }

var DMT_BUTTON_DEFAULT_POSITION = { side: 'right', x: 20, edge: 'bottom', y: 96 };
var DMT_BUTTON_MARGIN = 6;      // the closest the button may come to the window's edge
var DMT_BUTTON_DRAG_START = 5;  // pixels of movement that turn a press into a drag

// Whatever was stored, made safe to use
function dmtButtonPosition(stored) {
  var position = stored && typeof stored === 'object' ? stored : {};
  var number = function (value, fallback) { return Number.isFinite(value) && value >= 0 ? value : fallback; };
  return {
    side: position.side === 'left' ? 'left' : 'right',
    x: number(position.x, DMT_BUTTON_DEFAULT_POSITION.x),
    edge: position.edge === 'top' ? 'top' : 'bottom',
    y: number(position.y, DMT_BUTTON_DEFAULT_POSITION.y)
  };
}

// The same place, moved as little as needed for a button of this size to be
// wholly inside a window of this size
function dmtClampButtonPosition(position, size, viewport) {
  var p = dmtButtonPosition(position);
  var clamp = function (value, room) {
    return Math.round(Math.min(Math.max(value, DMT_BUTTON_MARGIN), Math.max(DMT_BUTTON_MARGIN, room - DMT_BUTTON_MARGIN)));
  };
  return { side: p.side, x: clamp(p.x, viewport.width - size.width), edge: p.edge, y: clamp(p.y, viewport.height - size.height) };
}

// Where a button dropped at this rectangle should be remembered
function dmtButtonPositionFromRect(rect, viewport) {
  var fromRight = viewport.width - rect.left - rect.width;
  var fromBottom = viewport.height - rect.top - rect.height;
  // A drop partly outside the window counts as right at its edge
  var position = {
    side: rect.left <= fromRight ? 'left' : 'right',
    x: Math.max(0, rect.left <= fromRight ? rect.left : fromRight),
    edge: rect.top <= fromBottom ? 'top' : 'bottom',
    y: Math.max(0, rect.top <= fromBottom ? rect.top : fromBottom)
  };
  return dmtClampButtonPosition(position, { width: rect.width, height: rect.height }, viewport);
}

(function () {
  if (typeof document === 'undefined') return; // loaded by a test: only the functions above are wanted
  var previous = globalThis.__dmtPageButton;
  if (previous && previous.isAlive()) return;

  function isAlive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch (error) {
      return false;
    }
  }
  globalThis.__dmtPageButton = { isAlive: isAlive };

  var BUTTON_ID = 'dmt-page-button';
  var NOTE_ID = 'dmt-page-button-note';
  var FONT = '600 13px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
  var DEFAULT_OPTIONS = { format: 'markdown', includeMetadata: true, extractArtifacts: true };
  var enabled = true;
  var busy = false;
  var position = dmtButtonPosition(null);
  var drag = null;          // the press or drag in progress
  var justDragged = false;  // the click that ends a drag must not start a download
  var resetTimer = null;
  var noteTimer = null;
  var pollTimer = null;

  // What the current page shows, from its address
  function pageTarget() {
    var chat = location.pathname.match(/^\/chat\/([0-9a-f-]{36})/i);
    if (chat) return { kind: 'conversation', id: chat[1] };
    var project = location.pathname.match(/^\/project\/([0-9a-f-]{36})/i);
    if (project) return { kind: 'project', id: project[1] };
    var session = location.pathname.match(/^\/code\/(session_[A-Za-z0-9]+)/);
    if (session) return { kind: 'code-session', id: session[1] };
    return null;
  }

  function idleLabel(target) {
    if (target.kind === 'code-session') return t('Download session');
    return target.kind === 'project' ? t('Download project') : t('Download chat');
  }

  function idleTitle(target) {
    var what = target.kind === 'project'
      ? t('DownloadMyThings: save this project (instructions, knowledge files and chats) as a ZIP.')
      : t('DownloadMyThings: save this conversation. Change the format in the export settings.');
    return what + '\n' + t('Drag to move it.');
  }

  function createIcon() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    ['M12 4v10', 'M7.5 10.5 12 15l4.5-4.5', 'M5 18.5h14'].forEach(function (d) {
      var path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    });
    return svg;
  }

  // The button is a pill holding two real buttons: the download action and a small "x"
  function part(button, role) {
    return button.querySelector('[data-role="' + role + '"]');
  }

  function paint(button, state) {
    button.dataset.state = state;
    // Mint with near-black text, as in the rest of the extension; red on failure
    button.style.background = state === 'error' ? '#B3261E' : '#9ED6C2';
    button.style.color = state === 'error' ? '#FFFFFF' : '#0B0D0E';
    button.style.opacity = state === 'idle' ? '0.88' : '1';
    part(button, 'action').style.cursor = state === 'working' ? 'progress' : 'pointer';
    part(button, 'dismiss').style.display = state === 'working' ? 'none' : '';
  }

  function viewport() {
    return { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
  }

  // Put a floating element at a remembered place, kept inside the window
  function place(element, wanted) {
    var p = dmtClampButtonPosition(wanted, { width: element.offsetWidth, height: element.offsetHeight }, viewport());
    var style = element.style;
    style.left = style.right = style.top = style.bottom = 'auto';
    style[p.side] = p.x + 'px';
    style[p.edge] = p.y + 'px';
  }

  function plainButton(role) {
    var element = document.createElement('button');
    element.type = 'button';
    element.dataset.role = role;
    var style = element.style;
    style.display = 'inline-flex';
    style.alignItems = 'center';
    style.gap = '6px';
    style.margin = '0';
    style.border = 'none';
    style.background = 'transparent';
    style.color = 'inherit';
    style.font = 'inherit';
    style.cursor = 'pointer';
    return element;
  }

  function pill(id) {
    var element = document.createElement('div');
    element.id = id;
    var style = element.style;
    style.position = 'fixed';
    style.zIndex = '2147483000';
    style.display = 'inline-flex';
    style.alignItems = 'center';
    style.borderRadius = '999px';
    style.font = FONT;
    style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.35), inset 0 0.5px 0 rgba(255, 255, 255, 0.55)';
    style.userSelect = 'none';
    return element;
  }

  function createButton() {
    var button = pill(BUTTON_ID);
    button.style.transition = 'opacity 0.15s';
    button.style.touchAction = 'none'; // a finger on the button drags it instead of scrolling the page

    var action = plainButton('action');
    action.style.padding = '8px 4px 8px 13px';
    action.style.borderRadius = '999px 0 0 999px';
    var label = document.createElement('span');
    label.dataset.role = 'label';
    action.append(createIcon(), label);

    var dismiss = plainButton('dismiss');
    dismiss.textContent = '\u00d7';
    dismiss.title = t('Hide this button');
    dismiss.setAttribute('aria-label', t('Hide this button'));
    dismiss.style.padding = '7px 11px 9px 5px';
    dismiss.style.borderRadius = '0 999px 999px 0';
    dismiss.style.fontSize = '15px';
    dismiss.style.opacity = '0.6';
    dismiss.addEventListener('mouseenter', function () { dismiss.style.opacity = '1'; });
    dismiss.addEventListener('mouseleave', function () { dismiss.style.opacity = '0.6'; });

    button.append(action, dismiss);
    paint(button, 'idle');

    button.addEventListener('mouseenter', function () { button.style.opacity = '1'; });
    button.addEventListener('mouseleave', function () { if (button.dataset.state === 'idle') button.style.opacity = '0.88'; });
    button.addEventListener('pointerdown', onPointerDown);
    // The click that ends a drag belongs to the drag, not to either button
    button.addEventListener('click', function (event) {
      if (!justDragged) return;
      justDragged = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    action.addEventListener('click', onClick);
    dismiss.addEventListener('click', onDismiss);
    return button;
  }

  function show(target) {
    var button = document.getElementById(BUTTON_ID);
    if (!button) {
      button = createButton();
      (document.body || document.documentElement).appendChild(button);
      place(button, position);
    }
    button.dataset.kind = target.kind;
    if (button.dataset.state === 'idle') {
      var label = idleLabel(target);
      if (part(button, 'label').textContent !== label) {
        part(button, 'label').textContent = label;
        if (!drag) place(button, position); // a longer label must still fit in the window
      }
      part(button, 'action').title = idleTitle(target);
    }
  }

  function hide() {
    var button = document.getElementById(BUTTON_ID);
    if (button) button.remove();
  }

  // ---- Moving it -----------------------------------------------------------

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    var button = document.getElementById(BUTTON_ID);
    if (!button || drag) return;
    var rect = button.getBoundingClientRect();
    drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top, moved: false };
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
  }

  function onPointerMove(event) {
    var button = document.getElementById(BUTTON_ID);
    if (!drag || !button || event.pointerId !== drag.pointerId) return;
    var dx = event.clientX - drag.startX;
    var dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) < DMT_BUTTON_DRAG_START && Math.abs(dy) < DMT_BUTTON_DRAG_START) return;
    drag.moved = true;
    event.preventDefault();
    button.style.cursor = 'grabbing';
    part(button, 'action').style.cursor = 'grabbing';
    // Follow the pointer, but never leave the window
    var size = { width: button.offsetWidth, height: button.offsetHeight };
    var free = dmtClampButtonPosition({ side: 'left', x: drag.left + dx, edge: 'top', y: drag.top + dy }, size, viewport());
    var style = button.style;
    style.right = style.bottom = 'auto';
    style.left = free.x + 'px';
    style.top = free.y + 'px';
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerUp, true);
    var moved = drag.moved;
    drag = null;
    var button = document.getElementById(BUTTON_ID);
    if (!moved || !button) return;

    button.style.cursor = '';
    paint(button, button.dataset.state); // puts the action's own cursor back
    position = dmtButtonPositionFromRect(button.getBoundingClientRect(), viewport());
    place(button, position);
    // Every claude.ai tab reads the new place from storage and follows
    try {
      chrome.storage.local.set({ pageButtonPosition: position });
    } catch (error) {
      // the extension was reloaded under this page: the button still moved
    }
    if (event.type === 'pointerup') {
      justDragged = true;
      setTimeout(function () { justDragged = false; }, 0); // in case no click follows
    }
  }

  // ---- Hiding it -----------------------------------------------------------

  function removeNote() {
    clearTimeout(noteTimer);
    var note = document.getElementById(NOTE_ID);
    if (note) note.remove();
  }

  // Where the button was: a line saying how to get it back, and a way to undo at once
  function showHiddenNote() {
    removeNote();
    var note = pill(NOTE_ID);
    note.style.background = '#1C1C1E';
    note.style.color = '#F2F2F7';
    note.style.fontWeight = '500';
    note.style.padding = '9px 8px 9px 14px';
    note.style.gap = '4px';
    note.style.lineHeight = '1.35';
    note.style.borderRadius = '14px';
    note.style.maxWidth = 'min(440px, calc(100vw - 12px))';
    note.style.boxSizing = 'border-box';
    note.setAttribute('role', 'status');

    var text = document.createElement('span');
    text.textContent = t('Download button hidden. Turn it back on in the extension\u2019s Options.');
    var undo = plainButton('undo');
    undo.textContent = t('Undo');
    undo.style.padding = '2px 8px';
    undo.style.color = '#9ED6C2';
    undo.style.fontWeight = '600';
    undo.addEventListener('click', function () {
      removeNote();
      chrome.storage.local.set({ showPageButton: true });
    });
    note.append(text, undo);
    (document.body || document.documentElement).appendChild(note);
    place(note, position);
    noteTimer = setTimeout(removeNote, 8000);
  }

  function onDismiss(event) {
    event.stopPropagation();
    if (busy) return;
    // The same switch as in Options: the button goes from every claude.ai tab
    chrome.storage.local.set({ showPageButton: false }, showHiddenNote);
  }

  // Show a result on the button for a few seconds, then return to idle
  function flash(state, label, title, duration) {
    var button = document.getElementById(BUTTON_ID);
    if (!button) return;
    paint(button, state);
    part(button, 'label').textContent = label;
    part(button, 'action').title = title;
    if (!drag) place(button, position); // the label changed width
    clearTimeout(resetTimer);
    if (state === 'working') return;
    resetTimer = setTimeout(function () {
      var current = document.getElementById(BUTTON_ID);
      if (current) paint(current, 'idle');
      refresh();
    }, duration);
  }

  async function exportTarget(target) {
    var orgId = await detectOrgId();
    var stored = await storageGet('local', ['exportOptions']);
    var options = stored.exportOptions || DEFAULT_OPTIONS;
    // Settings stored before artifacts were saved by default carry "off", which nobody chose (see panel.js)
    if (options.artifactFilesRule !== 2) options = Object.assign({}, options, { extractArtifacts: true });

    if (target.kind === 'conversation') {
      if (options.format === 'pdf') {
        await startPrintJob({ orgId: orgId, conversations: [{ uuid: target.id, name: '' }], options: options });
        return t('Opened the print view');
      }
      var saved = await exportConversationToFile(orgId, target.id, options);
      return t('Saved {0}', saved.filename);
    }

    if (target.kind === 'code-session') {
      var codeOptions = Object.assign({}, options, { format: options.format === 'pdf' ? 'markdown' : options.format });
      var session = await exportCodeSessionToFile(orgId, target.id, codeOptions);
      return t('Saved {0}', session.filename);
    }

    // A project ZIP holds files, so the print-to-PDF format falls back to Markdown
    var projectOptions = Object.assign({}, options, { format: options.format === 'pdf' ? 'markdown' : options.format });
    var lists = await Promise.all([listProjects(orgId), listConversations(orgId)]);
    var project = lists[0].find(function (item) { return item.uuid === target.id; })
      || await getProject(orgId, target.id);
    var result = await exportProjectsToZip(orgId, [project], lists[1], projectOptions);
    return t('Saved {0} ({1})', result.filename, describeProjectExport(result.summary));
  }

  async function onClick() {
    var target = pageTarget();
    if (busy || !target) return;
    busy = true;
    flash('working', t('Downloading...'), t('DownloadMyThings is working'));
    try {
      var message = await exportTarget(target);
      flash('done', t('Saved'), message, 2500);
    } catch (error) {
      console.warn('DownloadMyThings:', error);
      flash('error', t('Failed'), 'DownloadMyThings: ' + error.message, 6000);
    } finally {
      busy = false;
    }
  }

  // claude.ai changes pages without reloading, so re-check the address regularly
  function refresh() {
    if (!isAlive()) {
      clearInterval(pollTimer);
      hide();
      return;
    }
    var target = enabled ? pageTarget() : null;
    if (target) show(target);
    else if (!busy) hide();
  }

  chrome.storage.local.get(['showPageButton', 'pageButtonPosition'], function (result) {
    enabled = !result || result.showPageButton !== false;
    position = dmtButtonPosition(result && result.pageButtonPosition);
    // The language chosen in Options, if any, before the button is first drawn
    dmtLoadLanguage().then(refresh);
  });
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== 'local' || !isAlive()) return;
    if (changes[DMT_LANGUAGE_KEY]) {
      dmtLoadLanguage().then(function () {
        if (!busy) hide(); // drawn again in the new language
        refresh();
      });
    }
    if (changes.pageButtonPosition && !drag) {
      // Moved in another tab, or put back in its corner from Options
      position = dmtButtonPosition(changes.pageButtonPosition.newValue);
      var button = document.getElementById(BUTTON_ID);
      if (button) place(button, position);
    }
    if (changes.showPageButton) {
      enabled = changes.showPageButton.newValue !== false;
      if (enabled) removeNote();
      refresh();
    }
  });
  // A smaller window must not leave the button outside it
  window.addEventListener('resize', function () {
    var button = document.getElementById(BUTTON_ID);
    if (button && !drag) place(button, position);
  });
  pollTimer = setInterval(refresh, 1000);
})();

// Node (vitest) only; in the browser these are plain globals.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DMT_BUTTON_DEFAULT_POSITION,
    DMT_BUTTON_MARGIN,
    dmtButtonPosition,
    dmtClampButtonPosition,
    dmtButtonPositionFromRect,
  };
}
