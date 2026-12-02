'use strict';
/* global slate, fmtWhen, shortWhen, renderListsIndex, renderListView, wireLists, openList, addItemFlow, renderListChip */

const $ = (s, el = document) => el.querySelector(s);
const PRI = [
  { key: 'high', label: 'High' },
  { key: 'medium', label: 'Medium' },
  { key: 'low', label: 'Low' },
  { key: 'none', label: 'None' },
];
const BELL = '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24"><circle class="ring" cx="12" cy="12" r="11"/><path class="tick" d="M7.6 12.4l3 3 5.8-6.2"/></svg>';

const state = {
  view: 'todo', // 'todo' | 'lists' | 'list'
  tasks: [],
  lists: [],
  items: [],
  listId: null, // the open list
  expandedId: null,
  expandedItem: null,
  doneOpen: false,
  completing: new Set(),
  seen: new Set(),
  composer: { priority: 'none', remindAt: null, parsed: null, dismissedPhrase: null },
  frozen: {}, // per list on screen: { id, order } while an editor is open
  pendingRender: false,
};

// ---------- Utilities ----------
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
  setData(await slate.getData());
  render();
}
function setData({ tasks, lists, items }) {
  state.tasks = tasks;
  state.lists = lists;
  state.items = items;
}
async function act(fn) {
  try { await fn(); } catch (e) { showToast(e.message); }
  await refresh();
}

// ---------- Rendering ----------
// True only while typing in a task's title or notes, so a redraw never wipes what
// you're typing. Buttons in the editor (priority, Delete) take focus when clicked
// on Windows; they must not hold up the redraw, or the click seems to do nothing.
function editorFocused() {
  const a = document.activeElement;
  return !!(a && a.matches && a.matches('.ed-title, .ed-notes, .lname-input'));
}

function render() {
  if (editorFocused()) { state.pendingRender = true; return; }
  state.pendingRender = false;
  if (state.view === 'list' && !state.lists.some((l) => l.id === state.listId)) state.view = 'lists';

  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === (state.view === 'todo' ? 'todo' : 'lists')));
  $('#viewTodo').hidden = state.view !== 'todo';
  $('#viewLists').hidden = state.view !== 'lists';
  $('#viewList').hidden = state.view !== 'list';
  $('#date').hidden = state.view === 'list';
  $('#backToLists').hidden = state.view !== 'list';
  $('#date').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  if (state.view === 'lists') renderListsIndex();
  else if (state.view === 'list') renderListView();
  else renderTodo();
  state.items.forEach((i) => state.seen.add(i.id));
}

function renderTodo() {
  const open = state.tasks.filter((t) => !t.done);
  const done = state.tasks.filter((t) => t.done);
  if (state.expandedId && !state.tasks.some((t) => t.id === state.expandedId && !t.done)) state.expandedId = null;

  const remaining = open.filter((t) => !state.completing.has(t.id)).length;
  $('#count').textContent = remaining;
  $('#countLabel').textContent = 'to do';

  const ordered = displayOrder(open, 'todo', state.expandedId);
  const before = positions('#list');
  $('#list').innerHTML = ordered.map((t) => itemHTML(t)).join('');
  $('#doneList').innerHTML = done.map((t) => itemHTML(t, true)).join('');
  slideMoved(before, ordered, 'todo', '#list');
  document.querySelectorAll('.ed-title').forEach(fitHeight);
  $('#empty').hidden = open.length > 0;
  $('#doneSection').hidden = done.length === 0;
  $('#doneSection').classList.toggle('open', state.doneOpen);
  $('#doneCount').textContent = done.length;

  state.tasks.forEach((t) => state.seen.add(t.id));
}

