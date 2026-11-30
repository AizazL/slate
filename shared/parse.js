// Pulls a reminder time out of a task typed in plain English.
// "call mom tomorrow 6pm"  ->  { title: "call mom", remindAt: <tomorrow 18:00> }
'use strict';

const chrono = require('chrono-node');

const MONTH_ONLY = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)$/i;
const DEFAULT_HOUR = 9;

function parseTask(text, now = new Date()) {
  const input = String(text || '');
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

    return { title, remindAt: date.toISOString(), phrase };
  }
  return { title: input.trim(), remindAt: null, phrase: null };
}

module.exports = { parseTask };
