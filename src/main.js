'use strict';

const {
  app, BrowserWindow, ipcMain, Tray, Menu, Notification, nativeImage, shell, globalShortcut, screen,
} = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('Slate');
const store = require('../shared/store');
const { parseTask, parseWhen } = require('../shared/parse');
const reminders = require('../shared/reminders');
const lists = require('../shared/lists');

const PROTOCOL = 'slate';
const QUICK_ADD_SHORTCUT = 'Control+Shift+Space';

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

if (process.platform === 'win32') app.setAppUserModelId('com.slate.todo');

let win = null;
let quickWin = null;
let tray = null;
let quitting = false;

const asset = (...p) => path.join(__dirname, '..', 'assets', ...p);
const BG = '#0B0B0C';

const send = (channel, payload) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
};

// ---- Settings -------------------------------------------------------------
const settingsFile = () => path.join(store.dataDir(), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (_) { return null; }
}
function patchSettings(patch) {
  fs.mkdirSync(store.dataDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...(readSettings() || {}), ...patch }, null, 2));
}

// ---- Main window ----------------------------------------------------------
function savedBounds() {
  const b = (readSettings() || {}).windowBounds;
  if (!b || !b.width || !b.height) return null;
  // Only reuse it if it's still on a connected screen.
  const onScreen = screen.getAllDisplays().some(({ workArea: w }) =>
    b.x < w.x + w.width - 60 && b.x + b.width > w.x + 60 && b.y >= w.y - 10 && b.y < w.y + w.height - 60);
  return onScreen ? b : { width: b.width, height: b.height };
}

function createWindow(showOnReady) {
  const bounds = savedBounds() || { width: 460, height: 760 };
  win = new BrowserWindow({
    ...bounds,
    minWidth: 380,
    minHeight: 520,
    show: false,
    backgroundColor: BG,
    title: 'Slate',
    icon: asset('icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? undefined : { color: BG, symbolColor: '#8A8A8F', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (showOnReady) win.show(); });

  let saveTimer = null;
  const saveBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!win.isDestroyed() && !win.isMinimized() && !win.isMaximized()) patchSettings({ windowBounds: win.getBounds() });
    }, 500);
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);

  if (process.env.SLATE_CAPTURE) {
    require('./dev-capture')({ win, showQuickAdd, quickWin: () => quickWin, quit: () => { quitting = true; app.quit(); } });
  }
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function focusTask(id) {
  showWindow();
  const go = () => send('task:focus', id);
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(go, 300)); else go();
}

// ---- Quick add (global shortcut) -----------------------------------------
let shortcutRegistered = false;

function createQuickWindow() {
  quickWin = new BrowserWindow({
    width: 560,
    height: 132,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  quickWin.setAlwaysOnTop(true, 'pop-up-menu');
  quickWin.loadFile(path.join(__dirname, 'renderer', 'quickadd.html'));
  quickWin.on('blur', hideQuickAdd);
  quickWin.on('close', (e) => { if (!quitting) { e.preventDefault(); hideQuickAdd(); } });
}

function showQuickAdd() {
  if (!quickWin || quickWin.isDestroyed()) createQuickWindow();
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = display.workArea;
  const [w] = quickWin.getSize();
  quickWin.setPosition(Math.round(x + (width - w) / 2), Math.round(y + height * 0.22));
  quickWin.webContents.send('quickadd:open');
  quickWin.show();
  quickWin.focus();
}

function hideQuickAdd() {
  if (quickWin && !quickWin.isDestroyed() && quickWin.isVisible()) quickWin.hide();
}

function registerShortcut() {
  try {
    shortcutRegistered = globalShortcut.register(QUICK_ADD_SHORTCUT, () => {
      if (quickWin && quickWin.isVisible()) hideQuickAdd(); else showQuickAdd();
    });
  } catch (_) {
    shortcutRegistered = false;
  }
}

// ---- Claude connection ---------------------------------------------------
// Claude Desktop runs Slate's tools through a small desktop extension (Slate.mcpb)
// that the user drags into Claude once. The extension finds this app through
// install.json and runs the tool server shipped in resources/mcp, so it picks up
// every Slate update without being reinstalled.
function extensionFile() {
  const packed = path.join(process.resourcesPath || '', 'Slate.mcpb');
  return fs.existsSync(packed) ? packed : path.join(__dirname, '..', 'dist-extension', 'Slate.mcpb');
}

function serverFile() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'mcp', 'index.js')
    : path.join(__dirname, '..', 'mcp', 'server.js');
}

