/** Regression check: per-window document listeners must not leak on close.
 *
 * The Windows Media Player shell window registers a document-level `pointerdown`
 * dismiss handler per window (setMenu). If closeWindow does not remove it, every
 * open/close cycle leaves one behind. This suite patches the document listener
 * bookkeeping in the live page, cycles the media player window and asserts the
 * net listener count returns to zero.
 */
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('mute-audio');
const fs = require('fs');
const path = require('path');
const { registerIpcHandlers } = require('../electron/main/ipc-handlers');

const ROOT = path.resolve(__dirname, '..');
const results = { passed: 0, failed: 0, tests: [] };
function assert(name, condition, detail) {
  if (condition) { results.passed++; results.tests.push({ name, status: 'PASS' }); }
  else { results.failed++; results.tests.push({ name, status: 'FAIL', detail }); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function staticChecks() {
  const shell = fs.readFileSync(path.join(ROOT, 'src/components/ShellApps/shell-apps.js'), 'utf8');
  assert('setMenu stores its dismiss handler on the entry',
    /entry\.menuDismiss = \(e\) =>/.test(shell));
  assert('closeWindow removes the stored dismiss handler',
    /removeEventListener\('pointerdown', entry\.menuDismiss\)/.test(shell));
  assert('shell-apps control listener gates on event.source',
    /const trusted = event\.source === window \|\| \(frame && event\.source === frame\.contentWindow\)/.test(shell));

  const index = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
  assert('index.html switcher listener gates on event.source',
    /event\.source === window \|\| \(viewport && event\.source === viewport\.contentWindow\)/.test(index));

  const framework = fs.readFileSync(path.join(ROOT, 'src/components/SharedApps/app-framework.js'), 'utf8');
  assert('app-framework open-app listener gates on event.source',
    /event\.source !== window && event\.source !== window\.parent/.test(framework));
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  const win = new BrowserWindow({ show: false, width: 1024, height: 768, webPreferences: {
    preload: path.join(ROOT, 'electron/preload/index.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true
  } });

  try {
    staticChecks();
    await win.loadFile(path.join(ROOT, 'src/index.html'));
    await wait(1500);

    // Count document pointerdown listeners added after this point.
    await win.webContents.executeJavaScript(`(() => {
      window.__pdNet = 0;
      const origAdd = document.addEventListener.bind(document);
      const origRemove = document.removeEventListener.bind(document);
      document.addEventListener = function (type, fn, opts) {
        if (type === 'pointerdown') window.__pdNet++;
        return origAdd(type, fn, opts);
      };
      document.removeEventListener = function (type, fn, opts) {
        if (type === 'pointerdown') window.__pdNet--;
        return origRemove(type, fn, opts);
      };
      return window.__pdNet;
    })()`);

    // One cycle: opening the player must register exactly one dismiss handler.
    await win.webContents.executeJavaScript(`window.dtmShellApps.open('mediaplayer')`);
    await wait(300);
    const whileOpen = await win.webContents.executeJavaScript(`window.__pdNet`);
    assert('opening the media player adds its dismiss handler', whileOpen >= 1, String(whileOpen));

    // Cycles: the count must return to the open-cycle baseline every close.
    const cycles = 3;
    for (let i = 0; i < cycles; i++) {
      await win.webContents.executeJavaScript(`window.dtmShellApps.close('mediaplayer')`);
      await wait(150);
      const afterClose = await win.webContents.executeJavaScript(`window.__pdNet`);
      if (afterClose !== 0) {
        assert(`media player cycle ${i + 1} leaves no dismiss handler behind`, false,
          `net pointerdown listeners after close: ${afterClose}`);
        break;
      }
      await win.webContents.executeJavaScript(`window.dtmShellApps.open('mediaplayer')`);
      await wait(150);
    }
    const finalCount = await win.webContents.executeJavaScript(`window.__pdNet`);
    await win.webContents.executeJavaScript(`window.dtmShellApps.close('mediaplayer')`).catch(() => {});
    const afterAll = await win.webContents.executeJavaScript(`window.__pdNet`);
    assert(`${cycles} open/close cycles leave no dismiss handlers behind`, afterAll === 0,
      `net pointerdown listeners after final close: ${afterAll} (last open count ${finalCount})`);

    // --- postMessage source gating (shell + switcher) ---
    // A foreign frame must not be able to drive the shell; the skin iframe must.
    await win.webContents.executeJavaScript(`(() => {
      const f = document.createElement('iframe');
      f.id = '__foreignFrame';
      document.body.appendChild(f);
      window.__foreignWin = f.contentWindow;
      return !!window.__foreignWin;
    })()`);
    const foreignReady = await win.webContents.executeJavaScript(`!!window.__foreignWin`);
    assert('foreign frame created for source test', foreignReady === true);

    await win.webContents.executeJavaScript(`window.dtmShellApps.open('mediaplayer')`);
    await wait(200);
    // Foreign source asks to close it -> must be ignored.
    await win.webContents.executeJavaScript(`window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'dtm:webapp-close', app: 'mediaplayer' }, source: window.__foreignWin }))`);
    await wait(100);
    const afterForeignClose = await win.webContents.executeJavaScript(`window.dtmShellApps.isOpen('mediaplayer')`);
    assert('foreign source cannot close a shell window', afterForeignClose === true, String(afterForeignClose));

    // Skin iframe source asks to close it -> must be accepted.
    await win.webContents.executeJavaScript(`(() => {
      const viewport = document.getElementById('skin-viewport');
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'dtm:webapp-close', app: 'mediaplayer' }, source: viewport.contentWindow }));
    })()`);
    await wait(200);
    const afterTrustedClose = await win.webContents.executeJavaScript(`window.dtmShellApps.isOpen('mediaplayer')`);
    assert('skin iframe source can close a shell window', afterTrustedClose === false, String(afterTrustedClose));

    // index.html era-switcher guard.
    await win.webContents.executeJavaScript(`window.dtmSwitcherUI.close()`);
    await win.webContents.executeJavaScript(`window.dispatchEvent(new MessageEvent('message', {
      data: 'dtm:open-switcher', source: window.__foreignWin }))`);
    await wait(100);
    const switcherAfterForeign = await win.webContents.executeJavaScript(`window.dtmSwitcherUI.isOpen`);
    assert('foreign source cannot open the era switcher', switcherAfterForeign === false, String(switcherAfterForeign));

    await win.webContents.executeJavaScript(`(() => {
      const viewport = document.getElementById('skin-viewport');
      window.dispatchEvent(new MessageEvent('message', {
        data: 'dtm:open-switcher', source: viewport.contentWindow }));
    })()`);
    await wait(100);
    const switcherAfterTrusted = await win.webContents.executeJavaScript(`window.dtmSwitcherUI.isOpen`);
    assert('skin iframe source can open the era switcher', switcherAfterTrusted === true, String(switcherAfterTrusted));
    await win.webContents.executeJavaScript(`window.dtmSwitcherUI.close()`);
  } catch (error) {
    assert('shell listener suite runs without exception', false, error && error.stack ? error.stack : String(error));
  } finally {
    const summary = { passed: results.passed, failed: results.failed, tests: results.tests };
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = results.failed ? 1 : 0;
    app.exit(results.failed ? 1 : 0);
  }
});
