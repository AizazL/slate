'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, nextDelay, snoozeUntil } = require('../shared/reminders');

const NOW = new Date(2026, 11, 1, 12, 0).getTime();
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const task = (id, remindAt, extra = {}) => ({ id, title: id, remindAt, reminded: false, done: false, ...extra });

test('nothing due, nothing shown', () => {
  assert.deepEqual(plan([task('a', ago(-30))], NOW), { each: [], group: null, ids: [] });
});

test('one or two on-time reminders are shown separately', () => {
  const p = plan([task('a', ago(0)), task('b', ago(1))], NOW);
  assert.deepEqual(p.each.map((t) => t.id), ['b', 'a']);
  assert.equal(p.group, null);
});

test('more than two at once are grouped', () => {
  const p = plan([task('a', ago(0)), task('b', ago(0)), task('c', ago(0))], NOW);
  assert.equal(p.each.length, 0);
  assert.equal(p.group.tasks.length, 3);
  assert.equal(p.group.missed, false);
});

test('anything missed by over 3 hours is grouped, and marked as missed', () => {
  const p = plan([task('old', ago(60 * 24))], NOW);
  assert.equal(p.each.length, 0);
  assert.deepEqual(p.group.tasks.map((t) => t.id), ['old']);
  assert.equal(p.group.missed, true);
  assert.deepEqual(p.ids, ['old']);
});

test('done, already reminded, and reminder-less tasks are ignored', () => {
  const p = plan([task('d', ago(5), { done: true }), task('r', ago(5), { reminded: true }), task('n', null)], NOW);
  assert.deepEqual(p.ids, []);
});

test('next delay is the soonest pending reminder', () => {
  assert.equal(nextDelay([task('a', ago(-30)), task('b', ago(-5)), task('c', ago(-1), { done: true })], NOW), 5 * 60000);
  assert.equal(nextDelay([task('late', ago(10))], NOW), 0);
  assert.equal(nextDelay([], NOW), null);
});

test('snooze choices', () => {
  const now = new Date(NOW);
  assert.equal(snoozeUntil('10', now).getTime(), NOW + 10 * 60000);
  assert.equal(snoozeUntil('60', now).getTime(), NOW + 60 * 60000);
  assert.equal(snoozeUntil('tomorrow', now).getTime(), new Date(2026, 11, 2, 9, 0).getTime());
  assert.equal(snoozeUntil(undefined, now).getTime(), NOW + 10 * 60000);
});
