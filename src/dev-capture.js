// Test helper, loaded only when SLATE_CAPTURE is set: runs optional JS in the main
// window (SLATE_CAPTURE_JS) or the quick-add box (SLATE_CAPTURE_QUICK), saves a
// screenshot to SLATE_CAPTURE, and quits.
'use strict';
const fs = require('fs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = ({ win, showQuickAdd, quickWin, quit }) => {
  win.webContents.once('did-finish-load', async () => {
    await wait(900);
    if (process.env.SLATE_CAPTURE_JS) {
      await win.webContents.executeJavaScript(process.env.SLATE_CAPTURE_JS);
      await wait(Number(process.env.SLATE_CAPTURE_WAIT || 700));
    }
    let target = win;
    if (process.env.SLATE_CAPTURE_QUICK) {
      showQuickAdd();
      await wait(400);
      await quickWin().webContents.executeJavaScript(process.env.SLATE_CAPTURE_QUICK);
      await wait(600);
      target = quickWin();
    }
    const img = await target.webContents.capturePage();
    fs.writeFileSync(process.env.SLATE_CAPTURE, img.toPNG());
    quit();
  });
};
