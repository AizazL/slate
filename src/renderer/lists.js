'use strict';
/* global slate, state, $, esc, render, act, showToast, showChoices, closePopovers, placePopover, flash, fitHeight,
   displayOrder, positions, slideMoved, editorFocused, fmtDay */
/* exported renderListsIndex, renderListView, wireLists, openList, renderListChip, addItemFlow */
// Lists: things to watch, play, read (and any list you make). Loaded before app.js;
// everything here runs after app.js has set up the shared helpers.

const KIND_LABEL = { watch: 'to watch', play: 'to play', read: 'to read' };
const KIND_DOING = { watch: 'Watching', play: 'Playing', read: 'Reading' };
const STATUS = [
  { key: 'want', label: 'Want' },
  { key: 'progress', label: 'In progress' },
  { key: 'finished', label: 'Finished' },
  { key: 'dropped', label: 'Didn’t finish' },
];
const RATING = [
  { key: 'loved', label: 'Loved' },
  { key: 'liked', label: 'Liked' },
  { key: 'meh', label: 'Not for me' },
];
const ratingLabel = (r) => (RATING.find((x) => x.key === r) || {}).label;
const isDone = (status) => status === 'finished' || status === 'dropped';
// The status circle: a ring, half-filled while in progress, a tick or a dash when done.
const ITEM_ICON = '<svg viewBox="0 0 24 24"><circle class="ring" cx="12" cy="12" r="11"/><path class="half" d="M12 1a11 11 0 0 0 0 22z"/><path class="tick" d="M7.6 12.4l3 3 5.8-6.2"/><path class="dash" d="M8 12h8"/></svg>';

const currentList = () => state.lists.find((l) => l.id === state.listId);
const listName = (id) => (state.lists.find((l) => l.id === id) || {}).name || '';

// "12 to watch", "4 places to eat"
function listsLabel(list) {
  return KIND_LABEL[list.kind] || list.name.toLowerCase();
}

// ---------- Index ----------
function renderListsIndex() {
  $('#count').textContent = state.lists.length;
  $('#countLabel').textContent = state.lists.length === 1 ? 'list' : 'lists';
  $('#listIndex').innerHTML = state.lists.map((l) => {
    const name = state.renaming === l.id
      ? `<input class="lname-input" value="${esc(l.name)}" maxlength="40" aria-label="List name" />`
      : `<span class="lname">${esc(l.name)}</span>`;
    // What you're in the middle of, so the index answers "what was I watching?"
    const doing = state.items.filter((i) => i.listId === l.id && i.status === 'progress').map((i) => i.title);
    const sub = doing.length ? `<span class="lsub">${KIND_DOING[l.kind] || 'In progress'}: ${esc(doing.join(', '))}</span>` : '';
    return `<li class="lrow" data-id="${l.id}">
      <div class="lopen" data-action="open"><span class="lmain">${name}${sub}</span><span class="lcount">${l.open || ''}</span></div>
      <button class="icon-btn lmore" data-action="list-menu" aria-label="List options"><svg viewBox="0 0 24 24" width="18" height="18"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>
    </li>`;
  }).join('');
  const input = $('.lname-input');
  if (input && document.activeElement !== input) { input.focus(); input.select(); }
}

function openList(id) {
  state.view = 'list';
  state.listId = id;
  state.expandedItem = null;
  state.itemComposer = { parsed: null, confirmDup: false };
  try { localStorage.setItem('slate.lastList', id); } catch (_) {}
  $('#itemTitle').value = '';
  render();
  document.querySelector('.app').scrollTop = 0;
}

function openListMenu(anchor, list) {
  closePopovers();
  const index = state.lists.findIndex((l) => l.id === list.id);
  const pop = $('#listMenu');
  const opt = (action, label, enabled = true) => (enabled ? `<button class="pop-item" data-menu="${action}">${label}</button>` : '');
  pop.innerHTML = opt('rename', 'Rename') + opt('up', 'Move up', index > 0) + opt('down', 'Move down', index < state.lists.length - 1)
    + '<button class="pop-item danger" data-menu="delete">Delete list</button>';
  pop.onclick = async (e) => {
    const b = e.target.closest('[data-menu]');
    if (!b) return;
    closePopovers();
    if (b.dataset.menu === 'rename') { state.renaming = list.id; render(); }
    if (b.dataset.menu === 'up') act(() => slate.moveList(list.id, -1));
    if (b.dataset.menu === 'down') act(() => slate.moveList(list.id, 1));
    if (b.dataset.menu === 'delete') {
      let saved = null;
      await act(async () => { saved = await slate.deleteList(list.id); });
      if (saved) {
        const n = saved.items.length;
        showToast(`Deleted ${list.name}${n ? ` and its ${n} item${n === 1 ? '' : 's'}` : ''}`, () => slate.restoreList(saved), 8000);
      }
    }
  };
  placePopover(pop, anchor);
}

