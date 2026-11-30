#!/usr/bin/env node
// Slate's MCP tool server (stdio, zero dependencies). Claude Desktop runs it through
// the Slate extension (extension/loader.js); it reads and writes the same tasks.json
// as the app. Shipped in the app as resources/mcp and inside the extension as a fallback.
'use strict';

const fs = require('fs');
const path = require('path');

// Packaged next to store.js; in the repo it lives in shared/.
let store;
try { store = require('./store'); } catch (_) { store = require('../shared/store'); }

const SERVER_INFO = { name: 'slate', version: '1.3.1' };
const PRIORITY_ENUM = store.PRIORITIES;

// Lets the app show "Connected": written each time Claude starts the server.
function heartbeat(client) {
  try {
    fs.mkdirSync(store.dataDir(), { recursive: true });
    fs.writeFileSync(path.join(store.dataDir(), 'extension.json'), JSON.stringify({
      version: SERVER_INFO.version,
      from: process.env.SLATE_SERVER_FROM || 'direct',
      client: client || null,
      lastSeen: new Date().toISOString(),
    }, null, 2));
  } catch (_) {}
}

function localNow() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return {
    iso: `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    readable: d.toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
  };
}

function fmtWhen(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function view(t) {
  const out = { id: t.id, title: t.title, priority: t.priority, done: t.done };
  if (t.notes) out.notes = t.notes;
  if (t.remindAt) {
    out.remind_at = t.remindAt;
    out.remind_at_local = fmtWhen(t.remindAt);
    if (!t.done && new Date(t.remindAt) < new Date()) out.overdue = true;
  }
  if (t.done && t.doneAt) out.completed_at_local = fmtWhen(t.doneAt);
  return out;
}

const WHEN_HELP = 'ISO 8601 date-time. Without a UTC offset it is read as the user\'s local time (e.g. "2026-12-01T09:00"). Call list_tasks first if you need the current date/time.';

const TOOLS = [
  {
    name: 'list_tasks',
    description: 'Show the user\'s to-do list from the Slate app, sorted by priority. Also returns the current local date/time so you can schedule reminders correctly.',
    inputSchema: {
      type: 'object',
      properties: { include_completed: { type: 'boolean', description: 'Include crossed-off tasks. Default false.' } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_task',
    description: 'Add one or more tasks to the user\'s Slate to-do list.',
    inputSchema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short, action-oriented title.' },
              priority: { type: 'string', enum: PRIORITY_ENUM, description: 'Default "none".' },
              remind_at: { type: 'string', description: `When to show a reminder notification. ${WHEN_HELP}` },
              notes: { type: 'string', description: 'Optional extra detail.' },
            },
            required: ['title'],
          },
        },
      },
      required: ['tasks'],
    },
  },
  {
    name: 'update_task',
    description: 'Change a task: rename it, change priority, set or clear its reminder, edit notes, or mark it done/undone.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Task id from list_tasks.' },
        title: { type: 'string' },
        priority: { type: 'string', enum: PRIORITY_ENUM },
        remind_at: { type: ['string', 'null'], description: `New reminder time, or null to clear it. ${WHEN_HELP}` },
        notes: { type: 'string' },
        done: { type: 'boolean' },
      },
      required: ['id'],
    },
  },
  {
    name: 'complete_tasks',
    description: 'Cross off one or more tasks.',
    inputSchema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1 } },
      required: ['ids'],
    },
  },
  {
    name: 'delete_tasks',
    description: 'Permanently delete one or more tasks. Prefer complete_tasks when the user finished something.',
    inputSchema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1 } },
      required: ['ids'],
    },
    annotations: { destructiveHint: true },
  },
  {
    name: 'clear_completed',
    description: 'Delete all crossed-off tasks.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { destructiveHint: true },
  },
];

function callTool(name, args = {}) {
  switch (name) {
    case 'list_tasks': {
      const tasks = store.list({ includeCompleted: !!args.include_completed });
      const open = tasks.filter((t) => !t.done).length;
      return { now: localNow(), open_count: open, tasks: tasks.map(view) };
    }
    case 'add_task': {
      const items = Array.isArray(args.tasks) ? args.tasks : [args];
      const added = items.map((t) => store.add({ title: t.title, notes: t.notes, priority: t.priority, remindAt: t.remind_at }));
      return { added: added.map(view) };
    }
    case 'update_task': {
      const patch = {};
      if (args.title !== undefined) patch.title = args.title;
      if (args.notes !== undefined) patch.notes = args.notes;
      if (args.priority !== undefined) patch.priority = args.priority;
      if (args.remind_at !== undefined) patch.remindAt = args.remind_at;
      if (args.done !== undefined) patch.done = args.done;
      return { updated: view(store.update(args.id, patch)) };
    }
    case 'complete_tasks':
      return { completed: (args.ids || []).map((id) => view(store.update(id, { done: true }))) };
    case 'delete_tasks':
      return { deleted: (args.ids || []).map((id) => view(store.remove(id))) };
    case 'clear_completed':
      return { deleted_count: store.clearCompleted() };
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    let result;
    switch (method) {
      case 'initialize':
        heartbeat(params && params.clientInfo && params.clientInfo.name);
        result = {
          protocolVersion: (params && params.protocolVersion) || '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: 'These tools manage the user\'s personal to-do list in the Slate desktop app. Use list_tasks to see it before making changes that reference existing tasks.',
        };
        break;
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = { tools: TOOLS };
        break;
      case 'tools/call': {
        try {
          const data = callTool(params.name, params.arguments || {});
          result = { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
        } catch (e) {
          result = { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true };
        }
        break;
      }
      default:
        if (!isRequest) return; // notifications (e.g. notifications/initialized)
        return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
    if (isRequest) send({ jsonrpc: '2.0', id, result });
  } catch (e) {
    if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (_) {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    if (Array.isArray(msg)) msg.forEach(handle); else handle(msg);
  }
});
process.stdin.on('end', () => process.exit(0));
