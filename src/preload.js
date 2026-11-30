'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

contextBridge.exposeInMainWorld('slate', {
  list: () => call('tasks:list'),
  add: (t) => call('tasks:add', t),
  update: (id, patch) => call('tasks:update', id, patch),
  remove: (id) => call('tasks:remove', id),
  restore: (task) => call('tasks:restore', task),
  clearCompleted: () => call('tasks:clearCompleted'),
  getSettings: () => call('settings:get'),
  setOpenAtLogin: (on) => call('settings:setOpenAtLogin', on),
  installClaude: () => call('claude:install'),
  revealClaude: () => call('claude:reveal'),
  onChange: (cb) => ipcRenderer.on('tasks:changed', (_e, tasks) => cb(tasks)),
  version: () => call('app:version'),
  getUpdate: () => call('update:get'),
  checkUpdate: () => call('update:check'),
  installUpdate: () => call('update:install'),
  openDownload: () => call('update:download'),
  onUpdate: (cb) => ipcRenderer.on('update:state', (_e, s) => cb(s)),
  platform: process.platform,
});