async function finishRename(input, save) {
  const id = state.renaming;
  state.renaming = null;
  const list = state.lists.find((l) => l.id === id);
  const name = input.value.trim();
  if (save && list && name && name !== list.name) await act(() => slate.renameList(id, name));
  else render();
}

// ---------- One list ----------
// While an item is open it stays where it was (section and position), like tasks.
function sectionOf(item) {
  if (item.id === state.expandedItem && state.expandedSection) return state.expandedSection;
  return isDone(item.status) ? 'done' : 'open';
}

function renderListView() {
  const list = currentList();
  if (!list) return;
  const mine = state.items.filter((i) => i.listId === list.id);
  const open = mine.filter((i) => sectionOf(i) === 'open');
  const done = mine.filter((i) => sectionOf(i) === 'done');
  if (state.expandedItem && !mine.some((i) => i.id === state.expandedItem)) state.expandedItem = null;

  $('#count').textContent = mine.filter((i) => !isDone(i.status) && !state.completing.has(i.id)).length;
  $('#countLabel').textContent = listsLabel(list);
  $('#itemTitle').placeholder = `Add to ${list.name}`;

  const ordered = displayOrder(open, 'items', state.expandedSection === 'open' ? state.expandedItem : null);
  const before = positions('#itemList');
  $('#itemList').innerHTML = ordered.map(itemRowHTML).join('');
  $('#finishedList').innerHTML = done.map(itemRowHTML).join('');
  slideMoved(before, ordered, 'items', '#itemList');
  document.querySelectorAll('#viewList .ed-title').forEach(fitHeight);

  $('#itemEmpty').hidden = open.length > 0;
  // Empty: point at the shortcut that adds here from anywhere.
  const tag = `#${list.name.toLowerCase().replace(/\s+/g, '-')}`;
  $('#itemEmptyText').textContent = done.length ? `Nothing left ${listsLabel(list).startsWith('to ') ? listsLabel(list) : 'on this list'}.` : 'Nothing here yet.';
  $('#itemEmptyHint').textContent = `Type “${tag}” after anything in To do to add it here.`;
  $('#finishedSection').hidden = done.length === 0;
  $('#finishedSection').classList.toggle('open', !!state.finishedOpen);
  $('#finishedCount').textContent = done.length;
  renderItemComposer();
}

function itemRowHTML(i) {
  const expanded = state.expandedItem === i.id;
  const classes = ['item', 'litem'];
  if (isDone(i.status)) classes.push('is-done');
  if (state.completing.has(i.id)) classes.push('completing');
  if (!state.seen.has(i.id) && state.seen.size) classes.push('entering');
  if (expanded) classes.push('expanded');

  let meta = '';
  if (i.status === 'progress') meta += '<span class="istatus">In progress</span>';
  if (i.status === 'dropped') meta += '<span class="istatus muted">Didn’t finish</span>';
  if (i.rating) meta += `<span class="irating ${i.rating}">${ratingLabel(i.rating)}</span>`;
  if (i.notes && !expanded) meta += `<span class="note">${esc(i.notes.split('\n')[0])}</span>`;
  const title = expanded
    ? `<textarea class="title ed-title" rows="1" maxlength="300" aria-label="Title">${esc(i.title)}</textarea>`
    : `<div class="title">${esc(i.title)}</div>`;

  return `<li class="${classes.join(' ')}" data-id="${i.id}" data-status="${i.status}">
    <div class="item-inner">
      <div class="row">
        <button class="check" data-action="item-toggle" aria-label="${isDone(i.status) ? 'Not finished' : 'Mark finished'}">${ITEM_ICON}</button>
        <div class="body" data-action="item-expand">
          ${title}
          ${expanded ? '' : `<div class="meta">${meta}</div>`}
        </div>
      </div>
      ${expanded ? itemEditorHTML(i) : ''}
    </div>
  </li>`;
}

// "Added Nov 3 · Finished yesterday": a little history, since finished things are kept.
function itemDates(i) {
  const parts = [`Added ${fmtDay(i.createdAt)}`];
  const verb = { progress: 'Started', finished: 'Finished', dropped: 'Stopped' }[i.status];
  if (verb && i.statusAt) parts.push(`${verb} ${fmtDay(i.statusAt)}`);
  return parts.join(' · ');
}

