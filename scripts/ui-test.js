// Clicks through the real app window the way a person does and checks what's on
// screen. Buttons get focus before they're clicked, like a real mouse click on
// Windows; skipping that once hid a bug where Delete and priority clicks seemed
// to do nothing. Usage: node scripts/ui-test.js   (needs a display; xvfb-run on Linux)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slate-ui-'));
const resultFile = path.join(dataDir, 'result.json');

process.env.SLATE_DATA_DIR = dataDir;
const store = require('../shared/store');
store.add({ title: 'Delete me', priority: 'high' });
store.add({ title: 'Change my priority', priority: 'high' });
store.add({ title: 'Rename me', priority: 'low' });
store.add({ title: 'Keep my typing' });

// Runs inside the window. Returns a list of failures.
const scenario = async () => {
  const fails = [];
  const check = (ok, msg) => { if (!ok) fails.push(msg); };
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  const press = (el) => { el.focus(); el.click(); };
  const row = (t) => [...document.querySelectorAll('#list .item')].find((li) => li.querySelector('.title').textContent === t);
  const open = async (t) => { row(t).querySelector('.body').click(); await w(150); return row(t); };

  // Delete takes effect right away
  press((await open('Delete me')).querySelector('[data-action=delete]'));
  await w(500);
  check(!row('Delete me'), 'deleted task is still on screen');
  check(!document.querySelector('#toast').hidden, 'no Undo toast after delete');

  // Priority changes right away
  press((await open('Change my priority')).querySelector('[data-value=medium]'));
  await w(500);
  check(row('Change my priority').dataset.p === 'medium', 'priority did not change to medium');
  check(row('Change my priority').querySelector('[data-value=medium].on'), 'medium is not highlighted');

  // Editing a title, then clicking a priority without pressing Enter keeps both
  const li = await open('Rename me');
  const input = li.querySelector('.ed-title');
  input.focus(); input.value = 'Renamed';
  press(li.querySelector('[data-value=high]'));
  await w(600);
  check(row('Renamed') && row('Renamed').dataset.p === 'high', 'title edit + priority click did not both save');

  // A redraw (e.g. Claude changing the list) never wipes text being typed
  const li2 = await open('Keep my typing');
  const t2 = li2.querySelector('.ed-title');
  t2.focus(); t2.value = 'Half-typed';
  await window.slate.add({ title: 'Added meanwhile' }); // a change the window must redraw for
  await refresh(); // what the window does on any change; must wait while typing
  await w(400);
  check(document.activeElement === t2 && t2.value === 'Half-typed', 'redraw wiped text being typed');
  t2.blur();
  await w(600);
  check(row('Half-typed'), 'typed title was not saved on blur');
  check(row('Added meanwhile'), 'list did not catch up after typing finished');

  // Adding from the box, with a date and a priority
  const box = document.querySelector('#newTitle');
  box.focus(); box.value = 'Call mom tomorrow 6pm !1';
  document.querySelector('#composer').requestSubmit();
  await w(600);
  const mom = row('Call mom');
  check(mom && mom.dataset.p === 'high' && mom.querySelector('.when'), 'composer did not add "Call mom" with priority and reminder');

  return { fails };
};

const electron = require('electron'); // path to the Electron binary
const res = spawnSync(electron, [root, '--no-sandbox', '--disable-gpu'], {
  env: {
    ...process.env,
    SLATE_DATA_DIR: dataDir,
    SLATE_CAPTURE: path.join(dataDir, 'ui.png'),
    SLATE_CAPTURE_JS: `(${scenario})()`,
    SLATE_CAPTURE_RESULT: resultFile,
    SLATE_CAPTURE_WAIT: '100',
  },
  timeout: 60000,
  stdio: ['ignore', 'ignore', 'inherit'],
});
if (!fs.existsSync(resultFile)) {
  console.error(`✗ UI test did not finish (exit ${res.status}${res.error ? `, ${res.error.message}` : ''})`);
  process.exit(1);
}
const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
const fails = result && result.fails ? result.fails : [`scenario error: ${result && result.error}`];
if (fails.length) {
  fails.forEach((f) => console.error(`✗ ${f}`));
  process.exit(1);
}
console.log('✓ UI: delete, priority, title edit + priority, typing protection, add with date/priority');
