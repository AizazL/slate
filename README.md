# Slate

A calm, dark, minimal to-do list for Windows that Claude can read and update.

- **One page.** A list, a box to add things, and that's it.
- **Type naturally.** "Call mom tomorrow 6pm" sets the reminder for you. Add `!1`, `!2` or `!3` for priority.
- **Add from anywhere** with Ctrl+Shift+Space.
- **Priorities.** High, medium, low, shown as a colored ring. The list sorts itself.
- **Reminders.** Windows notifications with Snooze and Done buttons. Slate lives in the tray, so reminders fire even when the window is closed.
- **Cross things off.** Click the circle. Undo if you slip.
- **Talk to Claude.** One click connects Slate to Claude Desktop, so Claude can see your list, add tasks, set reminders and check things off. Slate shows what Claude changed, with Undo.

Everything is stored locally in `%APPDATA%\Slate\tasks.json`, with a daily backup alongside it. No account and no cloud.

## Install

Download the latest build from [Releases](../../releases):

- `Slate-Setup-x.y.z.exe`: one-click installer (recommended, updates itself)
- `Slate-x.y.z-win.zip`: unzip anywhere and run `Slate.exe` (no automatic updates)

Windows SmartScreen may warn the first time, because the app isn't code-signed. Click **More info → Run anyway**.

## Updates

The installed app checks GitHub Releases on launch and every few hours, downloads new versions in the background, and shows a small **Restart** pill when one is ready. If you ignore it, the update installs the next time you quit. Your tasks live in `%APPDATA%\Slate` and are never touched by updates. You can also check manually in **⋯ → Check for updates**.

## Connect to Claude

1. Open Slate, click **⋯** in the top right, then **Connect to Claude**.
2. Quit Claude Desktop completely (right-click its tray icon → **Quit**) and open it again.
3. In Claude, try:
   - "What's on my to-do list?"
   - "Add 'renew passport' as high priority and remind me Friday at 10am"
   - "I finished the groceries and the dentist call, cross them off"

Slate adds itself to Claude Desktop's `claude_desktop_config.json` (other settings are left as they are, and the original is saved next to it as `claude_desktop_config.json.before-slate`). Claude then runs Slate's tool server through `Slate.exe` itself, so there's nothing else to install, and the Claude connection updates whenever Slate does. Changes Claude makes show up in Slate live, with Undo.

Claude tools: `list_tasks`, `add_task`, `update_task`, `complete_tasks`, `delete_tasks`, `clear_completed`.

## Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl` + `Shift` + `Space` | Add a task from anywhere |
| `Ctrl` + `N` | New task |
| `Enter` | Add task / save edit |
| `!1` `!2` `!3` in a title | Set high / medium / low priority |
| `Esc` | Close |

## Develop

```bash
npm install
npm start                 # run the app
npm run pack:extension    # stage the Claude server (dist-mcp/) and build dist-extension/Slate.mcpb
npm test                  # store + Claude extension tests
npm run dist              # build the Windows installer (run on Windows)
```

### Releasing

Bump `version` in `package.json`, add a `## <version>` section to `CHANGELOG.md`, and push to `main`. That's it.

Every push runs the tests and builds the app on Windows (GitHub Actions). When `main` has a version that hasn't been released yet, the workflow also publishes GitHub Release `v<version>` with the installer, `latest.yml`, the blockmap, the zip and auto-generated notes. Every installed copy of Slate picks it up and updates itself. If the tests fail, nothing ships.

Project layout:

```
src/main.js          Electron main process: window, tray, reminders, file watching
src/preload.js       Safe bridge to the UI
src/renderer/        The one-page UI (vanilla HTML/CSS/JS)
shared/store.js      The tasks.json store, shared by the app and the extension
extension/           Claude tool server (MCP, zero dependencies); also packable as a .mcpb
test/                Tests run in CI before every release
scripts/check-build.js  Checks the built app (and its Claude server) before publishing
```

## License

MIT
