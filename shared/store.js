// Shared task store used by both the desktop app and the Claude extension.
// Plain JSON file, atomic writes, zero dependencies.
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PRIORITIES = ['high', 'medium', 'low', 'none'];
const PRIORITY_RANK = { high: 0, medium: 1, low: 2, none: 3 };

function dataDir() {
  if (process.env.SLATE_DATA_DIR) return process.env.SLATE_DATA_DIR;
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Slate');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Slate');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Slate');
}

function dataFile() {
  return path.join(dataDir(), 'tasks.json');
}

function emptyDoc() {
  return { version: 1, tasks: [] };
}

function backupFile() {
  return path.join(dataDir(), 'tasks.backup.json');
}

function parseDoc(raw) {
  const doc = JSON.parse(raw);
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.tasks)) throw new Error('Not a Slate task file');
  return doc;
}

// Set when an unreadable task file was moved aside, so the app can tell the user.
let lastRecovery = null;

function read() {
  const file = dataFile();
  let raw;
  for (let attempt = 0; ; attempt++) {
    try {
      raw = fs.readFileSync(file, 'utf8');
      break;
    } catch (e) {
      if (e.code === 'ENOENT') return emptyDoc();
      // Briefly locked while the other process saves (Windows): retry, never treat as empty.
      if (attempt < 10 && (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES')) { sleep(25); continue; }
      throw e;
    }
  }
  try {
    return parseDoc(raw);
  } catch (_) {
    // Damaged file: keep it for inspection, fall back to the daily backup.
    const aside = path.join(dataDir(), `tasks.damaged-${Date.now()}.json`);
    try { fs.renameSync(file, aside); } catch (_) {}
    let doc = emptyDoc();
    let restored = false;
    try {
      doc = parseDoc(fs.readFileSync(backupFile(), 'utf8'));
      restored = true;
    } catch (_) {}
    lastRecovery = { at: new Date().toISOString(), restored, damagedCopy: aside };
    write(doc);
    return doc;
  }
}

function takeRecovery() {
  const r = lastRecovery;
  lastRecovery = null;
  return r;
}

// One rolling backup, refreshed at most once a day, before the first change of the day.
function backupIfStale() {
  const file = dataFile();
  const bak = backupFile();
  try {
    const st = fs.statSync(bak);
    if (Date.now() - st.mtimeMs < 24 * 60 * 60 * 1000) return;
  } catch (_) {}
  try {
    parseDoc(fs.readFileSync(file, 'utf8')); // only back up a good file
    fs.copyFileSync(file, bak);
  } catch (_) {}
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function write(doc) {
  const file = dataFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
  // On Windows a rename can briefly fail if another process has the file open.
  for (let i = 0; i < 10; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (i === 9) {
        try { fs.unlinkSync(tmp); } catch (_) {}
        throw e;
      }
      sleep(30);
    }
  }
}

// Always re-read before changing so two processes never clobber each other.
function mutate(fn) {
  backupIfStale();
  const doc = read();
  const result = fn(doc);
  write(doc);
  return result;
}

function newId(existing) {
  let id;
  do {
    id = crypto.randomBytes(4).toString('hex').slice(0, 6);
  } while (existing.some((t) => t.id === id));
  return id;
}

function normPriority(p) {
  if (p == null) return 'none';
  const v = String(p).toLowerCase().trim();
  if (v === 'med') return 'medium';
  if (v === '1' || v === 'p1') return 'high';
  if (v === '2' || v === 'p2') return 'medium';
  if (v === '3' || v === 'p3') return 'low';
  return PRIORITIES.includes(v) ? v : 'none';
}

function normDate(d) {
  if (d == null || d === '') return null;
  const date = new Date(d);
  if (isNaN(date.getTime())) throw new Error(`Invalid date: ${d}`);
  return date.toISOString();
}

function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.done) return (b.doneAt || '').localeCompare(a.doneAt || '');
    const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pr) return pr;
    if (a.remindAt && b.remindAt) return a.remindAt.localeCompare(b.remindAt);
    if (a.remindAt) return -1;
    if (b.remindAt) return 1;
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });
}

function list({ includeCompleted = true } = {}) {
  const tasks = sortTasks(read().tasks);
  return includeCompleted ? tasks : tasks.filter((t) => !t.done);
}

function add({ title, notes = '', priority = 'none', remindAt = null }) {
  const clean = String(title || '').trim();
  if (!clean) throw new Error('A task needs a title.');
  return mutate((doc) => {
    const now = new Date().toISOString();
    const task = {
      id: newId(doc.tasks),
      title: clean,
      notes: String(notes || '').trim(),
      priority: normPriority(priority),
      remindAt: normDate(remindAt),
      reminded: false,
      done: false,
      doneAt: null,
      createdAt: now,
      updatedAt: now,
    };
    doc.tasks.push(task);
    return task;
  });
}

function update(id, patch = {}) {
  return mutate((doc) => {
    const task = doc.tasks.find((t) => t.id === id);
    if (!task) throw new Error(`No task with id "${id}".`);
    if (patch.title !== undefined) {
      const clean = String(patch.title).trim();
      if (!clean) throw new Error('Title cannot be empty.');
      task.title = clean;
    }
    if (patch.notes !== undefined) task.notes = String(patch.notes || '').trim();
    if (patch.priority !== undefined) task.priority = normPriority(patch.priority);
    if (patch.remindAt !== undefined) {
      const next = normDate(patch.remindAt);
      if (next !== task.remindAt) task.reminded = false;
      task.remindAt = next;
    }
    if (patch.reminded !== undefined) task.reminded = !!patch.reminded;
    if (patch.done !== undefined && !!patch.done !== task.done) {
      task.done = !!patch.done;
      task.doneAt = task.done ? new Date().toISOString() : null;
    }
    task.updatedAt = new Date().toISOString();
    return task;
  });
}

function remove(id) {
  return mutate((doc) => {
    const i = doc.tasks.findIndex((t) => t.id === id);
    if (i === -1) throw new Error(`No task with id "${id}".`);
    return doc.tasks.splice(i, 1)[0];
  });
}

function restore(task) {
  return mutate((doc) => {
    if (!doc.tasks.some((t) => t.id === task.id)) doc.tasks.push(task);
    return task;
  });
}

function clearCompleted() {
  return mutate((doc) => {
    const before = doc.tasks.length;
    doc.tasks = doc.tasks.filter((t) => !t.done);
    return before - doc.tasks.length;
  });
}

// Put tasks back exactly as they were (used to undo a batch of changes).
function revert({ remove: removeIds = [], put = [] }) {
  return mutate((doc) => {
    doc.tasks = doc.tasks.filter((t) => !removeIds.includes(t.id));
    for (const t of put) {
      const i = doc.tasks.findIndex((x) => x.id === t.id);
      if (i === -1) doc.tasks.push(t); else doc.tasks[i] = t;
    }
    return true;
  });
}

function pruneCompleted(days = 30) {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const stale = read().tasks.some((t) => t.done && t.doneAt && new Date(t.doneAt).getTime() < cutoff);
  if (!stale) return 0;
  return mutate((doc) => {
    const before = doc.tasks.length;
    doc.tasks = doc.tasks.filter((t) => !(t.done && t.doneAt && new Date(t.doneAt).getTime() < cutoff));
    return before - doc.tasks.length;
  });
}

module.exports = {
  PRIORITIES, dataDir, dataFile, read, list, add, update, remove, restore, revert, clearCompleted,
  pruneCompleted, sortTasks, takeRecovery,
};
