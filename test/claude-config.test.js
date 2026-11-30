'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cc = require('../shared/claude-config');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slate-cc-')), 'claude_desktop_config.json');
const spec = { command: 'C:\\Slate\\Slate.exe', args: ['C:\\Slate\\resources\\mcp\\index.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };

test('creates the file when Claude has none yet', () => {
  const f = tmp();
  cc.writeEntry(f, 'slate', spec);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { mcpServers: { slate: spec } });
  assert.ok(!fs.existsSync(`${f}.before-slate`));
});

test('keeps every other setting and server, and backs up once', () => {
  const f = tmp();
  const original = { mcpServers: { other: { command: 'npx', args: ['x'] } }, globalShortcut: 'Ctrl+Space', theme: 'dark' };
  fs.writeFileSync(f, JSON.stringify(original));
  cc.writeEntry(f, 'slate', spec);
  cc.writeEntry(f, 'slate', { ...spec, args: ['moved'] });
  const now = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual(now.mcpServers.other, original.mcpServers.other);
  assert.equal(now.globalShortcut, 'Ctrl+Space');
  assert.equal(now.theme, 'dark');
  assert.deepEqual(now.mcpServers.slate.args, ['moved']);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.before-slate`, 'utf8')), original, 'backup is the untouched original');
  assert.ok(cc.hasEntry(f, 'slate'));
});

test('refuses to touch an invalid file', () => {
  const f = tmp();
  fs.writeFileSync(f, '{ "mcpServers": { broken');
  assert.throws(() => cc.writeEntry(f, 'slate', spec), /isn’t valid JSON/);
  assert.equal(fs.readFileSync(f, 'utf8'), '{ "mcpServers": { broken');
  assert.equal(cc.hasEntry(f, 'slate'), false);
});

test('handles an empty file and a malformed mcpServers value', () => {
  const f = tmp();
  fs.writeFileSync(f, '');
  cc.writeEntry(f, 'slate', spec);
  assert.ok(cc.hasEntry(f, 'slate'));
  fs.writeFileSync(f, JSON.stringify({ mcpServers: [] }));
  cc.writeEntry(f, 'slate', spec);
  assert.deepEqual(cc.getEntry(f, 'slate'), spec);
});

test('removeEntry removes only Slate’s entry', () => {
  const f = tmp();
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { other: { command: 'x' }, slate: spec }, theme: 'dark' }));
  assert.equal(cc.removeEntry(f, 'slate'), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { mcpServers: { other: { command: 'x' } }, theme: 'dark' });
  assert.equal(cc.removeEntry(f, 'slate'), false, 'no-op when absent');
  assert.equal(cc.removeEntry(f + '.missing', 'slate'), false, 'no-op when file missing');
});