function writeInstallPointer() {
  fs.mkdirSync(store.dataDir(), { recursive: true });
  fs.writeFileSync(path.join(store.dataDir(), 'install.json'), JSON.stringify({
    server: serverFile(),
    app: process.execPath,
    version: app.getVersion(),
  }, null, 2));
}

// "connected" once Claude has started the extension at least once.
function claudeStatus() {
  let seen = null;
  try { seen = JSON.parse(fs.readFileSync(path.join(store.dataDir(), 'extension.json'), 'utf8')); } catch (_) {}
  return { status: seen ? 'connected' : 'not-connected' };
}

// ---- Updates --------------------------------------------------------------
// The installed app updates itself from GitHub Releases (latest.yml), downloading in
// the background and installing on restart or quit.
const update = { status: 'idle', version: null, message: '' };
let autoUpdater = null;

function setUpdate(patch) {
  Object.assign(update, patch);
  send('update:state', update);
}

function initUpdater() {
  if (!app.isPackaged) return;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => setUpdate({ status: 'checking', message: '' }));
  autoUpdater.on('update-not-available', () => setUpdate({ status: 'current', message: '' }));
  autoUpdater.on('update-available', (info) => setUpdate({ status: 'downloading', version: info.version }));
  autoUpdater.on('download-progress', (p) => setUpdate({ status: 'downloading', message: `${Math.round(p.percent)}%` }));
  autoUpdater.on('update-downloaded', (info) => setUpdate({ status: 'ready', version: info.version, message: '' }));
  autoUpdater.on('error', (err) => setUpdate({ status: 'error', message: (err && err.message ? err.message : String(err)).split('\n')[0] }));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 8000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

function installUpdate() {
  if (!autoUpdater || update.status !== 'ready') return false;
  quitting = true;
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
  return true;
}

// ---- Start with Windows ---------------------------------------------------
function loginItemEnabled() {
  const s = readSettings();
  return s ? !!s.openAtLogin : false;
}

function setLoginItem(on) {
  patchSettings({ openAtLogin: !!on });
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: ['--hidden'] });
}

// ---- Tray -----------------------------------------------------------------
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    ...(update.status === 'ready' ? [{ label: `Restart to update (v${update.version})`, click: installUpdate }, { type: 'separator' }] : []),
    { label: 'Open Slate', click: showWindow },
    { label: 'Quick add…', accelerator: shortcutRegistered ? QUICK_ADD_SHORTCUT : undefined, click: showQuickAdd },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: loginItemEnabled(), click: (i) => { setLoginItem(i.checked); } },
    { type: 'separator' },
    { label: 'Quit (pauses reminders)', click: () => { quitting = true; app.quit(); } },
  ]);
}