function fitHeight(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

// While a task's editor is open the list keeps the order it had when the editor
// opened, so the task you're editing never jumps away (e.g. after a priority change,
// or when Claude edits the list). Closing the editor re-sorts.
function displayOrder(open, slot, expandedId) {
  if (!expandedId) { state.frozen[slot] = null; return open; }
  let frozen = state.frozen[slot];
  if (!frozen || frozen.id !== expandedId) frozen = state.frozen[slot] = { id: expandedId, order: open.map((t) => t.id) };
  const byId = new Map(open.map((t) => [t.id, t]));
  const result = frozen.order.filter((id) => byId.has(id)).map((id) => byId.get(id));
  // Things added while editing go where sorting would put them.
  open.forEach((t, i) => { if (!frozen.order.includes(t.id)) result.splice(Math.min(i, result.length), 0, t); });
  frozen.order = result.map((t) => t.id);
  return result;
}

// Remember where each task is on screen...
function positions(container) {
  const map = new Map();
  document.querySelectorAll(`${container} .item`).forEach((li) => map.set(li.dataset.id, li.getBoundingClientRect().top));
  return map;
}

// ...and when the order changed, slide moved tasks from their old spot to the new one.
const lastOrder = {};
function slideMoved(before, ordered, slot, container) {
  const order = ordered.map((t) => t.id);
  const prev = lastOrder[slot] || [];
  const common = order.filter((id) => prev.includes(id));
  const reordered = common.join() !== prev.filter((id) => order.includes(id)).join();
  lastOrder[slot] = order;
  if (!reordered || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll(`${container} .item`).forEach((li) => {
    if (!before.has(li.dataset.id)) return;
    const dy = before.get(li.dataset.id) - li.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) return;
    li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  });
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
  // Open tasks are edited in place: the title itself becomes the text field.
  const title = expanded
    ? `<textarea class="title ed-title" rows="1" maxlength="300" aria-label="Task title">${esc(t.title)}</textarea>`
    : `<div class="title">${esc(t.title)}</div>`;

  return `<li class="${classes.join(' ')}" data-id="${t.id}" data-p="${t.priority}">
    <div class="item-inner">
      <div class="row">
        <button class="check" data-action="toggle" aria-label="${isDone ? 'Mark not done' : 'Mark done'}">${CHECK}</button>
        <div class="body" data-action="expand">
          ${title}
          ${expanded ? '' : `<div class="meta">${meta}</div>`}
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
    <textarea class="ed-notes" placeholder="Notes" rows="2">${esc(t.notes || '')}</textarea>
    <div class="editor-row"><div class="seg">${seg}</div></div>
    <div class="editor-row">
      <button class="pill ${t.remindAt ? 'set' : ''}" data-action="remind">${BELL.replace('<svg', '<svg width="14" height="14"')}<span class="pill-text">${remindLabel}</span></button>
      <button class="del" data-action="delete">Delete</button>
    </div>
  </div>`;
}

// The reminder read from the typed text, unless the user set one or dismissed it.
function activeParse() {
  const p = state.composer.parsed;
  return p && p.remindAt && !state.composer.remindAt && state.composer.dismissedPhrase !== p.phrase ? p : null;
}

function renderComposer() {
  // "#watch" sends it to a list: show where it's going instead of task options.
  const routed = state.composer.parsed && state.composer.parsed.list;
  $('#composerTools').classList.toggle('routed', !!routed);
  renderListChip($('#listChip'), state.composer.parsed, state.composer.confirmDup, $('#composerTools .hint'));
  if (routed) { $('#composer').classList.add('open'); return; }
  const { remindAt } = state.composer;
  const typed = state.composer.parsed && state.composer.parsed.priority; // "!1" etc.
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

// Reads "call mom tomorrow 6pm !1" while typing (debounced).
let parseTimer = null;
function scheduleParse() {
  clearTimeout(parseTimer);
  parseTimer = setTimeout(async () => {
    const text = $('#newTitle').value;
    state.composer.parsed = text.trim() ? await slate.parse(text).catch(() => null) : null;
    renderComposer();
  }, 100);
}

// ---------- Popovers ----------
function closePopovers() {
  document.querySelectorAll('.popover').forEach((p) => (p.hidden = true));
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

function openRemind(anchor, currentIso, onPick) {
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
  // Typed times use the same parser as the add box, with a live preview.
  const custom = $('#remindCustom');
  const preview = $('#remindPreview');
  let typed = null;
  custom.value = '';
  preview.hidden = true;
  $('#remindSet').disabled = true;
  custom.oninput = async () => {
    const text = custom.value;
    const r = text.trim() ? await slate.parseWhen(text).catch(() => null) : null;
    if (custom.value !== text) return; // a newer keystroke is already being read
    typed = r && r.remindAt;
    preview.hidden = !text.trim();
    preview.classList.toggle('bad', !typed);
    preview.textContent = typed ? fmtWhen(typed) : 'Not a time Slate understands yet';
    $('#remindSet').disabled = !typed;
  };
  $('#remindForm').onsubmit = (e) => {
    e.preventDefault();
    if (!typed) return;
    onPick(typed);
    closePopovers();
  };
  $('#remindClear').hidden = !currentIso;
  $('#remindClear').onclick = () => { onPick(null); closePopovers(); };
  placePopover(pop, anchor);
}

// ---------- Toast ----------
let toastTimer = null;
function showToast(text, undo, ms = 5000) {
  showChoices(text, undo ? [{ label: 'Undo', id: 'toastUndo', run: undo }] : [], ms);
}
// A toast with buttons: [{ label, run, id? }]
// sub: an optional quieter second line (say, which item a question is about).
function showChoices(text, choices, ms = 8000, sub = '') {
  const t = $('#toast');
  $('#toastText').textContent = text;
  if (sub) {
    const s = document.createElement('span');
    s.className = 'toast-sub';
    s.textContent = sub;
    $('#toastText').append(s);
  }
  const box = $('#toastActions');
  box.innerHTML = '';
  for (const c of choices) {
    const b = document.createElement('button');
    b.textContent = c.label;
    if (c.id) b.id = c.id;
    b.onclick = async () => { t.hidden = true; await act(c.run); };
    box.append(b);
  }
  t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// Changes made by Claude (or anything outside this window).
function onExternal({ message, token, highlight }) {
  setTimeout(() => flash(highlight || []), 50);
  showToast(message, token ? () => slate.undoExternal(token) : null, 8000);
}

// From a reminder notification: show that task.
function focusTask(id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  closeSheet();
  state.view = 'todo';
  if (task.done) state.doneOpen = true;
  render();
  const li = document.querySelector(`.item[data-id="${id}"]`);
  if (li) { li.scrollIntoView({ block: 'center', behavior: 'smooth' }); flash([id]); }
}

// ---------- Actions ----------
async function addFromComposer() {
  const input = $('#newTitle');
  const parsed = await slate.parse(input.value).catch(() => null);
  if (!parsed || !parsed.title) return;
  if (parsed.list) {
    const done = await addItemFlow({ listId: parsed.list.id, listName: parsed.list.name, title: parsed.title, duplicate: parsed.duplicate }, state.composer);
    if (!done) return renderComposer(); // waiting for a second Enter on a duplicate
    input.value = '';
    state.composer = { priority: 'none', remindAt: null, parsed: null, dismissedPhrase: null };
    return renderComposer();
  }
  const useDate = parsed.remindAt && !state.composer.remindAt && parsed.phrase !== state.composer.dismissedPhrase;
  const title = useDate ? parsed.title : parsed.text;
  const remindAt = state.composer.remindAt || (useDate ? parsed.remindAt : null);
  const added = await slate.add({ title, priority: parsed.priority || state.composer.priority, remindAt }).catch((e) => { showToast(e.message); return null; });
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
      showToast('Done', () => slate.update(id, { done: false }));
    }, 320);
  }, 520);
}

