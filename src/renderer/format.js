'use strict';
// Date labels shared by the main window and the quick-add box.
/* exported fmtWhen, fmtDay, shortWhen */

function dayDiff(a, b) {
  const day = (d) => new Date(d).setHours(0, 0, 0, 0);
  return Math.round((day(a) - day(b)) / 864e5);
}
function clock(d) { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }

// "Today, 6:00 PM" · "Yesterday, 9:00 AM" · "Wed, 3:00 PM" · "Dec 4, 9:00 AM"
function fmtWhen(iso) {
  const d = new Date(iso);
  const now = new Date();
  const diff = dayDiff(d, now);
  if (diff === 0) return `Today, ${clock(d)}`;
  if (diff === 1) return `Tomorrow, ${clock(d)}`;
  if (diff === -1) return `Yesterday, ${clock(d)}`;
  if (diff > 1 && diff < 7) return `${d.toLocaleDateString('en-US', { weekday: 'short' })}, ${clock(d)}`;
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('en-US', opts)}, ${clock(d)}`;
}

// A day, no time: "Today" · "Yesterday" · "Nov 12" · "Nov 12, 2025"
function fmtDay(iso) {
  const d = new Date(iso);
  const diff = dayDiff(d, new Date());
  if (diff === 0) return 'today';
  if (diff === -1) return 'yesterday';
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString('en-US', opts);
}

// Compact form for pills: "Today 6:00 PM" · "Wed 3:00 PM" · "Mon, Dec 7 9:00 AM"
function shortWhen(value) {
  const d = new Date(value);
  const diff = dayDiff(d, new Date());
  const day = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow'
    : diff < 7 ? d.toLocaleDateString('en-US', { weekday: 'short' })
    : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} ${clock(d)}`;
}
