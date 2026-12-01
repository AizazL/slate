'use strict';
// The app and Claude's tool server write the same tasks.json from separate
// processes. Several processes adding at the same instant must not lose tasks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WRITERS = 6;
const EACH = 25;

test(`${WRITERS} processes adding ${EACH} tasks at once lose nothing`, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slate-race-'));
  const startAt = Date.now() + 400; // everyone starts together
  const script = `
    const store = require(${JSON.stringify(path.join(__dirname, '..', 'shared', 'store'))});
    while (Date.now() < ${startAt}) {}
    for (let i = 0; i < ${EACH}; i++) store.add({ title: 'w' + process.argv[1] + '-' + i });
  `;
  await Promise.all(Array.from({ length: WRITERS }, (_, w) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['-e', script, String(w)], { env: { ...process.env, SLATE_DATA_DIR: dir }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(err || `writer exited ${code}`))));
  })));
  process.env.SLATE_DATA_DIR = dir;
  const tasks = JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8')).tasks;
  assert.equal(tasks.length, WRITERS * EACH, `lost ${WRITERS * EACH - tasks.length} of ${WRITERS * EACH} tasks`);
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length, 'duplicate ids');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.lock') || f.endsWith('.tmp')), [], 'left lock or temp files behind');
});
