#!/usr/bin/env node
// Slate's MCP tool server (stdio, zero dependencies). Claude Desktop runs it through
// the Slate extension (extension/loader.js); it reads and writes the same tasks.json
// as the app. Shipped in the app as resources/mcp and inside the extension as a fallback.
'use strict';

const fs = require('fs');
const path = require('path');

// Packaged next to store.js; in the repo it lives in shared/.
let store;
let lists;
try { store = require('./store'); lists = require('./lists'); } catch (_) {
  store = require('../shared/store');
  lists = require('../shared/lists');
}

const SERVER_INFO = { name: 'slate', version: '1.6.1' };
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

const STATUS_HELP = 'want (not started), progress (in progress), finished, or dropped (didn\'t finish)';
const RATING_HELP = 'loved, liked, or meh ("not for me"); null clears it';

function itemView(i, listName) {
  const out = { id: i.id, title: i.title, list: listName, status: i.status };
  if (i.rating) out.rating = i.rating;
  if (i.notes) out.notes = i.notes;
  return out;
}

function requireList(name) {
  const list = lists.findList(name);
  if (!list) throw new Error(`No list matches "${name}". Lists: ${lists.lists().map((l) => l.name).join(', ')}.`);
  return list;
}

const LIST_TOOLS = [
  {
    name: 'list_lists',
    description: 'Show the user\'s Slate lists (things to watch, play, read, and any lists they made), with how many items are still open in each.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_items',
    description: 'Show the items on one Slate list, or on all lists. In-progress first, then not started (newest first), then finished.',
    inputSchema: {
      type: 'object',
      properties: {
        list: { type: 'string', description: 'List name, e.g. "Watch". Omit for all lists.' },
        status: { type: 'string', enum: ['want', 'progress', 'finished', 'dropped'], description: 'Only items with this status.' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_to_list',
    description: 'Add things to one of the user\'s Slate lists (e.g. a show to Watch, a game to Play, a book to Read). Items already on any list are skipped and reported unless allow_duplicates is true.',
    inputSchema: {
      type: 'object',
      properties: {
        list: { type: 'string', description: 'List name, e.g. "Watch".' },
        items: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              status: { type: 'string', enum: ['want', 'progress', 'finished', 'dropped'], description: `Default want. ${STATUS_HELP}.` },
              rating: { type: 'string', enum: ['loved', 'liked', 'meh'] },
              notes: { type: 'string' },
            },
            required: ['title'],
          },
        },
        allow_duplicates: { type: 'boolean' },
      },
      required: ['list', 'items'],
    },
  },
  {
    name: 'update_item',
    description: 'Change an item on a Slate list: status, rating, notes, title, or move it to another list.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item id from list_items.' },
        status: { type: 'string', enum: ['want', 'progress', 'finished', 'dropped'], description: STATUS_HELP },
        rating: { type: ['string', 'null'], enum: ['loved', 'liked', 'meh', null], description: RATING_HELP },
        notes: { type: 'string' },
        title: { type: 'string' },
        move_to_list: { type: 'string', description: 'Name of the list to move it to.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_items',
    description: 'Permanently remove items from Slate lists. To record that the user finished or gave up on something, use update_item instead.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1 } }, required: ['ids'] },
    annotations: { destructiveHint: true },
  },
  {
    name: 'create_list',
    description: 'Make a new Slate list, e.g. "Restaurants" or "Gift ideas".',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'rename_list',
    description: 'Rename a Slate list.',
    inputSchema: { type: 'object', properties: { list: { type: 'string' }, new_name: { type: 'string' } }, required: ['list', 'new_name'] },
  },
  {
    name: 'delete_list',
    description: 'Delete a Slate list and everything on it. Only when the user clearly asks.',
    inputSchema: { type: 'object', properties: { list: { type: 'string' } }, required: ['list'] },
    annotations: { destructiveHint: true },
  },
];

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
    description: 'Add one or more tasks to the user\'s Slate to-do list. For shows, games, books or anything else they want to keep a list of, use add_to_list instead.',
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
].concat(LIST_TOOLS);

function callTool(name, args = {}) {
  const nameOf = (id) => (lists.lists().find((l) => l.id === id) || {}).name || '';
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
    case 'list_lists':
      return { lists: lists.lists().map((l) => ({ name: l.name, open: l.open, total: l.total })) };
    case 'list_items': {
      const list = args.list ? requireList(args.list) : null;
      let found = lists.items(list && list.id);
      if (args.status) found = found.filter((i) => i.status === args.status);
      return { items: found.map((i) => itemView(i, nameOf(i.listId))) };
    }
    case 'add_to_list': {
      const list = requireList(args.list);
      const added = [];
      const skipped = [];
      for (const it of args.items || []) {
        const dup = !args.allow_duplicates && lists.findDuplicate(it.title);
        if (dup) { skipped.push({ title: it.title, already_on: dup.listName, status: dup.item.status }); continue; }
        added.push(itemView(lists.addItem({ listId: list.id, title: it.title, status: it.status, rating: it.rating || null, notes: it.notes }), list.name));
      }
      return skipped.length ? { added, skipped_duplicates: skipped } : { added };
    }
    case 'update_item': {
      const patch = {};
      for (const k of ['status', 'rating', 'notes', 'title']) if (args[k] !== undefined) patch[k] = args[k];
      if (args.move_to_list) patch.listId = requireList(args.move_to_list).id;
      const item = lists.updateItem(args.id, patch);
      return { updated: itemView(item, nameOf(item.listId)) };
    }
    case 'delete_items':
      return { deleted: (args.ids || []).map((id) => lists.removeItem(id).title) };
    case 'create_list':
      return { created: lists.createList(args.name).name };
    case 'rename_list': {
      const list = requireList(args.list);
      return { renamed: { from: list.name, to: lists.renameList(list.id, args.new_name).name } };
    }
    case 'delete_list': {
      const gone = lists.deleteList(requireList(args.list).id);
      return { deleted: gone.list.name, items_removed: gone.items.length };
    }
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
          instructions: 'These tools manage the user\'s Slate desktop app: a to-do list (tasks with priorities and reminders) and lists of things to watch, play, read and so on (items with a status and rating). Look things up with list_tasks / list_items before changing them.',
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
