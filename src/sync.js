'use strict';
// Keeps the window in sync with the data file and says what Claude changed.
//
// We keep a snapshot of tasks, lists and items as of our own last write. Anything
// that changes the file without going through this process is the Claude extension.

const fs = require('fs');
const path = require('path');
const store = require('../shared/store');
const lists = require('../shared/lists');

const TASK_FIELDS = ['title', 'notes', 'priority', 'remindAt', 'done'];
const ITEM_FIELDS = ['title', 'notes', 'status', 'rating', 'listId'];

// Everything the window shows.
function data() {
  return { tasks: store.list(), lists: lists.lists(), items: lists.items() };
}

const listShape = (ls) => JSON.stringify(ls.map((l) => [l.id, l.name]));

function diffById(before, afterList, fields, isDone) {
  const after = new Map(afterList.map((t) => [t.id, t]));
  const changes = { added: [], deleted: [], completed: [], reopened: [], edited: [] };
  for (const [id, t] of after) {
    const prev = before.get(id);
    if (!prev) { changes.added.push(t); continue; }
    const changed = fields.filter((k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(t[k] ?? null));
    if (!changed.length) continue;
    const wasDone = isDone(prev);
    const nowDone = isDone(t);
    if (!wasDone && nowDone) changes.completed.push(t);
    else if (wasDone && !nowDone) changes.reopened.push(t);
    else changes.edited.push(t);
  }
  for (const [id, t] of before) if (!after.has(id)) changes.deleted.push(t);
  return changes;
}

const count = (c) => c.added.length + c.deleted.length + c.completed.length + c.reopened.length + c.edited.length;
const quote = (t) => `“${t.title.length > 38 ? `${t.title.slice(0, 36)}…` : t.title}”`;

// One kind of change gets a specific message; a mix falls back to a count.
function onlyGroup(groups) {
  const present = groups.filter(([, list]) => list.length);
  return present.length === 1 ? present[0] : null;
}

function describeTasks(c) {
  const group = onlyGroup([
    ['added', c.added], ['crossed off', c.completed], ['deleted', c.deleted], ['reopened', c.reopened], ['updated', c.edited],
  ]);
  if (!group) return null;
  const [verb, list] = group;
  return list.length === 1 ? `Claude ${verb} ${quote(list[0])}` : `Claude ${verb} ${list.length} tasks`;
}

function describeItems(c, listNames) {
  const group = onlyGroup([
    ['added', c.added], ['finished', c.completed], ['removed', c.deleted], ['reopened', c.reopened], ['updated', c.edited],
  ]);
  if (!group) return null;
  const [verb, list] = group;
  const places = new Set(list.map((i) => i.listId));
  const where = places.size === 1 ? listNames.get(list[0].listId) : null;
  const prep = verb === 'added' ? 'to' : verb === 'removed' ? 'from' : 'in';
  const what = list.length > 1 ? `${list.length} items` : quote(list[0]);
  return `Claude ${verb} ${what}${where ? ` ${prep} ${where}` : ''}`;
}

function recoveryMessage(r) {
  return r.restored
    ? 'Your task file was damaged, so Slate restored it from its daily backup.'
    : 'Your task file was damaged and couldn’t be restored. A copy was kept in the Slate data folder.';
}

// send(channel, payload) talks to the window; onSnapshot(tasks) runs after every
// snapshot (it schedules the next reminder).
function createSync({ send, onSnapshot }) {
  let snapshot = { tasks: new Map(), items: new Map(), lists: '' };
  let pendingBase = null;
  let settleTimer = null;
  let lastExternal = null;

  function takeSnapshot(d = data()) {
    snapshot = {
      tasks: new Map(d.tasks.map((t) => [t.id, t])),
      items: new Map(d.items.map((i) => [i.id, i])),
      lists: listShape(d.lists),
    };
    onSnapshot(d.tasks);
    return d;
  }

  // Every write this app makes goes through here, so it never looks like Claude's.
  function own(fn) {
    // Settle any change still waiting first. Otherwise a quick second write (create a
    // list, then delete it) is compared against a snapshot from before the first one
    // and looks like Claude's.
    if (settleTimer) { clearTimeout(settleTimer); settleExternal(); }
    const result = fn();
    takeSnapshot();
    return result;
  }

  const sendData = (d = data()) => send('data:changed', d);

  function settleExternal() {
    settleTimer = null;
    const base = pendingBase;
    pendingBase = null;
    const now = takeSnapshot();
    const recovery = store.takeRecovery();
    if (recovery) send('notice', recoveryMessage(recovery));

    // Our own writes already updated the snapshot, so they show up here as no change.
    const taskChanges = diffById(base.tasks, now.tasks, TASK_FIELDS, (t) => t.done);
    const itemChanges = diffById(base.items, now.items, ITEM_FIELDS, (i) => lists.isDone(i.status));
    const listsChanged = base.lists !== listShape(now.lists);
    const nTasks = count(taskChanges);
    const nItems = count(itemChanges);
    if (!nTasks && !nItems && !listsChanged && !recovery) return;
    sendData(now);
    if (!nTasks && !nItems && !listsChanged) return;

    const listNames = new Map(now.lists.map((l) => [l.id, l.name]));
    const message = listsChanged && !nTasks && !nItems ? 'Claude updated your lists'
      : !nItems ? describeTasks(taskChanges) || `Claude made ${nTasks} changes`
      : !nTasks && !listsChanged ? describeItems(itemChanges, listNames) || `Claude made ${nItems} changes`
      : `Claude made ${nTasks + nItems} changes`;

    // Undo restores tasks and items; changes to the lists themselves aren't undoable here.
    const revertOf = (c, baseMap) => ({
      remove: c.added.map((x) => x.id),
      put: [...c.deleted, ...c.completed, ...c.reopened, ...c.edited].map((x) => baseMap.get(x.id)),
    });
    lastExternal = listsChanged ? null : {
      token: Date.now(),
      tasks: revertOf(taskChanges, base.tasks),
      items: revertOf(itemChanges, base.items),
    };
    const highlight = [taskChanges, itemChanges].flatMap((c) => [...c.added, ...c.completed, ...c.reopened, ...c.edited]).map((x) => x.id);
    send('data:external', { message, token: lastExternal && lastExternal.token, highlight });
  }

  function onFileChanged() {
    // Claude may write several times for one request; wait until it goes quiet.
    if (!pendingBase) pendingBase = snapshot;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settleExternal, 700);
  }

  function undoExternal(token) {
    if (!lastExternal || lastExternal.token !== token) throw new Error('Nothing to undo.');
    const { tasks, items } = lastExternal;
    lastExternal = null;
    own(() => { store.revert(tasks, 'tasks'); store.revert(items, 'items'); });
    sendData();
    return true;
  }

  function watch() {
    const file = store.dataFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Polling watch is reliable on Windows with atomic rename-writes.
    fs.watchFile(file, { interval: 500 }, onFileChanged);
  }

  return {
    data, own, sendData, takeSnapshot, undoExternal, watch,
    tasks: () => [...snapshot.tasks.values()],
  };
}

module.exports = { createSync, data, diffById, describeTasks, describeItems, recoveryMessage, TASK_FIELDS, ITEM_FIELDS };
