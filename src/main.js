'use strict';

const {
  app, BrowserWindow, ipcMain, Tray, Menu, Notification, nativeImage, shell, globalShortcut, screen,
} = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('Slate');
const store = require('../shared/store');
const { parseTask } = require('../shared/parse');
const claudeConfig = require('../shared/claude-config');

const PROTOCOL = 'slate';
const QUICK_ADD_SHORTCUT = 'Control+Shift+Space';
const SNOOZE_MINUTES = 10;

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

  // Dev helper: SLATE_CAPTURE=out.png [SLATE_CAPTURE_JS="..."] grabs a screenshot and quits.
  if (process.env.SLATE_CAPTURE) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 900));
      if (process.env.SLATE_CAPTURE_JS) {
        await win.webContents.executeJavaScript(process.env.SLATE_CAPTURE_JS);
        await new Promise((r) => setTimeout(r, Number(process.env.SLATE_CAPTURE_WAIT || 700)));
      }
      let target = win;
      if (process.env.SLATE_CAPTURE_QUICK) {
        showQuickAdd();
        await new Promise((r) => setTimeout(r, 400));
        await quickWin.webContents.executeJavaScript(process.env.SLATE_CAPTURE_QUICK);
        await new Promise((r) => setTimeout(r, 600));
        target = quickWin;
      }
      const img = await target.webContents.capturePage();
      fs.writeFileSync(process.env.SLATE_CAPTURE, img.toPNG());
      quitting = true;
      app.quit();
    });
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
// Slate registers its own MCP server in Claude Desktop's config. The server runs
// from Slate's install (Slate.exe in Node mode), so it updates with Slate and
// there is no separate extension to install or keep current.
const SERVER_KEY = 'slate';

function claudeConfigFiles() {
  const home = require('os').homedir();
  const dirs = [];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    dirs.push(path.join(appData, 'Claude'));
    // Microsoft Store (MSIX) installs keep their settings inside the package folder.
    try {
      const pkgs = path.join(localAppData, 'Packages');
      for (const name of fs.readdirSync(pkgs)) {
        if (/^(Anthropic)?Claude_/i.test(name)) dirs.push(path.join(pkgs, name, 'LocalCache', 'Roaming', 'Claude'));
      }
    } catch (_) {}
  } else if (process.platform === 'darwin') {
    dirs.push(path.join(home, 'Library', 'Application Support', 'Claude'));
  } else {
    dirs.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude'));
  }
  if (process.env.SLATE_CLAUDE_DIR) dirs.splice(0, dirs.length, process.env.SLATE_CLAUDE_DIR); // tests
  return dirs.filter((d) => fs.existsSync(d)).map((d) => path.join(d, 'claude_desktop_config.json'));
}

