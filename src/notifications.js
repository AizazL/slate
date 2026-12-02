'use strict';
// Reminder notifications. shared/reminders.js decides what is due; this shows it.
// On Windows the buttons open slate:// links, which main.js handles.

const { Notification } = require('electron');
const reminders = require('../shared/reminders');
const store = require('../shared/store');

const PROTOCOL = 'slate';

function xml(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

function toastXml(t) {
  const url = (action, extra = '') => xml(`${PROTOCOL}://${action}?id=${encodeURIComponent(t.id)}${extra}`);
  const notes = t.notes ? `<text>${xml(t.notes)}</text>` : '';
  return `<toast launch="${url('open')}" activationType="protocol" scenario="reminder">
  <visual><binding template="ToastGeneric"><text>${xml(t.title)}</text>${notes}</binding></visual>
  <actions>
    <action content="10 min" arguments="${url('snooze', '&for=10')}" activationType="protocol"/>
    <action content="1 hour" arguments="${url('snooze', '&for=60')}" activationType="protocol"/>
    <action content="Tomorrow" arguments="${url('snooze', '&for=tomorrow')}" activationType="protocol"/>
    <action content="Done" arguments="${url('done')}" activationType="protocol"/>
  </actions>
</toast>`;
}

// Several at once, or ones missed while the PC was asleep or Slate was closed:
// one quiet notification instead of a stack of pop-ups that each need dismissing.
function groupToastXml({ tasks, missed }) {
  const head = missed
    ? `${tasks.length} reminder${tasks.length === 1 ? '' : 's'} while you were away`
    : `${tasks.length} reminders`;
  const names = tasks.slice(0, 3).map((t) => t.title).join(' · ') + (tasks.length > 3 ? ` · +${tasks.length - 3} more` : '');
  return `<toast launch="${xml(`${PROTOCOL}://open`)}" activationType="protocol">
  <visual><binding template="ToastGeneric"><text>${xml(head)}</text><text>${xml(names)}</text></binding></visual>
</toast>`;
}

// own(fn) wraps the app's writes; tasks() is the latest snapshot.
function createReminders({ own, tasks, focusTask, showWindow, icon }) {
  const shown = new Set(); // keep references so click handlers survive GC
  let timer = null;

  function show(options, onClick) {
    if (!Notification.isSupported()) return;
    const n = new Notification(options);
    n.on('click', () => { onClick(); shown.delete(n); });
    n.on('close', () => shown.delete(n));
    shown.add(n);
    n.show();
  }

  function notify(t) {
    show(process.platform === 'win32'
      ? { toastXml: toastXml(t) }
      : { title: t.title, body: t.notes || '', icon }, () => focusTask(t.id));
  }

  function notifyGroup(group) {
    show(process.platform === 'win32'
      ? { toastXml: groupToastXml(group) }
      : { title: `${group.tasks.length} reminders`, body: group.tasks.map((t) => t.title).join(', '), icon }, showWindow);
  }

  function check() {
    const { each, group, ids } = reminders.plan(store.list({ includeCompleted: false }));
    if (!ids.length) return scheduleNext();
    try {
      own(() => ids.forEach((id) => store.update(id, { reminded: true })));
    } catch (_) {
      return scheduleNext();
    }
    each.forEach(notify);
    if (group) notifyGroup(group);
    scheduleNext();
  }

  // Fire exactly when the next reminder is due; the 15s check is a safety net
  // (e.g. after the PC wakes from sleep).
  function scheduleNext(list = tasks()) {
    clearTimeout(timer);
    const delay = reminders.nextDelay(list);
    if (delay !== null) timer = setTimeout(check, Math.min(delay + 50, 2 ** 31 - 1));
  }

  function start() {
    check();
    setInterval(check, 15000);
  }

  return { start, scheduleNext };
}

module.exports = { PROTOCOL, createReminders, toastXml, groupToastXml };
