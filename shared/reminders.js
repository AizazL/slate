// Decides which reminders to show and how. Pure functions, so they're testable.
'use strict';

// Reminders that came due within this window are shown one by one, as if on time.
// Older ones were missed (PC asleep, Slate closed) and are grouped instead.
const RECENT_MS = 3 * 60 * 60 * 1000;
// More than this many due at once are grouped too, to avoid a stack of pop-ups.
const MAX_SEPARATE = 2;

// -> { each: tasks to notify individually, group: { tasks, missed } | null, ids: all to mark reminded }
function plan(tasks, now = Date.now()) {
  const due = tasks
    .filter((t) => !t.done && t.remindAt && !t.reminded && new Date(t.remindAt).getTime() <= now)
    .sort((a, b) => a.remindAt.localeCompare(b.remindAt));
  const ids = due.map((t) => t.id);
  if (!due.length) return { each: [], group: null, ids };
  const recent = due.filter((t) => now - new Date(t.remindAt).getTime() <= RECENT_MS);
  if (recent.length === due.length && due.length <= MAX_SEPARATE) return { each: due, group: null, ids };
  return { each: [], group: { tasks: due, missed: recent.length < due.length }, ids };
}

// Milliseconds until the next reminder is due (null if none), so it can fire on time.
function nextDelay(tasks, now = Date.now()) {
  let next = Infinity;
  for (const t of tasks) {
    if (t.done || !t.remindAt || t.reminded) continue;
    next = Math.min(next, new Date(t.remindAt).getTime());
  }
  return next === Infinity ? null : Math.max(0, next - now);
}

// Snooze targets offered on a reminder.
function snoozeUntil(choice, now = new Date()) {
  if (choice === 'tomorrow') {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d;
  }
  const minutes = Number(choice) > 0 ? Number(choice) : 10;
  return new Date(now.getTime() + minutes * 60000);
}

module.exports = { plan, nextDelay, snoozeUntil, RECENT_MS, MAX_SEPARATE };
