// Smoke-tests a built app before it's published:
//  1. the files the app needs are inside app.asar
//  2. the tool server (resources/mcp) and the extension (Slate.mcpb) ship with it
//  3. the packed Claude extension, run like Claude runs it, serves that server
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
  '/package.json', '/src/main.js', '/src/preload.js', '/src/dev-capture.js',
  '/src/settings.js', '/src/sync.js', '/src/notifications.js', '/src/updates.js',
  '/src/renderer/index.html', '/src/renderer/quickadd.html', '/src/renderer/format.js', '/src/renderer/settings.js',
  '/shared/store.js', '/shared/parse.js', '/shared/reminders.js', '/shared/lists.js', '/shared/match.js',
  '/node_modules/chrono-node/package.json', '/node_modules/electron-updater/package.json',
];
for (const f of required) if (!inAsar.has(f)) fail(`app.asar is missing ${f}`);
console.log(`✓ app.asar has all ${required.length} required files`);

for (const f of ['index.js', 'store.js', 'lists.js', 'match.js']) if (!fs.existsSync(path.join(resources, 'mcp', f))) fail(`resources/mcp/${f} missing`);
if (!fs.existsSync(path.join(resources, 'Slate.mcpb'))) fail('resources/Slate.mcpb missing');
console.log('✓ tool server (resources/mcp) and Claude extension (Slate.mcpb) are bundled');

// Run the packed extension the way Claude Desktop does (Node, stdio), pointed at
// this build through install.json, and make sure it serves this build's server.
const loader = path.join(root, 'dist-extension', 'stage', 'server', 'index.js');
if (!fs.existsSync(loader)) fail('dist-extension/stage missing; run npm run pack:extension');
const dataDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'slate-check-'));
fs.writeFileSync(path.join(dataDir, 'install.json'), JSON.stringify({ server: path.join(resources, 'mcp', 'index.js') }));
const proc = spawn(process.execPath, [loader], {
  env: { ...process.env, SLATE_DATA_DIR: dataDir },
  stdio: ['pipe', 'pipe', 'inherit'],
});
const timer = setTimeout(() => { proc.kill(); fail('extension did not answer within 20s'); }, 20000);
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
  const beat = JSON.parse(fs.readFileSync(path.join(dataDir, 'extension.json'), 'utf8'));
  if (beat.from !== 'installed') fail(`extension used its ${beat.from} server instead of the app's`);
  console.log(`✓ Claude extension runs this build's tool server (${tools.length} tools, add_task works)`);
});
const send = (m) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } } });
send({ method: 'notifications/initialized' });
send({ id: 2, method: 'tools/list' });
send({ id: 3, method: 'tools/call', params: { name: 'add_task', arguments: { tasks: [{ title: 'build check' }] } } });
