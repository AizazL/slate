# Changelog

## 1.6.2

- Notices at the bottom of the window (Undo, "How was it?") are now dark like the rest of Slate instead of a bright white bar. The rating question fits on one line, with the item's name underneath.

## 1.6.1

- **See what you're in the middle of.** The Lists page shows what you're currently watching, playing or reading under each list.
- **A little history.** An open item shows when you added it and when you started or finished it.
- Unchecking a finished item by accident no longer erases its rating.
- An empty list tells you how to add to it from the To do box (for example, type `#podcasts`).
- When Claude adds several things to one list, the notice says which list.
- The header no longer shifts by a couple of pixels when switching between To do and a list.

## 1.6.0

- **Lists.** A new **Lists** tab, next to To do, for things to watch, play and read (or any list you make). Items go from *Want* to *In progress* to *Finished*. When you finish one, Slate asks how it was (*Loved*, *Liked*, *Not for me*), and you can add notes like who recommended it.
- **Add to a list from anywhere.** Type `#watch`, `#play` or `#read` (or any list name, even partly) in the add box or the Ctrl+Shift+Space box: "Arcane #watch" goes to Watch instead of your to-dos. If it's already on a list, Slate says so before adding it again.
- **Make your own lists.** Create, rename, reorder and delete lists, with Undo.
- **Claude knows your lists too.** Ask "what's on my watch list?", "add Hades to play", or "I finished Shogun, loved it".
- Fixed: two quick changes in a row (like making a list and then deleting it) could be mistaken for a change made by Claude.

## 1.5.0

- **No more pile of reminders at startup.** Reminders that came due while your PC was asleep or Slate was closed now arrive as one notification ("3 reminders while you were away") instead of one each. Reminders that are on time still show individually.
- **More snooze choices.** Reminders offer *10 min*, *1 hour*, *Tomorrow* (9 AM) and *Done*.
- **Type a reminder time.** The reminder picker takes typed times like "fri 3pm" or "in 2 hours", with a preview, in place of the date-and-time box.
- **Clear about when reminders stop.** Settings warns when *Start with Windows* is off, and the tray's Quit says it pauses reminders.
- Reminders fire on the minute instead of up to 15 seconds late, and the notification no longer adds filler text when a task has no notes.

## 1.4.0

- **Edit tasks in place.** Opening a task now makes its title editable right where it is, instead of showing it a second time in a box below. Press Enter to save, and click anywhere outside the task (or press Esc) to close it.
- **No more lost changes when Slate and Claude save at the same moment.** Saves now take turns, so simultaneous changes can't overwrite each other.
- **Up-to-date and secure.** Slate now runs on Electron 45 (from 38, which no longer received security fixes), and dependency updates are tracked automatically.
- The zip download is gone: the installer is the only download, since it's the version that updates itself and shows reminder notifications.

## 1.3.4

- **Tasks stay put while you edit them.** Changing a task's priority or reminder no longer moves it while its editor is open. When you close the editor (click the task, press Esc, or open another one), the list re-sorts and the task slides to its new place. Changes Claude makes while you're editing wait the same way.

## 1.3.3

- Smoother circles. Task rings are now drawn as vector shapes, so they no longer look jagged on 100%-scaled Windows displays.
- Better spacing between the date, the task count and the add box.

## 1.3.2

- **Fixed:** after opening a task, clicking *Delete* or a priority looked like it did nothing until you clicked somewhere else. Both now take effect immediately.
- Every release now runs an automated test that clicks through the real window the way a mouse does.

## 1.3.1

- Clean-up release, no new features. Removes code left over from earlier ways of connecting to Claude, merges duplicated helpers, and stops a needless second redraw after every change you make.

## 1.3.0

- **A more reliable Claude connection.** *Connect to Claude* now uses a Claude desktop extension, Claude's supported way to add local tools: Slate shows you the file, you drag it onto Claude's Extensions page once, and Slate tells you the moment Claude is connected. This replaces 1.2.1's approach of editing Claude's settings file, which Claude doesn't always read (or keeps) on Windows. Slate removes the entry it added there.
- **The extension never needs updating.** It runs the tool server that ships inside your installed Slate, so Claude picks up improvements with every Slate update.

## 1.2.1

- **Connecting to Claude is one click.** *Connect to Claude* now adds Slate to Claude Desktop directly, so there's no extension file to open (on some PCs Windows didn't know to open it with Claude). Restart Claude Desktop once afterwards.
- The Claude connection now runs from Slate itself and updates with every Slate update. No more separate extension updates.
- Every release is now checked as a built app before it's published, including starting the Claude connection the way Claude Desktop does.

## 1.2.0

- **Type times naturally.** "Call mom tomorrow 6pm" sets a reminder for tomorrow at 6 PM. A preview shows what Slate understood; click × to keep it as plain text.
- **Add a task from anywhere** with Ctrl+Shift+Space.
- **Snooze or finish from the reminder.** Reminder notifications now have *Snooze 10 min* and *Done* buttons, and stay on screen until you act on them. Clicking one opens Slate at that task.
- **See what Claude changed.** When Claude edits your list, Slate shows what happened ("Claude added 'Renew passport'") with an Undo button and highlights the tasks.
- **Claude extension updates.** Settings shows whether the Claude extension is connected and offers an update when a newer one ships with Slate.
- **Safer task file.** Slate keeps a daily backup. If the task file is ever damaged, it's set aside (never overwritten) and your list is restored from the backup.
- Remembers the window's size and position.
- Crossed-off tasks are cleared automatically after 30 days.

## 1.1.1

- Releases are built and published automatically by GitHub Actions.

## 1.1.0

- Automatic updates from GitHub Releases, with a Restart pill when an update is ready.

## 1.0.0

- First release.
