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
store.add({ title: 'Move me later' });
store.add({ title: 'Edit in place' });
store.add({ title: 'Remind me by typing' });

// Runs inside the window. Returns a list of failures.
const scenario = async () => {
  const fails = [];
  const check = (ok, msg) => { if (!ok) fails.push(msg); };
  const w = (ms) => new Promise((r) => setTimeout(r, ms));
  const press = (el) => { el.focus(); el.click(); };
  const row = (t) => [...document.querySelectorAll('#list .item')].find((li) => li.querySelector('.title').textContent === t);
  const open = async (t) => { row(t).querySelector('.body').click(); await w(150); return row(t); };
  try {
    try { localStorage.clear(); } catch (_) {} // remembered list from other runs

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

    // A priority change keeps the task in place until the editor closes, then re-sorts
    const index = (t) => [...document.querySelectorAll('#list .item')].findIndex((li) => li.querySelector('.title').textContent === t);
    const startAt = index('Move me later');
    press((await open('Move me later')).querySelector('[data-value=high]'));
    await w(500);
    check(index('Move me later') === startAt, 'task moved while its editor was still open');
    check(row('Move me later').dataset.p === 'high' && row('Move me later').querySelector('.editor'), 'priority not shown, or editor closed, after the change');
    row('Move me later').querySelector('.body').click(); // close the editor
    await w(500);
    const above = [...document.querySelectorAll('#list .item')].slice(0, index('Move me later')).map((li) => li.dataset.p);
    check(index('Move me later') < startAt && above.every((p) => p === 'high'), `task did not re-sort among the high-priority tasks after closing (at ${index('Move me later')})`);

    // Esc closes the editor and re-sorts too
    const low = await open('Half-typed');
    press(low.querySelector('[data-value=high]'));
    await w(400);
    const held = index('Half-typed');
    document.activeElement.blur();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await w(500);
    check(index('Half-typed') < held, 'Esc did not re-sort the edited task');

    // The open task's title is edited in place (shown once), Enter saves, and
    // clicking outside the task closes it
    const ip = await open('Edit in place');
    check(ip.querySelectorAll('.ed-title').length === 1 && !ip.querySelector('.editor .ed-title'), 'open task shows its title more than once');
    const field = ip.querySelector('.ed-title');
    field.focus(); field.value = 'Edited in place';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await w(600);
    check(document.querySelector('.item.expanded .ed-title') && document.querySelector('.item.expanded .ed-title').value === 'Edited in place', 'Enter did not save the title, or closed the task');
    document.querySelector('.head').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await w(500);
    check(!document.querySelector('.item.expanded'), 'clicking outside did not close the task');
    check(row('Edited in place'), 'edited title not shown after closing');
    const again = await open('Edited in place');
    const f2 = again.querySelector('.ed-title');
    f2.focus(); f2.value = 'Saved by clicking away';
    document.querySelector('.head').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    f2.blur(); // a real click moves focus right after mousedown
    await w(600);
    check(!document.querySelector('.item.expanded') && row('Saved by clicking away'), 'clicking away mid-edit did not save and close');

    // Typing a time in the reminder picker sets the reminder
    press((await open('Remind me by typing')).querySelector('[data-action=remind]'));
    await w(150);
    const when = document.querySelector('#remindCustom');
    when.focus(); when.value = 'tomorrow 10am';
    when.dispatchEvent(new Event('input'));
    await w(300);
    check(document.querySelector('#remindPreview').textContent === 'Tomorrow, 10:00 AM', `picker preview wrong: "${document.querySelector('#remindPreview').textContent}"`);
    document.querySelector('#remindForm').requestSubmit();
    await w(500);
    document.querySelector('.head').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await w(400);
    const reminded = row('Remind me by typing');
    check(reminded && reminded.querySelector('.when') && reminded.querySelector('.when').textContent.includes('Tomorrow, 10:00 AM'), 'typed reminder not set on the task');

    // Adding from the box, with a date and a priority
    const box = document.querySelector('#newTitle');
    box.focus(); box.value = 'Call mom tomorrow 6pm !1';
    document.querySelector('#composer').requestSubmit();
    await w(600);
    const mom = row('Call mom');
    check(mom && mom.dataset.p === 'high' && mom.querySelector('.when'), 'composer did not add "Call mom" with priority and reminder');

    // Lists: "#watch" in the To do box goes to Watch, not the to-do list
    box.focus(); box.value = 'Arrival #watch';
    box.dispatchEvent(new Event('input'));
    await w(300);
    document.querySelector('#composer').requestSubmit();
    await w(600);
    check(!row('Arrival') && !row('Arrival #watch'), '#watch item was added as a task');
    // Typing it again warns first; a second Enter adds anyway
    box.focus(); box.value = 'arrival #watch';
    box.dispatchEvent(new Event('input'));
    await w(300);
    document.querySelector('#composer').requestSubmit();
    await w(400);
    check(document.querySelector('#listChip').classList.contains('dup'), 'no duplicate warning for an item already on Watch');
    box.value = ''; box.dispatchEvent(new Event('input')); box.blur();

    // Open Watch: the item is there, newest first
    press(document.querySelector('.tabs [data-view=lists]'));
    await w(300);
    const lrow = (n) => [...document.querySelectorAll('#listIndex .lrow')].find((r) => r.textContent.includes(n));
    lrow('Watch').querySelector('[data-action=open]').click();
    await w(300);
    const irow = (t) => [...document.querySelectorAll('#viewList .item')].find((li) => li.querySelector('.title').textContent === t);
    check(irow('Arrival'), 'item added via #watch is not on Watch');
    const ib = document.querySelector('#itemTitle');
    ib.focus(); ib.value = 'Heat';
    ib.dispatchEvent(new Event('input'));
    document.querySelector('#itemForm').requestSubmit();
    await w(500);
    check(document.querySelector('#itemList .item .title').textContent === 'Heat', 'newest item is not first');

    // Finish it from the circle, then rate it from the prompt
    press(irow('Heat').querySelector('[data-action=item-toggle]'));
    await w(900);
    const loved = [...document.querySelectorAll('#toastActions button')].find((b) => b.textContent === 'Loved');
    check(loved, 'no rating prompt after finishing');
    if (loved) press(loved);
    await w(500);
    const done = (await window.slate.getData()).items.find((i) => i.title === 'Heat');
    check(done && done.status === 'finished' && done.rating === 'loved', `finish + rating not saved (${done && done.status}/${done && done.rating})`);

    // New list, then delete it with Undo
    press(document.querySelector('#backToLists'));
    await w(300);
    const nl = document.querySelector('#newListInput');
    nl.focus(); nl.value = 'Podcasts';
    document.querySelector('#newListForm').requestSubmit();
    await w(500);
    if (document.querySelector('#viewList') && !document.querySelector('#viewList').hidden) { press(document.querySelector('#backToLists')); await w(300); }
    check(lrow('Podcasts'), 'new list not shown');
    press(lrow('Podcasts').querySelector('[data-action=list-menu]'));
    await w(200);
    press(document.querySelector('#listMenu [data-menu=delete]'));
    await w(500);
    check(!lrow('Podcasts'), 'deleted list still shown');
    const undo = [...document.querySelectorAll('#toastActions button')].find((b) => b.textContent === 'Undo');
    if (undo) press(undo);
    await w(500);
    check(lrow('Podcasts'), `Undo did not bring the list back (undo button ${!!undo}, toast "${document.querySelector('#toastText').textContent}", lists ${state.lists.map((l) => l.name)})`);

  } catch (err) {
    fails.push(`stopped: ${err.stack.split('\n').slice(0, 2).join(' ')}`);
  }
  return { fails };
};

// Since Electron 42 the binary downloads on first run rather than at npm install.
const electron = require('electron'); // path to the Electron binary
if (!fs.existsSync(electron)) {
  require('child_process').execFileSync(process.execPath, [require.resolve('electron/install.js')], { stdio: 'inherit' });
}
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
console.log('✓ UI: delete, priority, title edit + priority, typing protection, order held while editing, edit in place, typed reminder, add with date/priority, lists (routing, duplicates, finish + rate, new/delete/undo)');
