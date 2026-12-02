'use strict';
/* global slate, $, showToast */
/* exported closeSheet, wireSettings */
// The settings sheet: updates, the Claude connection and Start with Windows.
// Loaded before app.js.

// ---------- Updates ----------
let updateState = { status: 'idle' };
function renderUpdate(s) {
  updateState = s || updateState;
  const { status, version, message } = updateState;
  const pill = $('#updatePill');
  pill.hidden = status !== 'ready';
  $('#updatePillText').textContent = `v${version} ready`;

  const text = {
    idle: 'Updates install automatically.',
    checking: 'Checking…',
    current: 'You’re up to date.',
    downloading: `Downloading v${version || ''}${message ? ` · ${message}` : ''}`,
    ready: `v${version} is ready. Restart to finish.`,
    error: message ? `Couldn’t check: ${message}` : 'Couldn’t check for updates.',
  }[status] || '';
  $('#updateStatus').textContent = text;
  const btn = $('#updateBtn');
  btn.textContent = status === 'ready' ? 'Restart now' : 'Check for updates';
  btn.disabled = status === 'checking' || status === 'downloading';
}
async function onUpdateAction() {
  if (updateState.status === 'ready') return slate.installUpdate();
  renderUpdate(await slate.checkUpdate());
}

let claudeState = 'not-connected';
let claudeWaiting = false;
let claudePoll = null;

function renderClaude(c) {
  claudeState = (c && c.status) || 'not-connected';
  if (claudeState === 'connected') {
    if (claudeWaiting) showToast('Connected to Claude. Try asking “what’s on my list?”', null, 7000);
    claudeWaiting = false;
    clearInterval(claudePoll);
  }
  const waiting = claudeWaiting && claudeState !== 'connected';
  $('#claudeSub').textContent = claudeState === 'connected'
    ? 'Connected. Ask Claude things like “what’s on my list?” or “add Arcane to my watch list”.'
    : waiting
      ? 'Three steps, one time only:'
      : 'Lets Claude Desktop see and update your tasks and lists. It takes three quick steps, once.';
  $('#claudeSteps').hidden = !waiting;
  $('#claudeWaiting').hidden = !waiting;
  $('#installClaude').textContent = claudeState === 'connected' ? 'Show extension file' : waiting ? 'Show the file again' : 'Connect to Claude';
  $('#installClaude').classList.toggle('btn-secondary', claudeState === 'connected' || waiting);
}

async function onClaudeButton() {
  try {
    await slate.revealExtension();
  } catch (err) {
    return showToast(err.message, null, 8000);
  }
  if (claudeState === 'connected') return;
  claudeWaiting = true;
  renderClaude({ status: claudeState });
  clearInterval(claudePoll);
  claudePoll = setInterval(async () => renderClaude(await slate.claudeStatus().catch(() => null)), 2000);
}

async function refreshSettings() {
  const s = await slate.getSettings().catch(() => ({}));
  renderClaude(s.claude);
  $('#shortcutRow').hidden = !s.shortcut;
  return s;
}

// Reminders only fire while Slate is running, so say so when it won't start by itself.
function renderLoginSub(on) {
  $('#loginSub').textContent = on
    ? 'Keeps reminders working in the background.'
    : 'Off: reminders won’t fire after a restart until you open Slate.';
  $('#loginSub').classList.toggle('warn', !on);
}

async function openSheet() {
  const s = await refreshSettings();
  $('#loginToggle').checked = !!s.openAtLogin;
  renderLoginSub(!!s.openAtLogin);
  $('#scrim').hidden = false;
  $('#sheet').hidden = false;
}
function closeSheet() {
  $('#scrim').hidden = true;
  $('#sheet').hidden = true;
}

function wireSettings() {
  $('#menuBtn').addEventListener('click', openSheet);
  $('#sheetClose').addEventListener('click', closeSheet);
  $('#scrim').addEventListener('click', closeSheet);
  $('#loginToggle').addEventListener('change', async (e) => {
    e.target.checked = await slate.setOpenAtLogin(e.target.checked);
    renderLoginSub(e.target.checked);
  });
  $('#installClaude').addEventListener('click', onClaudeButton);
  $('#updatePill').addEventListener('click', onUpdateAction);
  $('#updateBtn').addEventListener('click', onUpdateAction);
  slate.onUpdate(renderUpdate);
  refreshSettings();
  window.addEventListener('focus', refreshSettings);
  slate.getUpdate().then(renderUpdate).catch(() => {});
  slate.version().then((v) => ($('#appVersion').textContent = v)).catch(() => {});
}
