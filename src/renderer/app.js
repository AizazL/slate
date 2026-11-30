'use strict';
/* global slate */

const $ = (s, el = document) => el.querySelector(s);
const PRI = [
  { key: 'high', label: 'High' },
  { key: 'medium', label: 'Medium' },
  { key: 'low', label: 'Low' },
  { key: 'none', label: 'None' },
];
const BELL = '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const state = {
  tasks: [],
  expandedId: null,
  doneOpen: false,
  completing: new Set(),
  seen: new Set(),
  composer: { priority: 'none', remindAt: null },
  pendingRender: false,
};

// ---------- Utilities ----------
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function dayDiff(a, b) { return Math.round((startOfDay(a) - startOfDay(b)) / 86400000); }
function time(d) { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }

function fmtWhen(iso) {
  const d = new Date(iso);
  const now = new Date();
  const diff = dayDiff(d, now);
  if (diff === 0) return `Today, ${time(d)}`;
  if (diff === 1) return `Tomorrow, ${time(d)}`;
  if (diff === -1) return `Yesterday, ${time(d)}`;
  if (diff > 1 && diff < 7) return `${d.toLocaleDateString('en-US', { weekday: 'short' })}, ${time(d)}`;
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('en-US', opts)}, ${time(d)}`;
}
function shortWhen(d) {
  const diff = dayDiff(d, new Date());
  const day = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow'
    : diff < 7 ? d.toLocaleDateString('en-US', { weekday: 'short' })
    : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} ${time(d)}`;
}
function toLocalInput(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function quickTimes() {
  const now = new Date();
  const at = (days, h, m = 0) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
  const opts = [];
  const inHour = new Date(Math.ceil((now.getTime() + 3600000) / 300000) * 300000);
  opts.push({ label: 'In 1 hour', date: inHour });
  if (now.getHours() < 17) opts.push({ label: 'This evening', date: at(0, 18) });
  else if (now.getHours() < 20) opts.push({ label: 'Tonight', date: at(0, 21) });
  opts.push({ label: 'Tomorrow morning', date: at(1, 9) });
  let toMon = ((8 - now.getDay()) % 7) || 7;
  if (toMon < 2) toMon += 7; // on Sunday, "next week" means the Monday after tomorrow
  opts.push({ label: 'Next week', date: at(toMon, 9) });
  return opts;
}

// ---------- Data ----------
async function refresh() {
  state.tasks = await slate.list();
  render();
}
async function act(fn) {
  try { await fn(); } catch (e) { showToast(e.message); }
  await refresh();
}

// ---------- Rendering ----------
function editorFocused() {
  const a = document.activeElement;
  return a && a.closest && a.closest('.editor');
}

function render() {
  if (editorFocused()) { state.pendingRender = true; return; }
  state.pendingRender = false;

  const open = state.tasks.filter((t) => !t.done);
  const done = state.tasks.filter((t) => t.done);
  if (state.expandedId && !state.tasks.some((t) => t.id === state.expandedId && !t.done)) state.expandedId = null;

  $('#date').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const remaining = open.filter((t) => !state.completing.has(t.id)).length;
  $('#count').textContent = remaining;
  $('#countLabel').textContent = 'to do';

  $('#list').innerHTML = open.map((t) => itemHTML(t)).join('');
  $('#doneList').innerHTML = done.map((t) => itemHTML(t, true)).join('');
  $('#empty').hidden = open.length > 0;
  $('#doneSection').hidden = done.length === 0;
  $('#doneSection').classList.toggle('open', state.doneOpen);
  $('#doneCount').textContent = done.length;

  state.tasks.forEach((t) => state.seen.add(t.id));
}

function itemHTML(t, isDone = false) {
  const now = Date.now();
  const classes = ['item'];
  if (isDone) classes.push('is-done');
  if (state.completing.has(t.id)) classes.push('completing');
  if (!state.seen.has(t.id) && state.seen.size) classes.push('entering');
  const expanded = !isDone && state.expandedId === t.id;
  if (expanded) classes.push('expanded');

  let meta = '';
  if (t.remindAt && !isDone) {
    const ts = new Date(t.remindAt).getTime();
    const cls = ts < now ? 'overdue' : ts - now < 3600000 ? 'soon' : '';
    meta += `<span class="when ${cls}">${BELL}${esc(fmtWhen(t.remindAt))}</span>`;
  }
  if (t.notes && !expanded) meta += `<span class="note">${esc(t.notes.split('\n')[0])}</span>`;

  return `<li class="${classes.join(' ')}" data-id="${t.id}" data-p="${t.priority}">
    <div class="item-inner">
      <div class="row">
        <button class="check" data-action="toggle" aria-label="${isDone ? 'Mark not done' : 'Mark done'}">${CHECK}</button>
        <div class="body" data-action="expand">
          <div class="title">${esc(t.title)}</div>
          <div class="meta">${meta}</div>
        </div>
      </div>
      ${expanded ? editorHTML(t) : ''}
    </div>
  </li>`;
}

function editorHTML(t) {
  const seg = PRI.map((p) => `<button data-action="set-priority" data-value="${p.key}" class="${t.priority === p.key ? 'on' : ''}">${p.key !== 'none' ? `<span class="dot ${p.key}"></span>` : ''}${p.label}</button>`).join('');
  const remindLabel = t.remindAt ? esc(fmtWhen(t.remindAt)) : 'Remind me';
  return `<div class="editor">
    <input class="ed-title" value="${esc(t.title)}" maxlength="300" />
    <textarea class="ed-notes" placeholder="Notes" rows="2">${esc(t.notes || '')}</textarea>
    <div class="editor-row"><div class="seg">${seg}</div></div>
    <div class="editor-row">
      <button class="pill ${t.remindAt ? 'set' : ''}" data-action="remind">${BELL.replace('<svg', '<svg width="14" height="14"')}<span class="pill-text">${remindLabel}</span></button>
      <button class="del" data-action="delete">Delete</button>
    </div>
  </div>`;
}

function activeParse() {
  const p = state.composer.parsed;
  return p && p.remindAt && !state.composer.remindAt && state.composer.dismissedPhrase !== p.phrase ? p : null;
}

function renderComposer() {
  const { remindAt } = state.composer;
  const typed = parseQuick($('#newTitle').value).priority; // "!1" etc.
  const priority = typed || state.composer.priority;
  const pBtn = $('#newPriority');
  pBtn.querySelector('.dot').className = `dot ${priority}`;
  pBtn.querySelector('.pill-text').textContent = priority === 'none' ? 'Priority' : PRI.find((p) => p.key === priority).label;
  pBtn.classList.toggle('set', priority !== 'none');
  const rBtn = $('#newRemind');
  const parsed = activeParse();
  const when = remindAt || (parsed && parsed.remindAt);
  rBtn.querySelector('.pill-text').textContent = when ? shortWhen(new Date(when)) : 'Remind me';
  rBtn.classList.toggle('set', !!when);
  rBtn.classList.toggle('parsed', !!parsed);
  $('#parsedDismiss').hidden = !parsed;
  if (parsed) $('#composer').classList.add('open');
}

// Reads "call mom tomorrow 6pm" as a reminder while typing (debounced).
let parseTimer = null;
function scheduleParse() {
  clearTimeout(parseTimer);
  parseTimer = setTimeout(async () => {
    const { title } = parseQuick($('#newTitle').value);
    state.composer.parsed = title ? await slate.parse(title).catch(() => null) : null;
    renderComposer();
  }, 120);
}

// ---------- Popovers ----------
let popClose = null;
function closePopovers() {
  document.querySelectorAll('.popover').forEach((p) => (p.hidden = true));
  if (popClose) { const f = popClose; popClose = null; f(); }
}
function placePopover(pop, anchor) {
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = Math.min(Math.max(10, r.left), window.innerWidth - pw - 10);
  let top = r.bottom + 6;
  if (top + ph > window.innerHeight - 10) top = Math.max(10, r.top - ph - 6);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function openPriority(anchor, current, onPick) {
  closePopovers();
  const pop = $('#priorityPop');
  pop.innerHTML = PRI.map((p) => `<button class="pop-item ${p.key === current ? 'on' : ''}" data-value="${p.key}"><span class="dot ${p.key}"></span>${p.label}</button>`).join('');
  pop.onclick = (e) => {
    const b = e.target.closest('[data-value]');
    if (!b) return;
    onPick(b.dataset.value);
    closePopovers();
  };
  placePopover(pop, anchor);
}

function openRemind(anchor, currentIso, onPick, onClose) {
  closePopovers();
  const pop = $('#remindPop');
  const opts = quickTimes();
  $('#remindOptions').innerHTML = opts.map((o, i) => `<button class="pop-item" data-i="${i}">${o.label}<span class="sub">${esc(shortWhen(o.date))}</span></button>`).join('');
  $('#remindOptions').onclick = (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    onPick(opts[+b.dataset.i].date.toISOString());
    closePopovers();
  };
  const custom = $('#remindCustom');
  custom.value = toLocalInput(currentIso ? new Date(currentIso) : opts[0].date);
  $('#remindSet').onclick = () => {
    if (!custom.value) return;
    onPick(new Date(custom.value).toISOString());
    closePopovers();
  };
  $('#remindClear').hidden = !currentIso;
  $('#remindClear').onclick = () => { onPick(null); closePopovers(); };
  placePopover(pop, anchor);
  popClose = onClose || null;
}

// ---------- Toast ----------
let toastTimer = null;
function showToast(text, undo, ms = 5000) {
  const t = $('#toast');
  $('#toastText').textContent = text;
  $('#toastUndo').hidden = !undo;
  $('#toastUndo').onclick = async () => { t.hidden = true; if (undo) await act(undo); };
  t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// Changes made by Claude (or anything outside this window).
function onExternal({ message, token, highlight }) {
  setTimeout(() => flash(highlight || []), 50);
  showToast(message, () => slate.undoExternal(token), 8000);
}

// From a reminder notification: show that task.
function focusTask(id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  closeSheet();
  if (task.done) { state.doneOpen = true; render(); }
  const li = document.querySelector(`.item[data-id="${id}"]`);
  if (li) { li.scrollIntoView({ block: 'center', behavior: 'smooth' }); flash([id]); }
}

// ---------- Actions ----------
function parseQuick(text) {
  let priority = null;
  const map = { 1: 'high', h: 'high', high: 'high', 2: 'medium', m: 'medium', med: 'medium', medium: 'medium', 3: 'low', l: 'low', low: 'low' };
  const title = text.replace(/(^|\s)!(high|medium|med|low|1|2|3|h|m|l)(?=\s|$)/gi, (_, sp, k) => { priority = map[k.toLowerCase()]; return sp; }).replace(/\s+/g, ' ').trim();
  return { title, priority };
}

async function addFromComposer() {
  const input = $('#newTitle');
  let { title, priority } = parseQuick(input.value);
  if (!title) return;
  let remindAt = state.composer.remindAt;
  if (!remindAt) {
    const parsed = await slate.parse(title).catch(() => null);
    if (parsed && parsed.remindAt && parsed.phrase !== state.composer.dismissedPhrase) {
      title = parsed.title;
      remindAt = parsed.remindAt;
    }
  }
  const added = await slate.add({ title, priority: priority || state.composer.priority, remindAt }).catch((e) => { showToast(e.message); return null; });
  await refresh();
  if (added) flash([added.id]);
  input.value = '';
  state.composer = { priority: 'none', remindAt: null, parsed: null, dismissedPhrase: null };
  renderComposer();
}

function flash(ids) {
  for (const id of ids) {
    const li = document.querySelector(`.item[data-id="${id}"]`);
    if (!li) continue;
    li.classList.remove('flash');
    void li.offsetWidth;
    li.classList.add('flash');
  }
}

function completeTask(id) {
  state.completing.add(id);
  if (state.expandedId === id) state.expandedId = null;
  render();
  setTimeout(() => {
    const li = document.querySelector(`.item[data-id="${id}"]`);
    if (li) li.classList.add('leaving');
    setTimeout(async () => {
      try { await slate.update(id, { done: true }); } catch (e) { showToast(e.message); }
      state.completing.delete(id);
      await refresh();
      const t = state.tasks.find((x) => x.id === id);
      showToast('Done', () => slate.update(id, { done: false }));
      void t;
    }, 320);
  }, 520);
}

async function deleteTask(id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  state.expandedId = null;
  await act(() => slate.remove(id));
  showToast('Task deleted', () => slate.restore(task));
}

async function saveEditor(li) {
  const id = li.dataset.id;
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  const title = li.querySelector('.ed-title').value.trim();
  const notes = li.querySelector('.ed-notes').value.trim();
  const patch = {};
  if (title && title !== task.title) patch.title = title;
  if (notes !== (task.notes || '')) patch.notes = notes;
  if (Object.keys(patch).length) {
    try { Object.assign(task, await slate.update(id, patch)); } catch (e) { showToast(e.message); }
  }
}

// ---------- Events ----------
function onListClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const li = el.closest('.item');
  const id = li.dataset.id;
  const task = state.tasks.find((t) => t.id === id);
  switch (el.dataset.action) {
    case 'toggle':
      if (task.done) act(() => slate.update(id, { done: false }));
      else if (!state.completing.has(id)) completeTask(id);
      break;
    case 'expand':
      if (task.done) return;
      state.expandedId = state.expandedId === id ? null : id;
      render();
      break;
    case 'set-priority':
      act(() => slate.update(id, { priority: el.dataset.value }));
      break;
    case 'remind':
      openRemind(el, task.remindAt, (iso) => act(() => slate.update(id, { remindAt: iso })));
      break;
    case 'delete':
      deleteTask(id);
      break;
  }
}

function wire() {
  const composer = $('#composer');
  const input = $('#newTitle');

  composer.addEventListener('submit', (e) => { e.preventDefault(); addFromComposer(); });
  input.addEventListener('focus', () => composer.classList.add('open'));
  input.addEventListener('input', () => { composer.classList.add('open'); renderComposer(); scheduleParse(); });
  $('#parsedDismiss').addEventListener('click', (e) => {
    e.stopPropagation();
    state.composer.dismissedPhrase = state.composer.parsed && state.composer.parsed.phrase;
    renderComposer();
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = ''; input.blur(); }
  });
  composer.addEventListener('focusout', () => {
    setTimeout(() => {
      const popOpen = !$('#priorityPop').hidden || !$('#remindPop').hidden;
      if (!composer.contains(document.activeElement) && !popOpen && !input.value && state.composer.priority === 'none' && !state.composer.remindAt) composer.classList.remove('open');
    }, 120);
  });

  $('#newPriority').addEventListener('click', (e) => {
    e.stopPropagation();
    openPriority(e.currentTarget, state.composer.priority, (p) => { state.composer.priority = p; renderComposer(); input.focus(); });
  });
  $('#newRemind').addEventListener('click', (e) => {
    e.stopPropagation();
    openRemind(e.currentTarget, state.composer.remindAt, (iso) => { state.composer.remindAt = iso; renderComposer(); input.focus(); });
  });

  $('#list').addEventListener('click', onListClick);
  $('#doneList').addEventListener('click', onListClick);

  // Editor: save on blur / Enter
  $('#list').addEventListener('focusout', (e) => {
    const li = e.target.closest('.item');
    if (li && e.target.matches('.ed-title, .ed-notes')) {
      saveEditor(li).then(() => {
        if (state.pendingRender && !editorFocused()) render();
      });
    }
  });
  $('#list').addEventListener('keydown', (e) => {
    if (e.target.matches('.ed-title') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    if (e.target.matches('.ed-title, .ed-notes') && e.key === 'Escape') {
      e.target.blur();
      state.expandedId = null;
      setTimeout(render, 0);
    }
  });

  $('#doneToggle').addEventListener('click', () => { state.doneOpen = !state.doneOpen; render(); });
  $('#clearDone').addEventListener('click', async () => {
    const done = state.tasks.filter((t) => t.done);
    await act(() => slate.clearCompleted());
    showToast(`Cleared ${done.length}`, async () => { for (const t of done) await slate.restore(t); });
  });

  // Close popovers on outside click
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.popover') && !e.target.closest('[data-action="remind"], #newPriority, #newRemind')) closePopovers();
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); closeSheet(); input.focus(); }
    if (e.key === 'Escape') {
      closePopovers();
      closeSheet();
      if (state.expandedId && !editorFocused()) { state.expandedId = null; render(); }
    }
  });

  // Settings sheet
  $('#menuBtn').addEventListener('click', openSheet);
  $('#sheetClose').addEventListener('click', closeSheet);
  $('#scrim').addEventListener('click', closeSheet);
  $('#loginToggle').addEventListener('change', async (e) => { e.target.checked = await slate.setOpenAtLogin(e.target.checked); });
  $('#installClaude').addEventListener('click', onClaudeButton);

  slate.onChange((tasks) => { state.tasks = tasks; render(); });
  setInterval(render, 30000); // keep relative times fresh
}

