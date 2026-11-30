'use strict';
/* global slate, shortWhen */

const $ = (s) => document.querySelector(s);
const form = $('#qa');
const input = $('#title');
const PRI_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };

let parsed = null;          // what shared/parse.js read from the text
let dismissedPhrase = null; // a date the user chose to keep as text
let busy = false;

const useDate = (p) => !!(p && p.remindAt && p.phrase !== dismissedPhrase);

function render() {
  const priority = parsed && parsed.priority;
  form.dataset.p = priority || 'none';
  $('#priChip').hidden = !priority;
  if (priority) { $('#priDot').className = `dot ${priority}`; $('#priText').textContent = PRI_LABEL[priority]; }
  $('#whenChip').hidden = !useDate(parsed);
  if (useDate(parsed)) $('#whenText').textContent = shortWhen(parsed.remindAt);
  $('.qa-hint').hidden = !!input.value;
}

let timer = null;
input.addEventListener('input', () => {
  render();
  clearTimeout(timer);
  timer = setTimeout(async () => {
    parsed = input.value.trim() ? await slate.parse(input.value).catch(() => null) : null;
    render();
  }, 100);
});

$('#whenX').addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the input
$('#whenX').addEventListener('click', () => { dismissedPhrase = parsed && parsed.phrase; render(); input.focus(); });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  const p = await slate.parse(input.value).catch(() => null);
  if (!p || !p.title) return;
  busy = true;
  try {
    await slate.add({
      title: useDate(p) ? p.title : p.text,
      priority: p.priority || 'none',
      remindAt: useDate(p) ? p.remindAt : null,
    });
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