async function deleteTask(id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  state.expandedId = null;
  await act(() => slate.remove(id));
  showToast('Task deleted', () => slate.revert({ put: [task] }));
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
  if (!Object.keys(patch).length) return false;
  try { Object.assign(task, await slate.update(id, patch)); } catch (e) { showToast(e.message); }
  return true;
}

// ---------- Events ----------
function onListClick(e) {
  if (e.target.matches('textarea, input')) return; // typing, not toggling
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
  input.addEventListener('input', () => { composer.classList.add('open'); state.composer.confirmDup = false; renderComposer(); scheduleParse(); });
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
      saveEditor(li).then((changed) => {
        if ((changed || state.pendingRender) && !editorFocused()) render();
      });
    }
  });
  $('#list').addEventListener('input', (e) => { if (e.target.matches('.ed-title')) fitHeight(e.target); });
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
    showToast(`Cleared ${done.length}`, () => slate.revert({ put: done }));
  });

  // Clicking anywhere outside the open task or item closes it (and re-sorts).
  document.addEventListener('mousedown', (e) => {
    if (!state.expandedId && !state.expandedItem) return;
    if (e.target.closest('.item.expanded, .popover, .toast, .sheet, .scrim, #list .item, #itemList .item')) return;
    state.expandedId = null;
    state.expandedItem = null;
    render(); // waits until the title/notes field has saved, if one was focused
  });

  // Close popovers on outside click
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.popover') && !e.target.closest('[data-action="remind"], #newPriority, #newRemind')) closePopovers();
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      closeSheet();
      if (state.view === 'list') $('#itemTitle').focus();
      else { if (state.view !== 'todo') showView('todo'); input.focus(); }
    }
    if (e.key === 'Escape') {
      closePopovers();
      closeSheet();
      if ((state.expandedId || state.expandedItem) && !editorFocused()) { state.expandedId = null; state.expandedItem = null; render(); }
    }
  });

  // Settings sheet
  $('#menuBtn').addEventListener('click', openSheet);
  $('#sheetClose').addEventListener('click', closeSheet);
  $('#scrim').addEventListener('click', closeSheet);
  $('#loginToggle').addEventListener('change', async (e) => {
    e.target.checked = await slate.setOpenAtLogin(e.target.checked);
    renderLoginSub(e.target.checked);
  });
  $('#installClaude').addEventListener('click', onClaudeButton);

  slate.onChange((d) => { setData(d); render(); });

  // To do · Lists
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  $('#backToLists').addEventListener('click', () => showView('lists'));
  wireLists();
  setInterval(render, 30000); // keep relative times fresh
}

