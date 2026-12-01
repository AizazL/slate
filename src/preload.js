'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
const on = (channel) => (cb) => ipcRenderer.on(channel, (_e, payload) => cb(payload));

contextBridge.exposeInMainWorld('slate', {
  getData: () => call('data:get'), // { tasks, lists, items }
  add: (t) => call('tasks:add', t),
  update: (id, patch) => call('tasks:update', id, patch),
  remove: (id) => call('tasks:remove', id),
  revert: (changes) => call('tasks:revert', changes),
  clearCompleted: () => call('tasks:clearCompleted'),
  parse: (text) => call('tasks:parse', text),
  parseWhen: (text) => call('tasks:parseWhen', text),
  undoExternal: (token) => call('tasks:undoExternal', token),
  createList: (name) => call('lists:create', name),
  renameList: (id, name) => call('lists:rename', id, name),
  moveList: (id, delta) => call('lists:move', id, delta),
  deleteList: (id) => call('lists:delete', id),
  restoreList: (saved) => call('lists:restore', saved),
  addItem: (item) => call('items:add', item),
  updateItem: (id, patch) => call('items:update', id, patch),
  removeItem: (id) => call('items:remove', id),
  revertItems: (changes) => call('items:revert', changes),
  findDuplicate: (title) => call('items:duplicate', title),
  getSettings: () => call('settings:get'),
  setOpenAtLogin: (on) => call('settings:setOpenAtLogin', on),
  claudeStatus: () => call('claude:status'),
  revealExtension: () => call('claude:reveal'),
  version: () => call('app:version'),
  getUpdate: () => call('update:get'),
  checkUpdate: () => call('update:check'),
  installUpdate: () => call('update:install'),
  closeQuickAdd: () => call('quickadd:close'),
  onChange: on('data:changed'),
  onExternal: on('data:external'),
  onNotice: on('notice'),
  onFocusTask: on('task:focus'),
  onUpdate: on('update:state'),
  onQuickAddOpen: on('quickadd:open'),
});
