'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTask, parseWhen } = require('../shared/parse');

// Monday 30 Nov 2026, 10:00 local
const NOW = new Date(2026, 10, 30, 10, 0, 0);
const at = (y, m, d, h, min = 0) => new Date(y, m, d, h, min).toISOString();

test('pulls a day and time off the end', () => {
  const r = parseTask('call mom tomorrow 6pm', NOW);
  assert.equal(r.title, 'call mom');
  assert.equal(r.remindAt, at(2026, 11, 1, 18));
});

test('drops a dangling preposition', () => {
  const r = parseTask('dentist on Friday at 3:30pm', NOW);
  assert.equal(r.title, 'dentist');
  assert.equal(r.remindAt, at(2026, 11, 4, 15, 30));
});

test('day without a time defaults to 9am', () => {
  const r = parseTask('renew passport next tuesday', NOW);
  assert.equal(r.title, 'renew passport');
  assert.equal(r.remindAt, at(2026, 11, 8, 9));
});

test('time only means today, or tomorrow if already past', () => {
  assert.equal(parseTask('stretch at 4pm', NOW).remindAt, at(2026, 10, 30, 16));
  assert.equal(parseTask('stretch at 8am', NOW).remindAt, at(2026, 11, 1, 8));
});

test('relative times work', () => {
  const r = parseTask('check the oven in 20 minutes', NOW);
  assert.equal(r.title, 'check the oven');
  assert.equal(r.remindAt, at(2026, 10, 30, 10, 20));
});

test('leaves ordinary text alone', () => {
  for (const s of ['Read chapter 4', 'Email May about the lease', 'Buy 2 cartons of milk', 'Watch Friday Night Lights']) {
    const r = parseTask(s, NOW);
    assert.equal(r.remindAt, null, s);
    assert.equal(r.title, s);
  }
});

test('a date at the start works too', () => {
  const r = parseTask('Tomorrow 6pm call mom', NOW);
  assert.equal(r.title, 'call mom');
  assert.equal(r.remindAt, at(2026, 11, 1, 18));
});

test('a date with nothing else is not a task', () => {
  assert.equal(parseTask('tomorrow', NOW).remindAt, null);
});

test('priority shortcuts are read and removed from the title', () => {
  assert.deepEqual(parseTask('pay rent !1', NOW), { title: 'pay rent', text: 'pay rent', priority: 'high', remindAt: null, phrase: null });
  assert.equal(parseTask('!med water plants', NOW).priority, 'medium');
  const r = parseTask('call mom tomorrow 6pm !3', NOW);
  assert.equal(r.title, 'call mom');
  assert.equal(r.priority, 'low');
  assert.equal(r.remindAt, at(2026, 11, 1, 18));
  assert.equal(r.text, 'call mom tomorrow 6pm', 'full text kept for when the date is dismissed');
  assert.equal(parseTask('wow!1 is not a token', NOW).priority, null);
});

test('reminder picker: a time typed on its own', () => {
  assert.equal(parseWhen('fri 3pm', NOW).remindAt, at(2026, 11, 4, 15));
  assert.equal(parseWhen('tomorrow', NOW).remindAt, at(2026, 11, 1, 9));
  assert.equal(parseWhen('in 2 hours', NOW).remindAt, at(2026, 10, 30, 12));
  assert.equal(parseWhen('at 5pm', NOW).remindAt, at(2026, 10, 30, 17));
  assert.equal(parseWhen('Dec 24 at 10am', NOW).remindAt, at(2026, 11, 24, 10));
  for (const bad of ['', 'banana', 'yesterday', 'call mom tomorrow', 'soon']) assert.equal(parseWhen(bad, NOW), null, bad);
});
