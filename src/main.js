'use strict';

// Entry point: windows, tray, quick add, the Claude connection, slate:// links and
// IPC. Syncing with the data file, reminders, updates and settings live in their
// own modules next to this one.

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, shell, globalShortcut, screen } = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('Slate');
const store = require('../shared/store');
const { parseTask, parseWhen } = require('../shared/parse');
const reminders = require('../shared/reminders');
const lists = require('../shared/lists');
const settings = require('./settings');
const { createSync, recoveryMessage } = require('./sync');
const { createReminders, PROTOCOL } = require('./notifications');
const { createUpdater } = require('./updates');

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

const sync = createSync({ send, onSnapshot: (tasks) => reminderCtl && reminderCtl.scheduleNext(tasks) });
const { own, data, sendData } = sync;
const reminderCtl = createReminders({ own, tasks: sync.tasks, focusTask, showWindow, icon: asset('icon.png') });
const update = createUpdater({ send, beforeInstall: () => { quitting = true; } });

// ---- Main window ----------------------------------------------------------
function savedBounds() {
  const b = (settings.read() || {}).windowBounds;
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
      if (!win.isDestroyed() && !win.isMinimized() && !win.isMaximized()) settings.patch({ windowBounds: win.getBounds() });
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

// ---- Tray -----------------------------------------------------------------
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    ...(update.state.status === 'ready' ? [{ label: `Restart to update (v${update.state.version})`, click: update.install }, { type: 'separator' }] : []),
    { label: 'Open Slate', click: showWindow },
    { label: 'Quick add…', accelerator: shortcutRegistered ? QUICK_ADD_SHORTCUT : undefined, click: showQuickAdd },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: settings.loginItemEnabled(), click: (i) => { settings.setLoginItem(i.checked); } },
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

// ---- slate:// links -------------------------------------------------------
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
handle('tasks:undoExternal', (token) => sync.undoExternal(token));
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
  openAtLogin: settings.loginItemEnabled(),
  shortcut: shortcutRegistered ? 'Ctrl+Shift+Space' : null,
  claude: claudeStatus(),
}));
handle('settings:setOpenAtLogin', (on) => { settings.setLoginItem(!!on); return settings.loginItemEnabled(); });
handle('claude:status', () => claudeStatus());
handle('claude:reveal', () => {
  const f = extensionFile();
  if (!fs.existsSync(f)) throw new Error('Extension file not found.');
  shell.showItemInFolder(f);
  return true;
});
handle('app:version', () => app.getVersion());
handle('update:get', () => update.state);
handle('update:install', () => update.install());
handle('update:check', () => update.check());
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
  settings.setLoginItem(settings.read() ? settings.loginItemEnabled() : true);
  registerProtocol();

  const launchUrl = urlFromArgv(process.argv);
  const startHidden = process.argv.includes('--hidden') || !!launchUrl;

  try { writeInstallPointer(); } catch (_) {}
  sync.takeSnapshot();
  const recovery = store.takeRecovery();
  own(() => store.pruneCompleted(30));

  createWindow(!startHidden);
  createTray();
  registerShortcut();
  createQuickWindow();
  sync.watch();

  if (recovery) win.webContents.once('did-finish-load', () => setTimeout(() => send('notice', recoveryMessage(recovery)), 600));
  if (launchUrl) handleUrl(launchUrl);

  reminderCtl.start();
  setInterval(() => { if (own(() => store.pruneCompleted(30))) sendData(); }, 24 * 60 * 60 * 1000);
  update.init();
});
