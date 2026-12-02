'use strict';
// settings.json in the data folder: window bounds and Start with Windows.

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const store = require('../shared/store');

const file = () => path.join(store.dataDir(), 'settings.json');

function read() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch (_) { return null; }
}

function patch(changes) {
  fs.mkdirSync(store.dataDir(), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ ...(read() || {}), ...changes }, null, 2));
}

function loginItemEnabled() {
  const s = read();
  return s ? !!s.openAtLogin : false;
}

function setLoginItem(on) {
  patch({ openAtLogin: !!on });
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: ['--hidden'] });
}

module.exports = { read, patch, loginItemEnabled, setLoginItem };