function itemEditorHTML(i) {
  const seg = (items, current, action) => items.map((x) => `<button data-action="${action}" data-value="${x.key}" class="${current === x.key ? 'on' : ''}">${x.label}</button>`).join('');
  return `<div class="editor">
    <textarea class="ed-notes" placeholder="Notes, like who recommended it" rows="2">${esc(i.notes || '')}</textarea>
    <div class="editor-row"><div class="seg">${seg(STATUS, i.status, 'set-status')}</div></div>
    ${isDone(i.status) ? `<div class="editor-row"><div class="seg">${seg(RATING, i.rating, 'set-rating')}</div></div>` : ''}
    <div class="editor-row">
      <button class="pill" data-action="move">${esc(listName(i.listId))}<svg viewBox="0 0 24 24" width="12" height="12"><path d="M6 9l6 6 6-6"/></svg></button>
      <span class="idates">${itemDates(i)}</span>
      <button class="del" data-action="delete-item">Delete</button>
    </div>
  </div>`;
}

// ---------- Adding ----------
const STATUS_WORD = { want: 'not started', progress: 'in progress', finished: 'finished', dropped: 'didn’t finish' };

// Where a typed item will go, or that it's already on a list. The hint next to it
// says what Enter will do.
function renderListChip(el, parsed, confirmDup, hint) {
  const target = parsed && parsed.list;
  const dup = parsed && parsed.duplicate;
  el.hidden = !target && !dup;
  el.classList.toggle('dup', !!dup);
  if (dup) {
    const detail = [STATUS_WORD[dup.status], ratingLabel(dup.rating)].filter(Boolean).join(', ');
    el.textContent = `Already in ${dup.listName} · ${detail}`;
  } else if (target) {
    el.textContent = `→ ${target.name}`;
  }
  if (hint) hint.textContent = dup && confirmDup ? 'Enter again to add anyway' : 'Enter to add';
}

// Adds unless it's a duplicate the user hasn't confirmed yet (a second Enter).
// holder.confirmDup tracks that. Returns true once added.
async function addItemFlow({ listId, listName: name, title, duplicate }, holder) {
  if (duplicate && !holder.confirmDup) { holder.confirmDup = true; return false; }
  holder.confirmDup = false;
  let item = null;
  await act(async () => { item = await slate.addItem({ listId, title }); });
  if (!item) return false;
  if (state.view === 'list' && state.listId === listId) flash([item.id]);
  else {
    showChoices(`Added “${title}” to ${name}`, [
      { label: 'View', run: () => openList(listId) },
      { label: 'Undo', id: 'toastUndo', run: () => slate.revertItems({ remove: [item.id] }) },
    ], 6000);
  }
  return true;
}

// The add box inside a list: plain text goes to this list; "#play" sends it elsewhere.
let itemParseTimer = null;
function scheduleItemParse() {
  clearTimeout(itemParseTimer);
  itemParseTimer = setTimeout(async () => {
    const text = $('#itemTitle').value;
    state.itemComposer.parsed = text.trim() ? await readItemText(text) : null;
    renderItemComposer();
  }, 100);
}

async function readItemText(text) {
  const parsed = await slate.parse(text).catch(() => null);
  if (parsed && parsed.list) return parsed;
  const title = text.replace(/\s+/g, ' ').trim();
  const dup = await slate.findDuplicate(title).catch(() => null);
  return { title, list: null, duplicate: dup || undefined };
}

function renderItemComposer() {
  const c = state.itemComposer;
  const parsed = c.parsed && c.parsed.list && c.parsed.list.id === state.listId ? { ...c.parsed, list: null } : c.parsed;
  renderListChip($('#itemChip'), parsed, c.confirmDup, $('#itemHint'));
  $('#itemForm').classList.toggle('open', !$('#itemChip').hidden);
}

async function addFromItemComposer() {
  const input = $('#itemTitle');
  const parsed = await readItemText(input.value);
  if (!parsed.title) return;
  const target = parsed.list || currentList();
  const added = await addItemFlow({ listId: target.id, listName: target.name, title: parsed.title, duplicate: parsed.duplicate }, state.itemComposer);
  if (added) { input.value = ''; state.itemComposer.parsed = null; }
  renderItemComposer();
}

// ---------- Item actions ----------
function finishItem(item) {
  state.completing.add(item.id);
  if (state.expandedItem === item.id) state.expandedItem = null;
  render();
  setTimeout(() => {
    const li = document.querySelector(`#viewList .item[data-id="${item.id}"]`);
    if (li) li.classList.add('leaving');
    setTimeout(async () => {
      try { await slate.updateItem(item.id, { status: 'finished' }); } catch (e) { showToast(e.message); }
      state.completing.delete(item.id);
      await act(() => {});
      // A quick, skippable rating.
      showChoices('How was it?', RATING.map((r) => ({ label: r.label, run: () => slate.updateItem(item.id, { rating: r.key }) })), 9000, item.title);
    }, 320);
  }, 520);
}

