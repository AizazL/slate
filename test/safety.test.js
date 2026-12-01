'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slate-safety-'));
process.env.SLATE_DATA_DIR = dir;
const store = require('../shared/store');
const file = path.join(dir, 'tasks.json');
const backup = path.join(dir, 'tasks.backup.json');

test('a damaged file is set aside and restored from the daily backup', () => {
  store.add({ title: 'one' });
  store.add({ title: 'two' }); // second write creates the backup from the first state
  assert.ok(fs.existsSync(backup));

  fs.writeFileSync(file, '{"version":1,"tasks":[{"id":'); // truncated
  const titles = store.list().map((t) => t.title);
  assert.ok(titles.includes('one'), 'restored from backup');

  const rec = store.takeRecovery();
  assert.equal(rec.restored, true);
  assert.ok(fs.existsSync(rec.damagedCopy), 'damaged copy kept');
  assert.equal(store.takeRecovery(), null);
});

test('a damaged file with no backup is kept, not overwritten', () => {
  fs.rmSync(backup, { force: true });
  fs.writeFileSync(file, 'garbage');
  assert.deepEqual(store.list(), []);
  const rec = store.takeRecovery();
  assert.equal(rec.restored, false);
  assert.equal(fs.readFileSync(rec.damagedCopy, 'utf8'), 'garbage');
});

test('completed tasks older than 30 days are pruned', () => {
  const old = store.add({ title: 'old' });
  const fresh = store.add({ title: 'fresh' });
  store.update(old.id, { done: true });
  store.update(fresh.id, { done: true });
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  doc.tasks.find((t) => t.id === old.id).doneAt = new Date(Date.now() - 31 * 864e5).toISOString();
  fs.writeFileSync(file, JSON.stringify(doc));
  assert.equal(store.pruneCompleted(30), 1);
  const ids = store.list().map((t) => t.id);
  assert.ok(!ids.includes(old.id) && ids.includes(fresh.id));
});

test('revert removes added tasks and restores previous versions', () => {
  const a = store.add({ title: 'keep me' });
  const before = store.list().find((t) => t.id === a.id);
  store.update(a.id, { title: 'changed by claude' });
  const b = store.add({ title: 'added by claude' });
  store.revert({ remove: [b.id], put: [before] });
  const now = store.list();
  assert.equal(now.find((t) => t.id === a.id).title, 'keep me');
  assert.ok(!now.some((t) => t.id === b.id));
});

test('a lock left by a crashed process is cleared, a live one is waited for', () => {
  const lockFile = `${file}.lock`;
  fs.writeFileSync(lockFile, '');
  const old = new Date(Date.now() - 60 * 1000);
  fs.utimesSync(lockFile, old, old);
  store.add({ title: 'after a crash' }); // would throw if the stale lock blocked it
  assert.ok(!fs.existsSync(lockFile), 'stale lock removed and own lock released');

  fs.writeFileSync(lockFile, ''); // fresh lock held by "another process", released 300ms later
  const started = Date.now();
  require('child_process').spawn(process.execPath, ['-e', `setTimeout(() => require('fs').rmSync(${JSON.stringify(lockFile)}, { force: true }), 300)`]);
  store.add({ title: 'waited for lock' });
  assert.ok(Date.now() - started >= 250, 'did not wait for the held lock');
  assert.ok(store.list().some((t) => t.title === 'waited for lock'));
});
