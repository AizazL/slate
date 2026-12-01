'use strict';
// Runs the packed Claude extension (dist-extension/stage) the way Claude Desktop
// does: `node server/index.js` over stdio. Checks that it uses the server from the
// installed Slate app when it can find one, and its bundled copy otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const loader = path.join(root, 'dist-extension', 'stage', 'server', 'index.js');

function run(dataDir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [loader], { env: { ...process.env, SLATE_DATA_DIR: dataDir }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error('no answer')); }, 10000);
    proc.stdout.on('data', (d) => {
      out += d;
      const msgs = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const added = msgs.find((m) => m.id === 2);
      if (!added) return;
      clearTimeout(timer);
      proc.kill();
      const beat = JSON.parse(fs.readFileSync(path.join(dataDir, 'extension.json'), 'utf8'));
      resolve({ beat, added: JSON.parse(added.result.content[0].text) });
    });
    const send = (m) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } } });
    send({ id: 2, method: 'tools/call', params: { name: 'add_task', arguments: { tasks: [{ title: 'from extension' }] } } });
  });
}

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('extension is packed', () => {
  assert.ok(fs.existsSync(loader), 'run `node scripts/pack-extension.js` first');
  assert.ok(fs.existsSync(path.join(root, 'dist-extension', 'Slate.mcpb')));
});

test('with no Slate install found, it uses its bundled server', async () => {
  const dir = tmp('slate-ext-');
  const { beat, added } = await run(dir);
  assert.equal(beat.from, 'bundled');
  assert.equal(added.added[0].title, 'from extension');
  assert.ok(fs.existsSync(path.join(dir, 'tasks.json')), 'writes the shared task file');
});

test('it runs the installed app’s server when install.json points to it', async () => {
  const dir = tmp('slate-ext-');
  const install = tmp('slate-install-');
  // A stand-in for resources/mcp from a newer Slate, marked so we can tell it ran.
  for (const f of fs.readdirSync(path.join(root, 'dist-mcp'))) fs.copyFileSync(path.join(root, 'dist-mcp', f), path.join(install, f));
  const server = path.join(install, 'index.js');
  fs.writeFileSync(server, fs.readFileSync(server, 'utf8').replace(/version: '[\d.]+' }/, "version: '9.9.9' }"));
  fs.writeFileSync(path.join(dir, 'install.json'), JSON.stringify({ server }));
  const { beat } = await run(dir);
  assert.equal(beat.from, 'installed');
  assert.equal(beat.version, '9.9.9');
});

test('a stale install.json falls back to the bundled server', async () => {
  const dir = tmp('slate-ext-');
  fs.writeFileSync(path.join(dir, 'install.json'), JSON.stringify({ server: path.join(dir, 'gone', 'index.js') }));
  const { beat } = await run(dir);
  assert.equal(beat.from, 'bundled');
});
