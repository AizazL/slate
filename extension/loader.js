#!/usr/bin/env node
// Slate — Claude Desktop extension entry point (packed as server/index.js in Slate.mcpb).
//
// This file is all the extension does: find the Slate app on this computer and run
// the tool server that ships inside it, so Claude always uses the server from the
// Slate version you have installed and the extension never needs updating.
// If Slate can't be found, it falls back to the copy bundled with the extension.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

function dataDir() {
  if (process.env.SLATE_DATA_DIR) return process.env.SLATE_DATA_DIR;
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Slate');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Slate');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Slate');
}

function candidates() {
  const list = [];
  // Slate writes this on every launch, wherever it's installed.
  try {
    const pointer = JSON.parse(fs.readFileSync(path.join(dataDir(), 'install.json'), 'utf8'));
    if (pointer && typeof pointer.server === 'string') list.push(['installed', pointer.server]);
  } catch (_) {}
  // Default per-user install location, in case Slate hasn't run since installing.
  if (process.platform === 'win32' && !process.env.SLATE_DATA_DIR) {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    list.push(['installed', path.join(local, 'Programs', 'slate', 'resources', 'mcp', 'index.js')]);
  }
  list.push(['bundled', path.join(__dirname, 'bundled', 'index.js')]);
  return list;
}

function start() {
  for (const [from, file] of candidates()) {
    if (!fs.existsSync(file)) continue;
    process.env.SLATE_SERVER_FROM = from;
    require(file); // the server starts reading MCP messages from stdin
    return;
  }
  process.stderr.write('Slate: no tool server found. Is the Slate app installed?\n');
  process.exit(1);
}

start();
