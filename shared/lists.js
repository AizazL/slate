// Lists of things to watch, play, read (and any list the user makes).
// Items have a status instead of priorities or reminders, plus an optional rating.
'use strict';

const store = require('./store');
const { matchList } = require('./match');

const STATUSES = ['want', 'progress', 'finished', 'dropped'];
const RATINGS = ['loved', 'liked', 'meh']; // Loved · Liked · Not for me
const isDone = (status) => status === 'finished' || status === 'dropped';
const now = () => new Date().toISOString();

// "The Dune: Part Two!" and "dune part two" are the same thing.
function normTitle(title) {
  return String(title || '').toLowerCase().replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function cleanName(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim();
  if (!n) throw new Error('A list needs a name.');
  if (n.length > 40) throw new Error('List names can be up to 40 characters.');
  return n;
}

function cleanTitle(title) {
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  if (!t) throw new Error('An item needs a name.');
  return t.slice(0, 300);
}

function sortItems(items) {
  const rank = (i) => (i.status === 'progress' ? 0 : i.status === 'want' ? 1 : 2);
  return [...items].sort((a, b) => rank(a) - rank(b)
    || (a.status === 'want' ? b.createdAt.localeCompare(a.createdAt) : (b.statusAt || '').localeCompare(a.statusAt || '')));
}

// ---- Reading --------------------------------------------------------------

function lists() {
  const doc = store.readDoc();
  return doc.lists.map((l) => {
    const mine = doc.items.filter((i) => i.listId === l.id);
    return { ...l, open: mine.filter((i) => !isDone(i.status)).length, total: mine.length };
  });
}

function items(listId) {
  return sortItems(store.readDoc().items.filter((i) => !listId || i.listId === listId));
}

// Exact name first, then a unique prefix ("w" -> Watch). Case-insensitive.
function findList(query, all = store.readDoc().lists) {
  return matchList(query, all);
}

// Is this already on one of the lists?
function findDuplicate(title, { excludeId } = {}) {
  const key = normTitle(title);
  if (!key) return null;
  const doc = store.readDoc();
  const item = doc.items.find((i) => i.id !== excludeId && normTitle(i.title) === key);
  if (!item) return null;
  const list = doc.lists.find((l) => l.id === item.listId);
  return { item, listName: list ? list.name : '' };
}

// ---- Lists ----------------------------------------------------------------

function createList(name) {
  const clean = cleanName(name);
  return store.transact((doc) => {
    if (doc.lists.some((l) => l.name.toLowerCase() === clean.toLowerCase())) throw new Error(`You already have a list called ${clean}.`);
    const list = { id: store.newId(doc.lists, doc.items, doc.tasks), name: clean, kind: null, createdAt: now() };
    doc.lists.push(list);
    return list;
  });
}

function renameList(id, name) {
  const clean = cleanName(name);
  return store.transact((doc) => {
    const list = doc.lists.find((l) => l.id === id);
    if (!list) throw new Error('That list no longer exists.');
    if (doc.lists.some((l) => l.id !== id && l.name.toLowerCase() === clean.toLowerCase())) throw new Error(`You already have a list called ${clean}.`);
    list.name = clean;
    return list;
  });
}

function moveList(id, delta) {
  return store.transact((doc) => {
    const from = doc.lists.findIndex((l) => l.id === id);
    if (from === -1) throw new Error('That list no longer exists.');
    const to = Math.max(0, Math.min(doc.lists.length - 1, from + delta));
    doc.lists.splice(to, 0, doc.lists.splice(from, 1)[0]);
    return to;
  });
}

// Returns everything needed to put it back (undo).
function deleteList(id) {
  return store.transact((doc) => {
    const index = doc.lists.findIndex((l) => l.id === id);
    if (index === -1) throw new Error('That list no longer exists.');
    const [list] = doc.lists.splice(index, 1);
    const removed = doc.items.filter((i) => i.listId === id);
    doc.items = doc.items.filter((i) => i.listId !== id);
    return { list, index, items: removed };
  });
}

function restoreList({ list, index, items: saved = [] }) {
  return store.transact((doc) => {
    if (!doc.lists.some((l) => l.id === list.id)) doc.lists.splice(Math.min(index, doc.lists.length), 0, list);
    for (const item of saved) if (!doc.items.some((i) => i.id === item.id)) doc.items.push(item);
    return list;
  });
}

// ---- Items ----------------------------------------------------------------

function addItem({ listId, title, status = 'want', notes = '', rating = null }) {
  const clean = cleanTitle(title);
  if (!STATUSES.includes(status)) throw new Error(`Status must be one of: ${STATUSES.join(', ')}.`);
  if (rating !== null && !RATINGS.includes(rating)) throw new Error(`Rating must be one of: ${RATINGS.join(', ')}.`);
  return store.transact((doc) => {
    if (!doc.lists.some((l) => l.id === listId)) throw new Error('That list no longer exists.');
    const at = now();
    const item = {
      id: store.newId(doc.items, doc.tasks),
      listId,
      title: clean,
      status,
      rating,
      notes: String(notes || '').trim(),
      createdAt: at,
      updatedAt: at,
      statusAt: at,
    };
    doc.items.push(item);
    return item;
  });
}

function updateItem(id, patch = {}) {
  return store.transact((doc) => {
    const item = doc.items.find((i) => i.id === id);
    if (!item) throw new Error(`No item with id "${id}".`);
    if (patch.title !== undefined) item.title = cleanTitle(patch.title);
    if (patch.notes !== undefined) item.notes = String(patch.notes || '').trim();
    if (patch.status !== undefined && patch.status !== item.status) {
      if (!STATUSES.includes(patch.status)) throw new Error(`Status must be one of: ${STATUSES.join(', ')}.`);
      item.status = patch.status;
      item.statusAt = now();
    }
    if (patch.rating !== undefined) {
      if (patch.rating !== null && !RATINGS.includes(patch.rating)) throw new Error(`Rating must be one of: ${RATINGS.join(', ')}.`);
      item.rating = patch.rating;
    }
    if (patch.listId !== undefined && patch.listId !== item.listId) {
      if (!doc.lists.some((l) => l.id === patch.listId)) throw new Error('That list no longer exists.');
      item.listId = patch.listId;
    }
    item.updatedAt = now();
    return item;
  });
}

function removeItem(id) {
  return store.transact((doc) => {
    const i = doc.items.findIndex((x) => x.id === id);
    if (i === -1) throw new Error(`No item with id "${id}".`);
    return doc.items.splice(i, 1)[0];
  });
}

module.exports = {
  STATUSES, RATINGS, isDone, normTitle, sortItems,
  lists, items, findList, findDuplicate,
  createList, renameList, moveList, deleteList, restoreList,
  addItem, updateItem, removeItem,
};