function createTray() {
  const img = nativeImage.createFromPath(asset('tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(asset('icon.png')).resize({ width: 16 }) : img);
  tray.setToolTip('Slate');
  tray.on('click', () => (win.isVisible() && win.isFocused() ? win.hide() : showWindow()));
  tray.on('right-click', () => tray.popUpContextMenu(buildTrayMenu()));
}

// ---- Data sync and "what did Claude change" -------------------------------
// We keep a snapshot of tasks, lists and items as of our own last write. Anything
// that changes the file without going through this process is the Claude extension.
const SIGNIFICANT = ['title', 'notes', 'priority', 'remindAt', 'done'];
const SIGNIFICANT_ITEM = ['title', 'notes', 'status', 'rating', 'listId'];
let snapshot = { tasks: new Map(), items: new Map(), lists: '' };
let pendingBase = null;
let settleTimer = null;
let lastExternal = null;

// Everything the window shows.
function data() {
  return { tasks: store.list(), lists: lists.lists(), items: lists.items() };
}

const listShape = (ls) => JSON.stringify(ls.map((l) => [l.id, l.name]));

function takeSnapshot(d = data()) {
  snapshot = {
    tasks: new Map(d.tasks.map((t) => [t.id, t])),
    items: new Map(d.items.map((i) => [i.id, i])),
    lists: listShape(d.lists),
  };
  scheduleNextReminder(d.tasks);
  return d;
}

// Every write this app makes goes through here, so it never looks like Claude's.
function own(fn) {
  // Settle any change still waiting first. Otherwise a quick second write (create a
  // list, then delete it) is compared against a snapshot from before the first one
  // and looks like Claude's.
  if (settleTimer) { clearTimeout(settleTimer); settleExternal(); }
  const result = fn();
  takeSnapshot();
  return result;
}

const sendData = (d = data()) => send('data:changed', d);

function diffById(before, afterList, fields, doneKey) {
  const after = new Map(afterList.map((t) => [t.id, t]));
  const changes = { added: [], deleted: [], completed: [], reopened: [], edited: [] };
  for (const [id, t] of after) {
    const prev = before.get(id);
    if (!prev) { changes.added.push(t); continue; }
    const changed = fields.filter((k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(t[k] ?? null));
    if (!changed.length) continue;
    const wasDone = doneKey(prev);
    const isDone = doneKey(t);
    if (!wasDone && isDone) changes.completed.push(t);
    else if (wasDone && !isDone) changes.reopened.push(t);
    else changes.edited.push(t);
  }
  for (const [id, t] of before) if (!after.has(id)) changes.deleted.push(t);
  return changes;
}

const count = (c) => c.added.length + c.deleted.length + c.completed.length + c.reopened.length + c.edited.length;
const quote = (t) => `“${t.title.length > 38 ? `${t.title.slice(0, 36)}…` : t.title}”`;

function describeTasks(c) {
  const groups = [
    ['added', c.added], ['crossed off', c.completed], ['deleted', c.deleted], ['reopened', c.reopened], ['updated', c.edited],
  ].filter(([, list]) => list.length);
  if (groups.length !== 1) return null;
  const [verb, list] = groups[0];
  return list.length === 1 ? `Claude ${verb} ${quote(list[0])}` : `Claude ${verb} ${list.length} tasks`;
}

function describeItems(c, listNames) {
  const groups = [
    ['added', c.added], ['finished', c.completed], ['removed', c.deleted], ['reopened', c.reopened], ['updated', c.edited],
  ].filter(([, list]) => list.length);
  if (groups.length !== 1) return null;
  const [verb, list] = groups[0];
  const places = new Set(list.map((i) => i.listId));
  const where = places.size === 1 ? listNames.get(list[0].listId) : null;
  const prep = verb === 'added' ? 'to' : verb === 'removed' ? 'from' : 'in';
  const what = list.length > 1 ? `${list.length} items` : quote(list[0]);
  return `Claude ${verb} ${what}${where ? ` ${prep} ${where}` : ''}`;
}

function settleExternal() {
  settleTimer = null;
  const base = pendingBase;
  pendingBase = null;
  const now = takeSnapshot();
  const recovery = store.takeRecovery();
  if (recovery) send('notice', recoveryMessage(recovery));

  // Our own writes already updated the snapshot, so they show up here as no change.
  const taskChanges = diffById(base.tasks, now.tasks, SIGNIFICANT, (t) => t.done);
  const itemChanges = diffById(base.items, now.items, SIGNIFICANT_ITEM, (i) => lists.isDone(i.status));
  const listsChanged = base.lists !== listShape(now.lists);
  const nTasks = count(taskChanges);
  const nItems = count(itemChanges);
  if (!nTasks && !nItems && !listsChanged && !recovery) return;
  sendData(now);
  if (!nTasks && !nItems && !listsChanged) return;

  const listNames = new Map(now.lists.map((l) => [l.id, l.name]));
  const message = listsChanged && !nTasks && !nItems ? 'Claude updated your lists'
    : !nItems ? describeTasks(taskChanges) || `Claude made ${nTasks} changes`
    : !nTasks && !listsChanged ? describeItems(itemChanges, listNames) || `Claude made ${nItems} changes`
    : `Claude made ${nTasks + nItems} changes`;

  // Undo restores tasks and items; changes to the lists themselves aren't undoable here.
  const revertOf = (c, baseMap) => ({
    remove: c.added.map((x) => x.id),
    put: [...c.deleted, ...c.completed, ...c.reopened, ...c.edited].map((x) => baseMap.get(x.id)),
  });
  lastExternal = listsChanged ? null : {
    token: Date.now(),
    tasks: revertOf(taskChanges, base.tasks),
    items: revertOf(itemChanges, base.items),
  };
  const highlight = [taskChanges, itemChanges].flatMap((c) => [...c.added, ...c.completed, ...c.reopened, ...c.edited]).map((x) => x.id);
  send('data:external', { message, token: lastExternal && lastExternal.token, highlight });
}

function onFileChanged() {
  // Claude may write several times for one request; wait until it goes quiet.
  if (!pendingBase) pendingBase = snapshot;
  clearTimeout(settleTimer);
  settleTimer = setTimeout(settleExternal, 700);
}

function undoExternal(token) {
  if (!lastExternal || lastExternal.token !== token) throw new Error('Nothing to undo.');
  const { tasks, items } = lastExternal;
  lastExternal = null;
  own(() => { store.revert(tasks, 'tasks'); store.revert(items, 'items'); });
  sendData();
  return true;
}

function watchFile() {
  const file = store.dataFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Polling watch is reliable on Windows with atomic rename-writes.
  fs.watchFile(file, { interval: 500 }, onFileChanged);
}

function recoveryMessage(r) {
  return r.restored
    ? 'Your task file was damaged, so Slate restored it from its daily backup.'
    : 'Your task file was damaged and couldn’t be restored. A copy was kept in the Slate data folder.';
}

// ---- Reminders ------------------------------------------------------------
const shownNotifications = new Set(); // keep references so click handlers survive GC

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

function show(options, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification(options);
  n.on('click', () => { onClick(); shownNotifications.delete(n); });
  n.on('close', () => shownNotifications.delete(n));
  shownNotifications.add(n);
  n.show();
}

function notify(t) {
  show(process.platform === 'win32'
    ? { toastXml: toastXml(t) }
    : { title: t.title, body: t.notes || '', icon: asset('icon.png') }, () => focusTask(t.id));
}

function notifyGroup(group) {
  show(process.platform === 'win32'
    ? { toastXml: groupToastXml(group) }
    : { title: `${group.tasks.length} reminders`, body: group.tasks.map((t) => t.title).join(', '), icon: asset('icon.png') }, showWindow);
}

function checkReminders() {
  const { each, group, ids } = reminders.plan(store.list({ includeCompleted: false }));
  if (!ids.length) return scheduleNextReminder();
  try {
    own(() => ids.forEach((id) => store.update(id, { reminded: true })));
  } catch (_) {
    return scheduleNextReminder();
  }
  each.forEach(notify);
  if (group) notifyGroup(group);
  scheduleNextReminder();
}

// Fire exactly when the next reminder is due; the 15s check is a safety net
// (e.g. after the PC wakes from sleep).
let reminderTimer = null;
function scheduleNextReminder(tasks = [...snapshot.tasks.values()]) {
  clearTimeout(reminderTimer);
  const delay = reminders.nextDelay(tasks);
  if (delay !== null) reminderTimer = setTimeout(checkReminders, Math.min(delay + 50, 2 ** 31 - 1));
}

// slate://open?id=…  slate://snooze?id=…&for=10|60|tomorrow  slate://done?id=…  (notification buttons)
function handleUrl(raw) {
  let url;
  try { url = new URL(raw); } catch (_) { return false; }
  if (url.protocol !== `${PROTOCOL}:`) return false;
  const action = url.hostname || url.pathname.replace(/\//g, '');
  const id = url.searchParams.get('id');
  try {
    if (action === 'snooze' && id) {
      own(() => store.update(id, { remindAt: reminders.snoozeUntil(url.searchParams.get('for')).toISOString() }));
    } else if (action === 'done' && id) {
      own(() => store.update(id, { done: true }));
    } else if (id) {
      focusTask(id);
    } else {
      showWindow();
    }
  } catch (_) {
    showWindow();
  }
  sendData();
  return true;
}

const urlFromArgv = (argv) => argv.find((a) => typeof a === 'string' && a.startsWith(`${PROTOCOL}://`));

function registerProtocol() {
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL);
  }
}

// ---- IPC ------------------------------------------------------------------
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: fn(...args) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

handle('data:get', () => data());
handle('tasks:add', (t) => own(() => store.add(t)));
handle('tasks:update', (id, patch) => own(() => store.update(id, patch)));
handle('tasks:remove', (id) => own(() => store.remove(id)));
handle('tasks:revert', (changes) => own(() => store.revert(changes)));
handle('tasks:clearCompleted', () => own(() => store.clearCompleted()));
// Reads typed text; "#watch" routes it to a list, and flags if it's already on one.
handle('tasks:parse', (text) => {
  const parsed = parseTask(text, new Date(), { lists: lists.lists() });
  if (parsed.list) {
    const dup = lists.findDuplicate(parsed.title);
    if (dup) parsed.duplicate = { listName: dup.listName, status: dup.item.status, rating: dup.item.rating };
  }
  return parsed;
});
handle('tasks:parseWhen', (text) => parseWhen(text));
handle('tasks:undoExternal', (token) => undoExternal(token));
handle('lists:create', (name) => own(() => lists.createList(name)));
handle('lists:rename', (id, name) => own(() => lists.renameList(id, name)));
handle('lists:move', (id, delta) => own(() => lists.moveList(id, delta)));
handle('lists:delete', (id) => own(() => lists.deleteList(id)));
handle('lists:restore', (saved) => own(() => lists.restoreList(saved)));
handle('items:add', (item) => own(() => lists.addItem(item)));
handle('items:update', (id, patch) => own(() => lists.updateItem(id, patch)));
handle('items:remove', (id) => own(() => lists.removeItem(id)));
handle('items:revert', (changes) => own(() => store.revert(changes, 'items')));
handle('items:duplicate', (title) => {
  const dup = lists.findDuplicate(title);
  return dup ? { listName: dup.listName, status: dup.item.status, rating: dup.item.rating } : null;
});
handle('settings:get', () => ({
  openAtLogin: loginItemEnabled(),
  shortcut: shortcutRegistered ? 'Ctrl+Shift+Space' : null,
  claude: claudeStatus(),
}));
handle('settings:setOpenAtLogin', (on) => { setLoginItem(!!on); return loginItemEnabled(); });
handle('claude:status', () => claudeStatus());
handle('claude:reveal', () => {
  const f = extensionFile();
  if (!fs.existsSync(f)) throw new Error('Extension file not found.');
  shell.showItemInFolder(f);
  return true;
});
handle('app:version', () => app.getVersion());
handle('update:get', () => update);
handle('update:install', () => installUpdate());
handle('update:check', () => {
  if (!autoUpdater) { setUpdate({ status: 'error', message: 'Updates work in the installed app only.' }); return update; }
  autoUpdater.checkForUpdates().catch(() => {});
  return update;
});
handle('quickadd:close', () => { hideQuickAdd(); return true; });

// ---- Lifecycle ------------------------------------------------------------
app.on('second-instance', (_e, argv) => {
  const url = urlFromArgv(argv);
  if (url) handleUrl(url); else showWindow();
});
app.on('open-url', (e, url) => { e.preventDefault(); handleUrl(url); }); // macOS
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {}); // keep running in the tray

app.whenReady().then(() => {
  // Start with Windows by default so reminders always fire; re-apply each launch
  // so the login entry follows the exe if it was moved.
  setLoginItem(readSettings() ? loginItemEnabled() : true);
  registerProtocol();

  const launchUrl = urlFromArgv(process.argv);
  const startHidden = process.argv.includes('--hidden') || !!launchUrl;

  try { writeInstallPointer(); } catch (_) {}
  takeSnapshot();
  const recovery = store.takeRecovery();
  own(() => store.pruneCompleted(30));

  createWindow(!startHidden);
  createTray();
  registerShortcut();
  createQuickWindow();
  watchFile();

  if (recovery) win.webContents.once('did-finish-load', () => setTimeout(() => send('notice', recoveryMessage(recovery)), 600));
  if (launchUrl) handleUrl(launchUrl);

  checkReminders();
  setInterval(checkReminders, 15000);
  setInterval(() => { if (own(() => store.pruneCompleted(30))) sendData(); }, 24 * 60 * 60 * 1000);
  initUpdater();
});
