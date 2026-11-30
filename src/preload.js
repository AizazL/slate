'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
const on = (channel) => (cb) => ipcRenderer.on(channel, (_e, payload) => cb(payload));

contextBridge.exposeInMainWorld('slate', {
  list: () => call('tasks:list'),
  add: (t) => call('tasks:add', t),
  update: (id, patch) => call('tasks:update', id, patch),
  remove: (id) => call('tasks:remove', id),
  restore: (task) => call('tasks:restore', task),
  clearCompleted: () => call('tasks:clearCompleted'),
  parse: (text) => call('tasks:parse', text),
  undoExternal: (token) => call('tasks:undoExternal', token),
  getSettings: () => call('settings:get'),
  setOpenAtLogin: (on) => call('settings:setOpenAtLogin', on),
  connectClaude: () => call('claude:connect'),
  downloadClaude: () => call('claude:download'),
  version: () => call('app:version'),
  getUpdate: () => call('update:get'),
  checkUpdate: () => call('update:check'),
  installUpdate: () => call('update:install'),
  openDownload: () => call('update:download'),
  closeQuickAdd: () => call('quickadd:close'),
  openMain: () => call('quickadd:openMain'),
  onChange: on('tasks:changed'),
  onExternal: on('tasks:external'),
  onNotice: on('notice'),
  onFocusTask: on('task:focus'),
  onUpdate: on('update:state'),
  onQuickAddOpen: on('quickadd:open'),
  platform: process.platform,
});
