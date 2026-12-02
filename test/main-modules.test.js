'use strict';
// The pure parts of the main process: diffing outside changes, the messages for
// them, and reminder notification XML.
const test = require('node:test');
const assert = require('node:assert');
const { diffById, describeTasks, describeItems, TASK_FIELDS } = require('../src/sync');
const { toastXml, groupToastXml } = require('../src/notifications');

const byId = (list) => new Map(list.map((t) => [t.id, t]));
const task = (id, extra = {}) => ({ id, title: `Task ${id}`, notes: '', priority: 'none', remindAt: null, done: false, ...extra });

test('diffById sorts changes into added, completed, reopened, edited, deleted', () => {
  const before = byId([task('a'), task('b'), task('c', { done: true }), task('d'), task('e')]);
  const after = [task('a'), task('b', { done: true }), task('c'), task('d', { title: 'Renamed' }), task('f')];
  const c = diffById(before, after, TASK_FIELDS, (t) => t.done);
  assert.deepStrictEqual(
    Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.map((t) => t.id)])),
    { added: ['f'], deleted: ['e'], completed: ['b'], reopened: ['c'], edited: ['d'] },
  );
});

test('fields outside the list (like reminded) are not changes', () => {
  const c = diffById(byId([task('a')]), [task('a', { reminded: true })], TASK_FIELDS, (t) => t.done);
  assert.strictEqual(Object.values(c).flat().length, 0);
});

test('describeTasks names one task, counts several, and gives up on a mix', () => {
  const none = { added: [], deleted: [], completed: [], reopened: [], edited: [] };
  assert.strictEqual(describeTasks({ ...none, added: [task('a', { title: 'Renew passport' })] }), 'Claude added “Renew passport”');
  assert.strictEqual(describeTasks({ ...none, completed: [task('a'), task('b')] }), 'Claude crossed off 2 tasks');
  assert.strictEqual(describeTasks({ ...none, added: [task('a')], deleted: [task('b')] }), null);
});

test('describeItems names the list when all items are on one', () => {
  const none = { added: [], deleted: [], completed: [], reopened: [], edited: [] };
  const names = new Map([['watch', 'Watch'], ['read', 'Read']]);
  const item = (id, listId) => ({ id, title: id, listId });
  assert.strictEqual(describeItems({ ...none, added: [item('Arcane', 'watch')] }, names), 'Claude added “Arcane” to Watch');
  assert.strictEqual(describeItems({ ...none, added: [item('A', 'watch'), item('B', 'watch')] }, names), 'Claude added 2 items to Watch');
  assert.strictEqual(describeItems({ ...none, deleted: [item('A', 'watch'), item('B', 'read')] }, names), 'Claude removed 2 items');
});

test('notification XML escapes titles and notes', () => {
  const x = toastXml(task('a&b', { title: 'Fish & <chips>', notes: 'say "hi"' }));
  assert.match(x, /Fish &amp; &lt;chips&gt;/);
  assert.match(x, /say &quot;hi&quot;/);
  assert.match(x, /slate:\/\/snooze\?id=a%26b&amp;for=10/);
  assert.doesNotMatch(x, /<chips>/);
});

test('grouped notification says how many were missed', () => {
  const tasks = ['A', 'B', 'C', 'D'].map((t) => task(t, { title: t }));
  const x = groupToastXml({ tasks, missed: true });
  assert.match(x, /4 reminders while you were away/);
  assert.match(x, /A · B · C · \+1 more/);
});
