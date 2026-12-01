'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.SLATE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slate-lists-'));
const store = require('../shared/store');
const L = require('../shared/lists');

test('starts with Watch, Play and Read, and old task files gain them too', () => {
  assert.deepEqual(L.lists().map((l) => l.name), ['Watch', 'Play', 'Read']);
  fs.writeFileSync(store.dataFile(), JSON.stringify({ version: 1, tasks: [{ id: 'aaaaaa', title: 'old task', priority: 'none', done: false }] }));
  assert.deepEqual(L.lists().map((l) => l.id), ['watch', 'play', 'read']);
  assert.equal(store.list().length, 1, 'tasks untouched');
});

test('items sort: in progress, then newest want, then finished/dropped', async () => {
  const a = L.addItem({ listId: 'watch', title: 'Older' });
  await new Promise((r) => setTimeout(r, 5));
  const b = L.addItem({ listId: 'watch', title: 'Newer' });
  const c = L.addItem({ listId: 'watch', title: 'Started', status: 'progress' });
  const d = L.addItem({ listId: 'watch', title: 'Done' });
  L.updateItem(d.id, { status: 'finished', rating: 'loved' });
  assert.deepEqual(L.items('watch').map((i) => i.title), ['Started', 'Newer', 'Older', 'Done']);
  const watch = L.lists().find((l) => l.id === 'watch');
  assert.equal(watch.open, 3);
  assert.equal(watch.total, 4);
  void a; void b; void c;
});

test('validates status and rating', () => {
  assert.throws(() => L.addItem({ listId: 'read', title: 'x', status: 'nope' }));
  const i = L.addItem({ listId: 'read', title: 'Validate me' });
  assert.throws(() => L.updateItem(i.id, { rating: 'amazing' }));
  assert.throws(() => L.addItem({ listId: 'gone', title: 'x' }), /no longer exists/);
  assert.throws(() => L.addItem({ listId: 'read', title: '   ' }));
});

test('finds lists by name or unique prefix', () => {
  const all = L.lists();
  assert.equal(L.findList('watch', all).id, 'watch');
  assert.equal(L.findList('W', all).id, 'watch');
  assert.equal(L.findList('pl', all).id, 'play');
  assert.equal(L.findList('zzz', all), null);
});

test('detects duplicates regardless of case, punctuation or a leading "The"', () => {
  L.addItem({ listId: 'watch', title: 'Dune: Part Two' });
  const dup = L.findDuplicate('the dune part two!');
  assert.equal(dup.item.title, 'Dune: Part Two');
  assert.equal(dup.listName, 'Watch');
  assert.equal(L.findDuplicate('Dune'), null);
});

test('create, rename, reorder, delete and restore lists', () => {
  const r = L.createList('Restaurants');
  assert.throws(() => L.createList('restaurants'), /already have/);
  L.renameList(r.id, 'Places to eat');
  L.moveList(r.id, -10);
  assert.equal(L.lists()[0].name, 'Places to eat');
  L.addItem({ listId: r.id, title: 'Pai' });
  const saved = L.deleteList(r.id);
  assert.ok(!L.lists().some((l) => l.id === r.id));
  assert.ok(!L.items().some((i) => i.listId === r.id), 'items go with the list');
  L.restoreList(saved);
  assert.equal(L.lists()[0].name, 'Places to eat');
  assert.equal(L.items(r.id)[0].title, 'Pai');
});

test('move an item to another list, remove it, undo via revert', () => {
  const i = L.addItem({ listId: 'watch', title: 'Actually a game' });
  L.updateItem(i.id, { listId: 'play' });
  assert.ok(L.items('play').some((x) => x.id === i.id));
  const gone = L.removeItem(i.id);
  store.revert({ put: [gone] }, 'items');
  assert.ok(L.items('play').some((x) => x.id === i.id));
});