// ---------- Updates ----------
let updateState = { status: 'idle' };
function renderUpdate(s) {
  updateState = s || updateState;
  const { status, version, message } = updateState;
  const pill = $('#updatePill');
  pill.hidden = !(status === 'ready' || status === 'available');
  $('#updatePillText').textContent = status === 'ready' ? `v${version} ready` : `v${version} available`;
  pill.querySelector('.update-cta').textContent = status === 'ready' ? 'Restart' : 'Get it';

  const text = {
    idle: 'Updates install automatically.',
    checking: 'Checking…',
    current: 'You’re up to date.',
    downloading: `Downloading v${version || ''}${message ? ` · ${message}` : ''}`,
    ready: `v${version} is ready. Restart to finish.`,
    available: `v${version} is out. Download the installer to get automatic updates.`,
    error: message ? `Couldn’t check: ${message}` : 'Couldn’t check for updates.',
  }[status] || '';
  $('#updateStatus').textContent = text;
  const btn = $('#updateBtn');
  btn.textContent = status === 'ready' ? 'Restart now' : status === 'available' ? 'Download' : 'Check for updates';
  btn.disabled = status === 'checking' || status === 'downloading';
}
async function onUpdateAction() {
  if (updateState.status === 'ready') return slate.installUpdate();
  if (updateState.status === 'available') return slate.openDownload();
  renderUpdate(await slate.checkUpdate());
}

