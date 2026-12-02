# Slate

A calm, dark, minimal to-do list for Windows that Claude can read and update, plus lists of things to watch, play and read.

![Slate: the To do list and a Watch list](docs/screenshot.png)

- **Two tabs.** To do, and Lists. A box to add things, and that's it.
- **Type naturally.** "Call mom tomorrow 6pm" sets the reminder for you. Add `!1`, `!2` or `!3` for priority.
- **Add from anywhere** with Ctrl+Shift+Space.
- **Priorities.** High, medium, low, shown as a colored ring. The list sorts itself.
- **Reminders.** Windows notifications you can snooze (10 min, 1 hour, tomorrow) or mark done. Slate lives in the tray, so reminders fire even when the window is closed; ones missed while your PC was off are grouped into one notification.
- **Cross things off.** Click the circle. Undo if you slip.
- **Lists.** Watch, Play, Read, or your own. Items go from Want to In progress to Finished, with a rating and notes. Type `#watch` in any add box to send something there.
- **Talk to Claude.** A one-time drag-and-drop connects Slate to Claude Desktop, so Claude can see your list, add tasks, set reminders and check things off. Slate shows what Claude changed, with Undo.

Everything is stored locally in `%APPDATA%\Slate\tasks.json`, with a daily backup alongside it. No account and no cloud.

## Install

Download `Slate-Setup-x.y.z.exe` from [Releases](../../releases) and run it. Slate installs for your user account (no admin needed) and updates itself from then on.

Windows SmartScreen may warn the first time, because the app isn't code-signed. Click **More info → Run anyway**.

## Updates

The installed app checks GitHub Releases on launch and every few hours, downloads new versions in the background, and shows a small **Restart** pill when one is ready. If you ignore it, the update installs the next time you quit. Your tasks live in `%APPDATA%\Slate` and are never touched by updates. You can also check manually in **⋯ → Check for updates**.

## Connect to Claude

1. Open Slate, click **⋯** in the top right, then **Connect to Claude**. File Explorer opens with `Slate.mcpb` selected.
2. In Claude Desktop, open **Settings → Desktop app → Extensions** and drag `Slate.mcpb` onto that page, then click **Install**.
3. Slate shows **Connected** as soon as Claude starts the extension. In Claude, try:
   - "What's on my to-do list?"
   - "Add 'renew passport' as high priority and remind me Friday at 10am"
   - "I finished the groceries and the dentist call, cross them off"
   - "Add Severance to my watch list"

You only do this once. `Slate.mcpb` is a [desktop extension](https://claude.com/docs/connectors/building/mcpb), Claude's supported way to add a local tool server. It's a small loader: it finds your installed Slate (through `%APPDATA%\Slate\install.json`) and runs the tool server that ships inside it, so Claude always uses the server from your current version of Slate and the extension never needs reinstalling. If Slate can't be found, it uses a copy bundled with the extension.

Claude tools: `list_tasks`, `add_task`, `update_task`, `complete_tasks`, `delete_tasks`, `clear_completed`, and for lists `list_lists`, `list_items`, `add_to_list`, `update_item`, `delete_items`, `create_list`, `rename_list`, `delete_list`. Changes Claude makes show up in Slate live, with Undo.

Slate's tools work in Claude Desktop chat. Claude on the web and on your phone can't reach local tools; that would need the list to live online.

## Keyboard

| Keys | Action |
| --- | --- |
| `Ctrl` + `Shift` + `Space` | Add a task from anywhere |
| `Ctrl` + `N` | New task |
| `Enter` | Add task / save edit |
| `!1` `!2` `!3` in a title | Set high / medium / low priority |
| `#watch` (any list name) in a title | Add to that list instead |
| `Esc` | Close |

## Develop

```bash
npm install
npm start                 # run the app
npm run pack:extension    # build dist-mcp/ (server for the app) and dist-extension/Slate.mcpb
npm run lint              # ESLint
npm test                  # packs the extension, then runs all tests
npm run test:ui           # clicks through the real window (needs a display)
npm run dist              # build the Windows installer (run on Windows)
```

### How it's put together

- `shared/`: the data layer, used by both the app and Claude's server. `store.js` keeps one JSON file with atomic writes, a cross-process lock, a daily backup and recovery from a damaged file. `parse.js` reads dates, `!1` priorities and `#list` from typed text. `lists.js` handles lists and items, and `reminders.js` decides which reminders to show.
- `mcp/server.js`: the tool server Claude talks to (MCP over stdio, no dependencies). It ships inside the app, and `extension/loader.js` (the Slate.mcpb that is dragged into Claude) runs the installed copy, so the extension never needs updating.
- `src/`: the Electron main process. `main.js` covers windows, tray, quick add and IPC; `sync.js` watches the file and works out what Claude changed; `notifications.js`, `updates.js` and `settings.js` do what their names say.
- `src/renderer/`: plain HTML, CSS and scripts, no framework. The window is sandboxed and reaches the main process only through `preload.js`.
- `test/`: unit tests with `node:test`; `scripts/ui-test.js` drives the real window; `scripts/check-build.js` checks the built app before every release.

### Releasing

Bump `version` in `package.json`, add a `## <version>` section to `CHANGELOG.md`, and push to `main`. That's it.

Every push runs the tests and builds the app on Windows (GitHub Actions). When `main` has a version that hasn't been released yet, the workflow also publishes GitHub Release `v<version>` with the installer, `latest.yml`, the blockmap and auto-generated notes. Every installed copy of Slate picks it up and updates itself. If the tests fail, nothing ships.

Project layout:

```
src/main.js            Electron main process: window, tray, reminders, updates, file watching
src/preload.js         Safe bridge between the UI and the main process
src/renderer/          The one-page UI and the quick-add box (vanilla HTML/CSS/JS)
shared/store.js        The tasks.json store, used by the app and the tool server
shared/parse.js        Reads "call mom tomorrow 6pm !1" into a title, priority and reminder
shared/reminders.js    Which reminders to show (on time vs grouped), snooze times
mcp/server.js          The MCP tool server Claude uses (zero dependencies)
extension/             The Claude Desktop extension: manifest + loader that runs the app's server
scripts/               Extension packing, the UI test, and the pre-release check of the built app
test/                  Tests run in CI before every release
```

## License

MIT
