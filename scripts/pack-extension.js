// Builds dist-extension/Slate.mcpb (the one-click Claude Desktop extension).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const stage = path.join(root, 'dist-extension', 'stage');
const out = path.join(root, 'dist-extension', 'Slate.mcpb');

fs.rmSync(path.join(root, 'dist-extension'), { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'server'), { recursive: true });

fs.copyFileSync(path.join(root, 'extension', 'manifest.json'), path.join(stage, 'manifest.json'));
fs.copyFileSync(path.join(root, 'assets', 'icon.png'), path.join(stage, 'icon.png'));
fs.copyFileSync(path.join(root, 'extension', 'server', 'index.js'), path.join(stage, 'server', 'index.js'));
fs.copyFileSync(path.join(root, 'shared', 'store.js'), path.join(stage, 'server', 'store.js'));

const manifestVersion = require(path.join(root, 'extension', 'manifest.json')).version;
const serverSrc = fs.readFileSync(path.join(root, 'extension', 'server', 'index.js'), 'utf8');
if (!serverSrc.includes(`version: '${manifestVersion}'`)) {
  throw new Error(`extension/server/index.js SERVER_INFO.version must match manifest version ${manifestVersion}`);
}

const bin = path.join(root, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
const run = (...args) => execFileSync(process.execPath, [bin, ...args], { stdio: 'inherit', cwd: root });
run('validate', path.join(stage, 'manifest.json'));
run('pack', stage, out);
fs.rmSync(stage, { recursive: true, force: true });
console.log(`\nBuilt ${path.relative(root, out)}`);

// The same server, staged for the app itself: Slate runs it from resources/mcp
// when it connects to Claude Desktop (see "Claude connection" in src/main.js).
const mcp = path.join(root, 'dist-mcp');
fs.rmSync(mcp, { recursive: true, force: true });
fs.mkdirSync(mcp, { recursive: true });
fs.copyFileSync(path.join(root, 'extension', 'server', 'index.js'), path.join(mcp, 'index.js'));
fs.copyFileSync(path.join(root, 'shared', 'store.js'), path.join(mcp, 'store.js'));
console.log('Staged dist-mcp/');
