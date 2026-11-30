'use strict';
/* global slate */

const $ = (s) => document.querySelector(s);
const form = $('#qa');
const input = $('#title');
const PRI_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };
const PRI_MAP = { 1: 'high', h: 'high', high: 'high', 2: 'medium', m: 'medium', med: 'medium', medium: 'medium', 3: 'low', l: 'low', low: 'low' };

let parsed = null;
let dismissedPhrase = null;
let busy = false;

function quickPriority(text) {
  let priority = null;
  const title = text.replace(/(^|\s)!(high|medium|med|low|1|2|3|h|m|l)(?=\s|$)/gi, (_, sp, k) => { priority = PRI_MAP[k.toLowerCase()]; return sp; })
    .replace(/\s+/g, ' ').trim();
  return { title, priority };
}

function fmt(iso) {
  const d = new Date(iso);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow'
    : days < 7 ? d.toLocaleDateString('en-US', { weekday: 'short' })
    : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} ${time}`;
}

function render() {
  const { priority } = quickPriority(input.value);
  form.dataset.p = priority || 'none';
  $('#priChip').hidden = !priority;
  if (priority) { $('#priDot').className = `dot ${priority}`; $('#priText').textContent = PRI_LABEL[priority]; }
  const active = parsed && parsed.remindAt && parsed.phrase !== dismissedPhrase;
  $('#whenChip').hidden = !active;
  if (active) $('#whenText').textContent = fmt(parsed.remindAt);
  $('.qa-hint').hidden = !!(active || priority || input.value);
}

let timer = null;
input.addEventListener('input', () => {
  render();
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const { title } = quickPriority(input.value);
    parsed = title ? await slate.parse(title).catch(() => null) : null;
    render();
  }, 100);
});

$('#whenX').addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the input
$('#whenX').addEventListener('click', () => { dismissedPhrase = parsed && parsed.phrase; render(); input.focus(); });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  let { title, priority } = quickPriority(input.value);
  if (!title) return;
  busy = true;
  let remindAt = null;
  const p = await slate.parse(title).catch(() => null);
  if (p && p.remindAt && p.phrase !== dismissedPhrase) { title = p.title; remindAt = p.remindAt; }
  try {
    await slate.add({ title, priority: priority || 'none', remindAt });
    form.classList.add('added');
    $('#doneMark').hidden = false;
    setTimeout(() => slate.closeQuickAdd(), 380);
  } catch (err) {
    busy = false;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') slate.closeQuickAdd();
});

slate.onQuickAddOpen(() => {
  input.value = '';
  parsed = null;
  dismissedPhrase = null;
  busy = false;
  form.classList.remove('added');
  $('#doneMark').hidden = true;
  form.style.animation = 'none'; void form.offsetWidth; form.style.animation = '';
  render();
  setTimeout(() => input.focus(), 30);
});

render();
