'use strict';
// Talks to the Claude extension over stdio exactly like Claude Desktop does.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slate-mcp-'));
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'server.js')], {
    env: { ...process.env, SLATE_DATA_DIR: dir },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const pending = new Map();
  readline.createInterface({ input: proc.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  let next = 1;
  const request = (method, params) => new Promise((resolve) => {
    const id = next++;
    pending.set(id, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const notify = (method) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');
  const call = async (name, args = {}) => {
    const res = await request('tools/call', { name, arguments: args });
    return { isError: !!res.result.isError, text: res.result.content[0].text };
  };
  return { proc, request, notify, call, dir };
}

test('extension speaks MCP and manages tasks', async () => {
  const s = startServer();
  try {
    const init = await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.serverInfo.name, 'slate');
    assert.equal(init.result.protocolVersion, '2025-06-18');
    const beat = JSON.parse(fs.readFileSync(path.join(s.dir, 'extension.json'), 'utf8'));
    assert.match(beat.version, /^\d+\.\d+\.\d+$/);
    assert.equal(beat.from, 'direct');
    s.notify('notifications/initialized');

    const tools = (await s.request('tools/list')).result.tools.map((t) => t.name).sort();
    assert.deepEqual(tools, ['add_task', 'add_to_list', 'clear_completed', 'complete_tasks', 'create_list', 'delete_items', 'delete_list',
      'delete_tasks', 'list_items', 'list_lists', 'list_tasks', 'rename_list', 'update_item', 'update_task']);

    const added = JSON.parse((await s.call('add_task', { tasks: [{ title: 'Buy milk', priority: 'high' }, { title: 'Walk' }] })).text);
    assert.equal(added.added.length, 2);
    const [milk, walk] = added.added;

    await s.call('complete_tasks', { ids: [walk.id] });
    const list = JSON.parse((await s.call('list_tasks')).text);
    assert.equal(list.open_count, 1);
    assert.equal(list.tasks[0].id, milk.id);
    assert.ok(list.now.iso && list.now.timezone);

    const bad = await s.call('update_task', { id: 'zzzzzz', title: 'x' });
    assert.equal(bad.isError, true);

    const unknown = await s.request('does/not/exist');
    assert.equal(unknown.error.code, -32601);
  } finally {
    s.proc.kill();
  }
});

test('extension manages lists', async () => {
  const s = startServer();
  try {
    await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    const all = JSON.parse((await s.call('list_lists')).text).lists.map((l) => l.name);
    assert.deepEqual(all, ['Watch', 'Play', 'Read']);

    const add = JSON.parse((await s.call('add_to_list', { list: 'watch', items: [{ title: 'Arcane' }, { title: 'Shogun', status: 'finished', rating: 'loved' }] })).text);
    assert.equal(add.added.length, 2);
    const again = JSON.parse((await s.call('add_to_list', { list: 'Play', items: [{ title: 'arcane' }] })).text);
    assert.equal(again.added.length, 0);
    assert.equal(again.skipped_duplicates[0].already_on, 'Watch');

    const arcane = add.added[0];
    const upd = JSON.parse((await s.call('update_item', { id: arcane.id, status: 'progress', move_to_list: 'Play' })).text).updated;
    assert.equal(upd.list, 'Play');
    assert.equal(upd.status, 'progress');

    const watch = JSON.parse((await s.call('list_items', { list: 'Watch' })).text).items.map((i) => i.title);
    assert.deepEqual(watch, ['Shogun']);
    assert.equal((await s.call('list_items', { list: 'Nope' })).isError, true);

    assert.equal(JSON.parse((await s.call('create_list', { name: 'Restaurants' })).text).created, 'Restaurants');
    assert.equal(JSON.parse((await s.call('delete_list', { list: 'rest' })).text).deleted, 'Restaurants');
  } finally {
    s.proc.kill();
  }
});