// ---------- Views ----------
// Slate opens on To do; Lists reopens the list you had open last.
function showView(view) {
  closePopovers();
  state.expandedId = null;
  state.expandedItem = null;
  if (view === 'lists') {
    let last = null;
    try { last = localStorage.getItem('slate.lastList'); } catch (_) {}
    if (state.view !== 'list' && state.view !== 'lists' && last && state.lists.some((l) => l.id === last)) return openList(last);
    state.view = 'lists';
    try { localStorage.removeItem('slate.lastList'); } catch (_) {}
  } else {
    state.view = 'todo';
  }
  render();
  document.querySelector('.app').scrollTop = 0;
}

// ---------- Updates ----------
let updateState = { status: 'idle' };
function renderUpdate(s) {
  updateState = s || updateState;
  const { status, version, message } = updateState;
  const pill = $('#updatePill');
  pill.hidden = status !== 'ready';
  $('#updatePillText').textContent = `v${version} ready`;

  const text = {
    idle: 'Updates install automatically.',
    checking: 'Checking…',
    current: 'You’re up to date.',
    downloading: `Downloading v${version || ''}${message ? ` · ${message}` : ''}`,
    ready: `v${version} is ready. Restart to finish.`,
    error: message ? `Couldn’t check: ${message}` : 'Couldn’t check for updates.',
  }[status] || '';
  $('#updateStatus').textContent = text;
  const btn = $('#updateBtn');
  btn.textContent = status === 'ready' ? 'Restart now' : 'Check for updates';
  btn.disabled = status === 'checking' || status === 'downloading';
}
async function onUpdateAction() {
  if (updateState.status === 'ready') return slate.installUpdate();
  renderUpdate(await slate.checkUpdate());
}

let claudeState = 'not-connected';
let claudeWaiting = false;
let claudePoll = null;

function renderClaude(c) {
  claudeState = (c && c.status) || 'not-connected';
  if (claudeState === 'connected') {
    if (claudeWaiting) showToast('Connected to Claude. Try asking “what’s on my list?”', null, 7000);
    claudeWaiting = false;
    clearInterval(claudePoll);
  }
  const waiting = claudeWaiting && claudeState !== 'connected';
  $('#claudeSub').textContent = claudeState === 'connected'
    ? 'Connected. Ask Claude things like “what’s on my list?” or “add Arcane to my watch list”.'
    : waiting
      ? 'Three steps, one time only:'
      : 'Lets Claude Desktop see and update your tasks and lists. It takes three quick steps, once.';
  $('#claudeSteps').hidden = !waiting;
  $('#claudeWaiting').hidden = !waiting;
  $('#installClaude').textContent = claudeState === 'connected' ? 'Show extension file' : waiting ? 'Show the file again' : 'Connect to Claude';
  $('#installClaude').classList.toggle('btn-secondary', claudeState === 'connected' || waiting);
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

// Reminders only fire while Slate is running, so say so when it won't start by itself.
function renderLoginSub(on) {
  $('#loginSub').textContent = on
    ? 'Keeps reminders working in the background.'
    : 'Off: reminders won’t fire after a restart until you open Slate.';
  $('#loginSub').classList.toggle('warn', !on);
}

async function openSheet() {
  const s = await refreshSettings();
  $('#loginToggle').checked = !!s.openAtLogin;
  renderLoginSub(!!s.openAtLogin);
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
