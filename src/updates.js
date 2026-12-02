'use strict';
// The installed app updates itself from GitHub Releases (latest.yml), downloading in
// the background and installing on restart or quit.

const { app } = require('electron');

function createUpdater({ send, beforeInstall }) {
  const state = { status: 'idle', version: null, message: '' };
  let autoUpdater = null;

  function set(changes) {
    Object.assign(state, changes);
    send('update:state', state);
  }

  function init() {
    if (!app.isPackaged) return;
    try {
      ({ autoUpdater } = require('electron-updater'));
    } catch (e) {
      return;
    }
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => set({ status: 'checking', message: '' }));
    autoUpdater.on('update-not-available', () => set({ status: 'current', message: '' }));
    autoUpdater.on('update-available', (info) => set({ status: 'downloading', version: info.version }));
    autoUpdater.on('download-progress', (p) => set({ status: 'downloading', message: `${Math.round(p.percent)}%` }));
    autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', version: info.version, message: '' }));
    autoUpdater.on('error', (err) => set({ status: 'error', message: (err && err.message ? err.message : String(err)).split('\n')[0] }));
    const check = () => autoUpdater.checkForUpdates().catch(() => {});
    setTimeout(check, 8000);
    setInterval(check, 4 * 60 * 60 * 1000);
  }

  function check() {
    if (!autoUpdater) { set({ status: 'error', message: 'Updates work in the installed app only.' }); return state; }
    autoUpdater.checkForUpdates().catch(() => {});
    return state;
  }

  function install() {
    if (!autoUpdater || state.status !== 'ready') return false;
    beforeInstall();
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
    return true;
  }

  return { state, init, check, install };
}

module.exports = { createUpdater };
