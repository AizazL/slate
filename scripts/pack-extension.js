// Builds two things from extension/:
//  - dist-mcp/          the tool server shipped inside the app (resources/mcp)
//  - dist-extension/Slate.mcpb   the Claude Desktop extension: a small loader that
//    runs the app's server, plus a bundled copy of the server as a fallback.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'dist-extension');
const stage = path.join(outDir, 'stage');
const out = path.join(outDir, 'Slate.mcpb');
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(root, from), to); };

// 1. Server for the app
const mcp = path.join(root, 'dist-mcp');
fs.rmSync(mcp, { recursive: true, force: true });
copy('extension/server/index.js', path.join(mcp, 'index.js'));
copy('shared/store.js', path.join(mcp, 'store.js'));

// 2. Extension
fs.rmSync(outDir, { recursive: true, force: true });
copy('extension/manifest.json', path.join(stage, 'manifest.json'));
copy('assets/icon.png', path.join(stage, 'icon.png'));
copy('extension/loader/index.js', path.join(stage, 'server', 'index.js'));
copy('extension/server/index.js', path.join(stage, 'server', 'bundled', 'index.js'));
copy('shared/store.js', path.join(stage, 'server', 'bundled', 'store.js'));

const bin = path.join(root, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
const run = (...args) => execFileSync(process.execPath, [bin, ...args], { stdio: process.env.CI ? 'inherit' : 'pipe', cwd: root });
run('validate', path.join(stage, 'manifest.json'));
run('pack', stage, out);
// The staged folder is kept: tests run the extension from it exactly as Claude would.
console.log(`Built ${path.relative(root, out)} and dist-mcp/`);
