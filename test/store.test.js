'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.SLATE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slate-store-'));
const store = require('../shared/store');

test('starts empty when no file exists', () => {
  assert.deepEqual(store.list(), []);
});

test('adds tasks with normalized fields', () => {
  const t = store.add({ title: '  Pay rent  ', priority: 'P1', remindAt: '2030-01-01T09:00' });
  assert.equal(t.title, 'Pay rent');
  assert.equal(t.priority, 'high');
  assert.equal(t.done, false);
  assert.match(t.id, /^[0-9a-f]{6}$/);
  assert.ok(!isNaN(new Date(t.remindAt)));
});

test('rejects empty titles and bad dates', () => {
  assert.throws(() => store.add({ title: '   ' }));
  assert.throws(() => store.add({ title: 'x', remindAt: 'not a date' }));
});

test('sorts open tasks by priority, then reminder, done last', () => {
  const low = store.add({ title: 'low', priority: 'low' });
  const none = store.add({ title: 'none' });
  const med = store.add({ title: 'medium', priority: 'medium' });
  store.update(low.id, { done: true });
  const titles = store.list().map((t) => t.title);
  assert.deepEqual(titles, ['Pay rent', 'medium', 'none', 'low']);
  assert.equal(store.list({ includeCompleted: false }).length, 3);
  void med; void none;
});

test('changing a reminder re-arms it', () => {
  const t = store.add({ title: 'remind', remindAt: '2030-01-01T10:00' });
  store.update(t.id, { reminded: true });
  const u = store.update(t.id, { remindAt: '2030-01-02T10:00' });
  assert.equal(u.reminded, false);
});

test('remove, revert and clear completed', () => {
  const t = store.add({ title: 'temp' });
  const removed = store.remove(t.id);
  assert.ok(!store.list().some((x) => x.id === t.id));
  store.revert({ put: [removed] });
  assert.ok(store.list().some((x) => x.id === t.id));
  store.update(t.id, { done: true });
  assert.ok(store.clearCompleted() >= 1);
  assert.ok(store.list().every((x) => !x.done));
});

test('unknown ids throw', () => {
  assert.throws(() => store.update('nope', { title: 'x' }), /No task/);
  assert.throws(() => store.remove('nope'), /No task/);
});