function openMovePicker(anchor, item) {
  closePopovers();
  const pop = $('#listMenu');
  const others = state.lists.filter((l) => l.id !== item.listId);
  pop.innerHTML = others.length
    ? others.map((l) => `<button class="pop-item" data-to="${l.id}">Move to ${esc(l.name)}</button>`).join('')
    : '<div class="pop-empty">No other lists yet</div>';
  pop.onclick = async (e) => {
    const b = e.target.closest('[data-to]');
    if (!b) return;
    closePopovers();
    const from = item.listId;
    state.expandedItem = null;
    await act(() => slate.updateItem(item.id, { listId: b.dataset.to }));
    showToast(`Moved to ${listName(b.dataset.to)}`, () => slate.updateItem(item.id, { listId: from }));
  };
  placePopover(pop, anchor);
}

async function saveItemEditor(li) {
  const item = state.items.find((i) => i.id === li.dataset.id);
  if (!item) return false;
  const title = li.querySelector('.ed-title').value.trim();
  const notes = li.querySelector('.ed-notes').value.trim();
  const patch = {};
  if (title && title !== item.title) patch.title = title;
  if (notes !== (item.notes || '')) patch.notes = notes;
  if (!Object.keys(patch).length) return false;
  try { Object.assign(item, await slate.updateItem(item.id, patch)); } catch (e) { showToast(e.message); }
  return true;
}

function onItemClick(e) {
  if (e.target.matches('textarea, input')) return;
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const li = el.closest('.item');
  const item = state.items.find((i) => i.id === li.dataset.id);
  if (!item) return;
  switch (el.dataset.action) {
    case 'item-toggle':
      if (isDone(item.status)) act(() => slate.updateItem(item.id, { status: 'want' }));
      else if (!state.completing.has(item.id)) finishItem(item);
      break;
    case 'item-expand':
      if (state.expandedItem === item.id) { state.expandedItem = null; } else {
        state.expandedItem = item.id;
        state.expandedSection = isDone(item.status) ? 'done' : 'open';
      }
      render();
      break;
    case 'set-status':
      act(() => slate.updateItem(item.id, { status: el.dataset.value }));
      break;
    case 'set-rating':
      act(() => slate.updateItem(item.id, { rating: item.rating === el.dataset.value ? null : el.dataset.value }));
      break;
    case 'move':
      openMovePicker(el, item);
      break;
    case 'delete-item':
      state.expandedItem = null;
      act(() => slate.removeItem(item.id)).then(() => showToast(`Removed “${item.title}”`, () => slate.revertItems({ put: [item] })));
      break;
  }
}

// ---------- Wiring ----------
function wireLists() {
  state.itemComposer = { parsed: null, confirmDup: false };

  $('#listIndex').addEventListener('click', (e) => {
    const row = e.target.closest('.lrow');
    if (!row || e.target.matches('input')) return;
    const list = state.lists.find((l) => l.id === row.dataset.id);
    const action = e.target.closest('[data-action]');
    if (action && action.dataset.action === 'list-menu') return openListMenu(action, list);
    if (state.renaming !== list.id) openList(list.id);
  });
  $('#listIndex').addEventListener('keydown', (e) => {
    if (!e.target.matches('.lname-input')) return;
    if (e.key === 'Enter') { e.preventDefault(); finishRename(e.target, true); }
    if (e.key === 'Escape') { e.stopPropagation(); finishRename(e.target, false); }
  });
  $('#listIndex').addEventListener('focusout', (e) => {
    if (e.target.matches('.lname-input') && state.renaming) finishRename(e.target, true);
  });

  $('#newListForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#newListInput');
    const name = input.value.trim();
    if (!name) return;
    let created = null;
    await act(async () => { created = await slate.createList(name); });
    if (created) { input.value = ''; input.blur(); openList(created.id); }
  });

  $('#itemForm').addEventListener('submit', (e) => { e.preventDefault(); addFromItemComposer(); });
  $('#itemTitle').addEventListener('input', () => { state.itemComposer.confirmDup = false; scheduleItemParse(); });
  $('#itemTitle').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.target.value = ''; state.itemComposer.parsed = null; renderItemComposer(); e.target.blur(); } });

  for (const id of ['#itemList', '#finishedList']) {
    const el = $(id);
    el.addEventListener('click', onItemClick);
    el.addEventListener('focusout', (e) => {
      const li = e.target.closest('.item');
      if (li && e.target.matches('.ed-title, .ed-notes')) {
        saveItemEditor(li).then((changed) => { if ((changed || state.pendingRender) && !editorFocused()) render(); });
      }
    });
    el.addEventListener('input', (e) => { if (e.target.matches('.ed-title')) fitHeight(e.target); });
    el.addEventListener('keydown', (e) => {
      if (e.target.matches('.ed-title') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    });
  }
  $('#finishedToggle').addEventListener('click', () => { state.finishedOpen = !state.finishedOpen; render(); });

  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('#listMenu, [data-action="list-menu"], [data-action="move"]')) $('#listMenu').hidden = true;
  });
}
