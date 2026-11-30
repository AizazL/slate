// Safely adds/updates one MCP server entry in Claude Desktop's config file,
// leaving everything else in the file untouched.
'use strict';
const fs = require('fs');

function readConfig(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  if (!raw.trim()) return {};
  try {
    const cfg = JSON.parse(raw);
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) return cfg;
  } catch (_) {}
  throw new Error('Claude’s settings file isn’t valid JSON, so Slate left it alone.');
}

function hasEntry(file, key) {
  try { return !!(readConfig(file).mcpServers || {})[key]; } catch (_) { return false; }
}

function getEntry(file, key) {
  try { return (readConfig(file).mcpServers || {})[key] || null; } catch (_) { return null; }
}

function writeEntry(file, key, spec) {
  const cfg = readConfig(file); // throws on invalid JSON before anything is written
  const backup = `${file}.before-slate`;
  if (fs.existsSync(file) && !fs.existsSync(backup)) fs.copyFileSync(file, backup);
  cfg.mcpServers = cfg.mcpServers && typeof cfg.mcpServers === 'object' && !Array.isArray(cfg.mcpServers) ? cfg.mcpServers : {};
  cfg.mcpServers[key] = spec;
  const tmp = `${file}.slate.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, file);
}

// Removes one entry; leaves the file untouched if the entry isn't there.
function removeEntry(file, key) {
  if (!fs.existsSync(file)) return false;
  const cfg = readConfig(file);
  if (!cfg.mcpServers || !cfg.mcpServers[key]) return false;
  delete cfg.mcpServers[key];
  const tmp = `${file}.slate.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, file);
  return true;
}

module.exports = { readConfig, hasEntry, getEntry, writeEntry, removeEntry };
