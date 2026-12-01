// Reads a task typed in plain English: priority shortcuts and a reminder time.
// "call mom tomorrow 6pm !1"  ->  { title: "call mom", priority: "high", remindAt: <tomorrow 18:00>,
//                                 text: "call mom tomorrow 6pm" (for when the date is dismissed) }
'use strict';

const chrono = require('chrono-node');
const { matchList } = require('./match');

const MONTH_ONLY = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)$/i;
const DEFAULT_HOUR = 9;
const PRIORITY_TOKENS = { 1: 'high', h: 'high', high: 'high', 2: 'medium', m: 'medium', med: 'medium', medium: 'medium', 3: 'low', l: 'low', low: 'low' };

// "Arcane #watch": the last #word that names a list sends the text to that list.
function takeList(text, lists) {
  const tags = [...text.matchAll(/(^|\s)#([\p{L}\p{N}][\p{L}\p{N}-]*)(?=\s|$)/gu)];
  const last = tags[tags.length - 1];
  const list = last && matchList(last[2], lists);
  if (!list) return null;
  const start = last.index + last[1].length;
  const rest = (text.slice(0, start) + text.slice(start + last[2].length + 1)).replace(/\s+/g, ' ').trim();
  return { list: { id: list.id, name: list.name }, text: rest };
}

// "!1" / "!high" anywhere in the text sets the priority and is removed from the title.
function takePriority(text) {
  let priority = null;
  const rest = text.replace(/(^|\s)!(high|medium|med|low|1|2|3|h|m|l)(?=\s|$)/gi, (_, sp, k) => {
    priority = PRIORITY_TOKENS[k.toLowerCase()];
    return sp;
  });
  return { text: rest.replace(/\s+/g, ' ').trim(), priority };
}

// options.lists: [{ id, name }] for "#list" routing. Text sent to a list is kept as
// typed (no priority or date reading: "The Day After Tomorrow #watch" is a title).
function parseTask(text, now = new Date(), { lists = [] } = {}) {
  const routed = takeList(String(text || ''), lists);
  if (routed) return { title: routed.text, text: routed.text, priority: null, remindAt: null, phrase: null, list: routed.list };
  const { text: input, priority } = takePriority(String(text || ''));
  const results = chrono.parse(input, now, { forwardDate: true });
  // Prefer the last date mentioned ("email Sam about Friday's meeting tomorrow" -> tomorrow).
  for (let i = results.length - 1; i >= 0; i--) {
    const r = results[i];
    const phrase = r.text.trim();
    // Only dates at the start or end count: "watch Friday Night Lights" stays a title.
    const atStart = input.slice(0, r.index).trim() === '';
    const atEnd = /^[\s.!?,]*$/.test(input.slice(r.index + r.text.length));
    if (!atStart && !atEnd) continue;
    if (MONTH_ONLY.test(phrase)) continue;          // "email May" is a name, not a date
    if (/^\d+$/.test(phrase)) continue;             // "read chapter 4"
    const c = r.start;
    const hasDay = c.isCertain('day') || c.isCertain('weekday');
    const hasTime = c.isCertain('hour');
    if (!hasDay && !hasTime) continue;              // vague matches like "now"

    const date = c.date();
    if (!hasTime) date.setHours(DEFAULT_HOUR, 0, 0, 0);
    if (date.getTime() < now.getTime() - 60 * 1000) continue; // in the past: probably not a reminder

    // Remove the phrase plus a dangling "at/on/by/for/in" right before it.
    let before = input.slice(0, r.index).replace(/\s+(at|on|by|for|in|this)\s*$/i, ' ');
    const after = input.slice(r.index + r.text.length);
    const title = `${before} ${after}`.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
    if (!title) continue; // the whole thing was a date

    return { title, text: input, priority, remindAt: date.toISOString(), phrase, list: null };
  }
  return { title: input, text: input, priority, remindAt: null, phrase: null, list: null };
}

// A reminder time typed on its own (the reminder picker): "fri 3pm", "in 2 hours",
// "tomorrow". Returns { remindAt } or null if it isn't a clear time in the future.
function parseWhen(text, now = new Date()) {
  const input = String(text || '').trim();
  if (!input) return null;
  const r = chrono.parse(input, now, { forwardDate: true })[0];
  if (!r) return null;
  const leftover = (input.slice(0, r.index) + input.slice(r.index + r.text.length)).replace(/\b(at|on|in|by|for|this)\b|[\s.,!?]/gi, '');
  if (leftover) return null; // there's more here than a time
  const c = r.start;
  if (!(c.isCertain('day') || c.isCertain('weekday') || c.isCertain('hour'))) return null;
  const date = c.date();
  if (!c.isCertain('hour')) date.setHours(DEFAULT_HOUR, 0, 0, 0);
  if (date.getTime() < now.getTime() - 60 * 1000) return null;
  return { remindAt: date.toISOString() };
}

module.exports = { parseTask, parseWhen, matchList };