function serverSpec() {
  const script = app.isPackaged
    ? path.join(process.resourcesPath, 'mcp', 'index.js')
    : path.join(__dirname, '..', 'extension', 'server', 'index.js');
  return { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function configuredFiles() {
  return claudeConfigFiles().filter((f) => claudeConfig.hasEntry(f, SERVER_KEY));
}

function connectClaude() {
  const files = claudeConfigFiles();
  if (!files.length) throw new Error('Couldn’t find Claude Desktop. Install it and open it once, then try again.');
  files.forEach((f) => claudeConfig.writeEntry(f, SERVER_KEY, serverSpec()));
  patchSettings({ claudeConnectedAt: new Date().toISOString() });
  return claudeStatus();
}

// Keep the entry pointing at this exe (e.g. after the install folder changes).
function refreshClaudeEntry() {
  const want = JSON.stringify(serverSpec());
  for (const f of configuredFiles()) {
    try {
      if (JSON.stringify(claudeConfig.getEntry(f, SERVER_KEY)) !== want) claudeConfig.writeEntry(f, SERVER_KEY, serverSpec());
    } catch (_) {}
  }
}

// "no-claude" | "not-connected" | "restart" | "connected"
function claudeStatus() {
  if (!claudeConfigFiles().length) return { status: 'no-claude' };
  if (!configuredFiles().length) return { status: 'not-connected' };
  let seen = null;
  try { seen = JSON.parse(fs.readFileSync(path.join(store.dataDir(), 'extension.json'), 'utf8')); } catch (_) {}
  const since = (readSettings() || {}).claudeConnectedAt;
  // The server reports in each time Claude starts it; until then Claude needs a restart.
  if (!seen || (since && seen.lastSeen < since)) return { status: 'restart' };
  return { status: 'connected', lastSeen: seen.lastSeen };
}

// ---- Updates --------------------------------------------------------------
// Installed (NSIS) builds update themselves from GitHub Releases. The zip build
// can't self-update, so it only reports that a newer version exists.
const update = { status: 'idle', version: null, message: '' };
let autoUpdater = null;

function canSelfUpdate() {
  if (!app.isPackaged || process.platform !== 'win32') return false;
  return fs.readdirSync(path.dirname(process.execPath)).some((f) => /^Uninstall .*\.exe$/i.test(f));
}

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
  const self = canSelfUpdate();
  autoUpdater.autoDownload = self;
  autoUpdater.autoInstallOnAppQuit = self;
  autoUpdater.on('checking-for-update', () => setUpdate({ status: 'checking', message: '' }));
  autoUpdater.on('update-not-available', () => setUpdate({ status: 'current', message: '' }));
  autoUpdater.on('update-available', (info) => setUpdate({ status: self ? 'downloading' : 'available', version: info.version }));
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
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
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
// We keep a snapshot of the list as of our own last write. Anything that changes
// the file without going through this process is the Claude extension.
const SIGNIFICANT = ['title', 'notes', 'priority', 'remindAt', 'done'];
let snapshot = new Map();
let pendingBase = null;
let settleTimer = null;
let lastExternal = null;

function takeSnapshot(tasks = store.list()) {
  snapshot = new Map(tasks.map((t) => [t.id, t]));
  return tasks;
}

// Every write this app makes goes through here, so it never looks like Claude's.
function own(fn) {
  const result = fn();
  takeSnapshot();
  return result;
}

function diff(before, afterList) {
  const after = new Map(afterList.map((t) => [t.id, t]));
  const changes = { added: [], deleted: [], completed: [], reopened: [], edited: [] };
  for (const [id, t] of after) {
    const prev = before.get(id);
    if (!prev) { changes.added.push(t); continue; }
    const changed = SIGNIFICANT.filter((k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(t[k] ?? null));
    if (!changed.length) continue;
    if (changed.includes('done') && t.done) changes.completed.push(t);
    else if (changed.includes('done')) changes.reopened.push(t);
    else changes.edited.push(t);
  }
  for (const [id, t] of before) if (!after.has(id)) changes.deleted.push(t);
  return changes;
}

const quote = (t) => `“${t.title.length > 38 ? `${t.title.slice(0, 36)}…` : t.title}”`;

function describe(c) {
  const groups = [
    ['added', c.added], ['crossed off', c.completed], ['deleted', c.deleted], ['reopened', c.reopened], ['updated', c.edited],
  ].filter(([, list]) => list.length);
  const total = groups.reduce((n, [, l]) => n + l.length, 0);
  if (!total) return null;
  if (groups.length === 1) {
    const [verb, list] = groups[0];
    return list.length === 1 ? `Claude ${verb} ${quote(list[0])}` : `Claude ${verb} ${list.length} tasks`;
  }
  return `Claude made ${total} changes`;
}

function settleExternal() {
  settleTimer = null;
  const base = pendingBase;
  pendingBase = null;
  const now = takeSnapshot();
  send('tasks:changed', now);

  const recovery = store.takeRecovery();
  if (recovery) send('notice', recoveryMessage(recovery));

  const changes = diff(base, now);
  const message = describe(changes);
  if (!message) return;
  lastExternal = {
    token: Date.now(),
    revert: {
      remove: changes.added.map((t) => t.id),
      put: [...changes.deleted, ...changes.completed, ...changes.reopened, ...changes.edited].map((t) => base.get(t.id)),
    },
  };
  const highlight = [...changes.added, ...changes.completed, ...changes.reopened, ...changes.edited].map((t) => t.id);
  send('tasks:external', { message, token: lastExternal.token, highlight });
}

function onFileChanged() {
  // Claude may write several times for one request; wait until it goes quiet.
  if (!pendingBase) pendingBase = snapshot;
  clearTimeout(settleTimer);
  settleTimer = setTimeout(settleExternal, 700);
}

function undoExternal(token) {
  if (!lastExternal || lastExternal.token !== token) throw new Error('Nothing to undo.');
  const { revert } = lastExternal;
  lastExternal = null;
  own(() => store.revert(revert));
  send('tasks:changed', store.list());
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
  const url = (action) => xml(`${PROTOCOL}://${action}?id=${encodeURIComponent(t.id)}`);
  const body = t.notes || (t.priority === 'high' ? 'High priority' : 'Reminder');
  return `<toast launch="${url('open')}" activationType="protocol" scenario="reminder">
  <visual><binding template="ToastGeneric"><text>${xml(t.title)}</text><text>${xml(body)}</text></binding></visual>
  <actions>
    <action content="Snooze ${SNOOZE_MINUTES} min" arguments="${url('snooze')}" activationType="protocol"/>
    <action content="Done" arguments="${url('done')}" activationType="protocol"/>
  </actions>
</toast>`;
}

function notify(t) {
  if (!Notification.isSupported()) return;
  const n = process.platform === 'win32'
    ? new Notification({ toastXml: toastXml(t) })
    : new Notification({ title: t.title, body: t.notes || 'Reminder', icon: asset('icon.png') });
  n.on('click', () => { focusTask(t.id); shownNotifications.delete(n); });
  n.on('close', () => shownNotifications.delete(n));
  shownNotifications.add(n);
  n.show();
}

function checkReminders() {
  const now = Date.now();
  const due = store.list({ includeCompleted: false }).filter((t) => t.remindAt && !t.reminded && new Date(t.remindAt).getTime() <= now);
  for (const t of due) {
    try { own(() => store.update(t.id, { reminded: true })); } catch (_) { continue; }
    notify(t);
  }
}

// slate://open?id=…  slate://snooze?id=…  slate://done?id=…  (from notification buttons)
function handleUrl(raw) {
  let url;
  try { url = new URL(raw); } catch (_) { return false; }
  if (url.protocol !== `${PROTOCOL}:`) return false;
  const action = url.hostname || url.pathname.replace(/\//g, '');
  const id = url.searchParams.get('id');
  try {
    if (action === 'snooze' && id) {
      own(() => store.update(id, { remindAt: new Date(Date.now() + SNOOZE_MINUTES * 60000).toISOString() }));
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
  send('tasks:changed', store.list());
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

handle('tasks:list', () => store.list());
handle('tasks:add', (t) => own(() => store.add(t)));
handle('tasks:update', (id, patch) => own(() => store.update(id, patch)));
handle('tasks:remove', (id) => own(() => store.remove(id)));
handle('tasks:restore', (task) => own(() => store.restore(task)));
handle('tasks:clearCompleted', () => own(() => store.clearCompleted()));
handle('tasks:parse', (text) => parseTask(text));
handle('tasks:undoExternal', (token) => undoExternal(token));
handle('settings:get', () => ({
  openAtLogin: loginItemEnabled(),
  shortcut: shortcutRegistered ? 'Ctrl+Shift+Space' : null,
  claude: claudeStatus(),
}));
handle('settings:setOpenAtLogin', (on) => { setLoginItem(!!on); return loginItemEnabled(); });
handle('claude:connect', () => connectClaude());
handle('claude:download', () => { shell.openExternal('https://claude.ai/download'); return true; });
handle('app:version', () => app.getVersion());
handle('update:get', () => update);
handle('update:install', () => installUpdate());
handle('update:check', () => {
  if (!autoUpdater) { setUpdate({ status: 'error', message: 'Updates work in the installed app only.' }); return update; }
  autoUpdater.checkForUpdates().catch(() => {});
  return update;
});
handle('update:download', () => { shell.openExternal('https://github.com/AizazL/slate/releases/latest'); return true; });
handle('quickadd:close', () => { hideQuickAdd(); return true; });
handle('quickadd:openMain', () => { hideQuickAdd(); showWindow(); return true; });

// ---- Lifecycle ------------------------------------------------------------
app.on('second-instance', (_e, argv) => {
  const url = urlFromArgv(argv);
  if (url) handleUrl(url); else showWindow();
});
app.on('open-url', (e, url) => { e.preventDefault(); handleUrl(url); }); // macOS
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', (e) => e.preventDefault && e.preventDefault());

app.whenReady().then(() => {
  // Start with Windows by default so reminders always fire; re-apply each launch
  // so the login entry follows the exe if it was moved.
  setLoginItem(readSettings() ? loginItemEnabled() : true);
  registerProtocol();

  const launchUrl = urlFromArgv(process.argv);
  const startHidden = process.argv.includes('--hidden') || !!launchUrl;

  try { refreshClaudeEntry(); } catch (_) {}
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
  setInterval(() => own(() => store.pruneCompleted(30)), 24 * 60 * 60 * 1000);
  initUpdater();
});
