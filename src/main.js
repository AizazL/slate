'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, Notification, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('Slate');
const store = require('../shared/store');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

if (process.platform === 'win32') app.setAppUserModelId('com.slate.todo');

let win = null;
let tray = null;
let quitting = false;

const asset = (...p) => path.join(__dirname, '..', 'assets', ...p);
const BG = '#0B0B0C';

function createWindow() {
  win = new BrowserWindow({
    width: 460,
    height: 760,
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
  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win.show();
  });
  // Dev helper: SLATE_CAPTURE=out.png [SLATE_CAPTURE_JS="..."] grabs a screenshot and quits.
  if (process.env.SLATE_CAPTURE) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 900));
      if (process.env.SLATE_CAPTURE_JS) {
        await win.webContents.executeJavaScript(process.env.SLATE_CAPTURE_JS);
        await new Promise((r) => setTimeout(r, 700));
      }
      const img = await win.webContents.capturePage();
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

// ---- Claude extension ---------------------------------------------------
function extensionPath() {
  const packed = path.join(process.resourcesPath || '', 'Slate.mcpb');
  if (fs.existsSync(packed)) return packed;
  return path.join(__dirname, '..', 'dist-extension', 'Slate.mcpb');
}

// ---- Updates ------------------------------------------------------------
// Installed (NSIS) builds update themselves from GitHub Releases. The zip build
// can't self-update, so it only reports that a newer version exists.
const update = { status: 'idle', version: null, message: '' };
let autoUpdater = null;

function canSelfUpdate() {
  if (!app.isPackaged || process.platform !== 'win32') return false;
  // NSIS installs drop an uninstaller next to the exe.
  return fs.readdirSync(path.dirname(process.execPath)).some((f) => /^Uninstall .*\.exe$/i.test(f));
}

function setUpdate(patch) {
  Object.assign(update, patch);
  if (win && !win.isDestroyed()) win.webContents.send('update:state', update);
  if (tray) tray.setContextMenu(process.platform === 'win32' ? null : buildTrayMenu());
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

// ---- Tray ---------------------------------------------------------------
// The preference lives in our own settings file so it survives the app being moved.
const settingsFile = () => path.join(store.dataDir(), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (_) { return null; }
}
function writeSettings(s) {
  fs.mkdirSync(store.dataDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}

function loginItemEnabled() {
  const s = readSettings();
  return s ? !!s.openAtLogin : false;
}

function setLoginItem(on) {
  writeSettings({ ...(readSettings() || {}), openAtLogin: !!on });
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: ['--hidden'] });
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    ...(update.status === 'ready' ? [{ label: `Restart to update (v${update.version})`, click: installUpdate }, { type: 'separator' }] : []),
    { label: 'Open Slate', click: showWindow },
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
  tray.setContextMenu(process.platform === 'win32' ? null : buildTrayMenu());
}

// ---- Data sync ----------------------------------------------------------
function broadcast() {
  if (win && !win.isDestroyed()) win.webContents.send('tasks:changed', store.list());
}

function watchFile() {
  const file = store.dataFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Polling watch is reliable on Windows with atomic rename-writes.
  fs.watchFile(file, { interval: 600 }, broadcast);
}

// ---- Reminders ----------------------------------------------------------
const shownNotifications = new Set(); // keep references so click handlers survive GC

function checkReminders() {
  const now = Date.now();
  const due = store.list({ includeCompleted: false }).filter((t) => t.remindAt && !t.reminded && new Date(t.remindAt).getTime() <= now);
  for (const t of due) {
    try { store.update(t.id, { reminded: true }); } catch (_) { continue; }
    if (!Notification.isSupported()) continue;
    const n = new Notification({
      title: t.title,
      body: t.notes || (t.priority === 'high' ? 'High priority' : 'Reminder'),
      icon: asset('icon.png'),
      silent: false,
    });
    n.on('click', () => { showWindow(); shownNotifications.delete(n); });
    n.on('close', () => shownNotifications.delete(n));
    shownNotifications.add(n);
    n.show();
  }
}

// ---- IPC ----------------------------------------------------------------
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
handle('tasks:add', (t) => store.add(t));
handle('tasks:update', (id, patch) => store.update(id, patch));
handle('tasks:remove', (id) => store.remove(id));
handle('tasks:restore', (task) => store.restore(task));
handle('tasks:clearCompleted', () => store.clearCompleted());
handle('settings:get', () => ({ openAtLogin: loginItemEnabled(), hasExtension: fs.existsSync(extensionPath()) }));
handle('settings:setOpenAtLogin', (on) => { setLoginItem(!!on); return loginItemEnabled(); });
handle('claude:install', () => {
  const p = extensionPath();
  if (!fs.existsSync(p)) throw new Error('Extension file not found.');
  shell.openPath(p);
  return true;
});
handle('claude:reveal', () => { shell.showItemInFolder(extensionPath()); return true; });
handle('app:version', () => app.getVersion());
handle('update:get', () => update);
handle('update:install', () => installUpdate());
handle('update:check', () => {
  if (!autoUpdater) { setUpdate({ status: 'error', message: 'Updates work in the installed app only.' }); return update; }
  autoUpdater.checkForUpdates().catch(() => {});
  return update;
});
handle('update:download', () => { shell.openExternal('https://github.com/AizazL/slate/releases/latest'); return true; });

// ---- Lifecycle ----------------------------------------------------------
app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', (e) => e.preventDefault && e.preventDefault());

app.whenReady().then(() => {
  // Start with Windows by default so reminders always fire; re-apply each launch
  // so the login entry follows the exe if it was moved.
  setLoginItem(readSettings() ? loginItemEnabled() : true);
  createWindow();
  createTray();
  watchFile();
  checkReminders();
  setInterval(checkReminders, 15000);
  initUpdater();
});
