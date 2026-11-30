// Smoke-tests a built app before it's published:
//  1. the files the app needs are inside app.asar
//  2. the Claude server ships in resources/mcp
//  3. that server actually starts through the app's own exe and answers MCP,
//     exactly the way Claude Desktop launches it
// Usage: node scripts/check-build.js [dist/win-unpacked]
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const asar = require('@electron/asar');

const root = path.join(__dirname, '..');
const unpacked = path.resolve(process.argv[2] || path.join(root, 'dist', process.platform === 'win32' ? 'win-unpacked' : 'linux-unpacked'));
const resources = path.join(unpacked, 'resources');
const fail = (msg) => { console.error(`✗ ${msg}`); process.exit(1); };

const inAsar = new Set(asar.listPackage(path.join(resources, 'app.asar')).map((p) => p.replace(/\\/g, '/')));
const required = [
  '/package.json', '/src/main.js', '/src/preload.js', '/src/renderer/index.html', '/src/renderer/quickadd.html',
  '/shared/store.js', '/shared/parse.js', '/shared/claude-config.js', '/extension/manifest.json',
  '/node_modules/chrono-node/package.json', '/node_modules/electron-updater/package.json',
];
for (const f of required) if (!inAsar.has(f)) fail(`app.asar is missing ${f}`);
console.log(`✓ app.asar has all ${required.length} required files`);

for (const f of ['index.js', 'store.js']) if (!fs.existsSync(path.join(resources, 'mcp', f))) fail(`resources/mcp/${f} missing`);
console.log('✓ Claude server is in resources/mcp');

const exe = fs.readdirSync(unpacked).find((f) => (process.platform === 'win32' ? /^slate\.exe$/i : /^slate$/).test(f));
if (!exe) fail('app executable not found');

const dataDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'slate-check-'));
const proc = spawn(path.join(unpacked, exe), [path.join(resources, 'mcp', 'index.js')], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SLATE_DATA_DIR: dataDir },
  stdio: ['pipe', 'pipe', 'inherit'],
});
const timer = setTimeout(() => { proc.kill(); fail('Claude server did not answer within 20s'); }, 20000);
let out = '';
proc.stdout.on('data', (d) => {
  out += d;
  const lines = out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } });
  const list = lines.find((m) => m && m.id === 2);
  const add = lines.find((m) => m && m.id === 3);
  if (!list || !add) return;
  clearTimeout(timer);
  proc.kill();
  const tools = list.result.tools.map((t) => t.name);
  if (!tools.includes('list_tasks') || !tools.includes('add_task')) fail(`unexpected tools: ${tools}`);
  if (add.result.isError) fail(`add_task failed: ${add.result.content[0].text}`);
  console.log(`✓ Claude server runs through ${exe} (${tools.length} tools, add_task works)`);
});
const send = (m) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } } });
send({ method: 'notifications/initialized' });
send({ id: 2, method: 'tools/list' });
send({ id: 3, method: 'tools/call', params: { name: 'add_task', arguments: { tasks: [{ title: 'build check' }] } } });