let claudeState = 'not-connected';
let claudeWaiting = false;
let claudePoll = null;

function renderClaude(c) {
  const was = claudeState;
  claudeState = (c && c.status) || 'not-connected';
  if (claudeState === 'connected') {
    if (claudeWaiting) showToast('Connected to Claude. Try asking “what’s on my list?”', null, 7000);
    claudeWaiting = false;
    clearInterval(claudePoll);
  }
  const waiting = claudeWaiting && claudeState !== 'connected';
  $('#claudeSub').textContent = claudeState === 'connected'
    ? 'Connected. Ask Claude things like “what’s on my list?” or “remind me to call mom tomorrow at 6”.'
    : waiting
      ? 'Three steps, one time only:'
      : 'Lets Claude Desktop see and update your list. It takes three quick steps, once.';
  $('#claudeSteps').hidden = !waiting;
  $('#claudeWaiting').hidden = !waiting;
  $('#installClaude').textContent = claudeState === 'connected' ? 'Show extension file' : waiting ? 'Show the file again' : 'Connect to Claude';
  $('#installClaude').classList.toggle('btn-secondary', claudeState === 'connected' || waiting);
  $('#menuBtn').classList.remove('has-badge');
  void was;
}

async function onClaudeButton() {
  try {
    await slate.revealExtension();
  } catch (err) {
    return showToast(err.message, null, 8000);
  }
  if (claudeState === 'connected') return;
  claudeWaiting = true;
  renderClaude({ status: claudeState });
  clearInterval(claudePoll);
  claudePoll = setInterval(async () => renderClaude(await slate.claudeStatus().catch(() => null)), 2000);
}

async function refreshSettings() {
  const s = await slate.getSettings().catch(() => ({}));
  renderClaude(s.claude);
  $('#shortcutRow').hidden = !s.shortcut;
  return s;
}

async function openSheet() {
  const s = await refreshSettings();
  $('#loginToggle').checked = !!s.openAtLogin;
  $('#scrim').hidden = false;
  $('#sheet').hidden = false;
}
function closeSheet() {
  $('#scrim').hidden = true;
  $('#sheet').hidden = true;
}

wire();
renderComposer();
refresh();
$('#updatePill').addEventListener('click', onUpdateAction);
$('#updateBtn').addEventListener('click', onUpdateAction);
slate.onUpdate(renderUpdate);
slate.onExternal(onExternal);
slate.onNotice((text) => showToast(text, null, 12000));
slate.onFocusTask((id) => setTimeout(() => focusTask(id), 100));
refreshSettings();
window.addEventListener('focus', refreshSettings);
slate.getUpdate().then(renderUpdate).catch(() => {});
slate.version().then((v) => ($('#appVersion').textContent = v)).catch(() => {});
