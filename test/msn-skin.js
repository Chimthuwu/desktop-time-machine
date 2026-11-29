/** Regression checks: msnmessenger skin registration and Discord chrome per skin. */
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('mute-audio');
const path = require('path');
const { registerIpcHandlers } = require('../electron/main/ipc-handlers');

const ROOT = path.resolve(__dirname, '..');
const results = { passed: 0, failed: 0, tests: [] };
function assert(name, condition, detail) {
  if (condition) { results.passed++; results.tests.push({ name, status: 'PASS' }); }
  else { results.failed++; results.tests.push({ name, status: 'FAIL', detail }); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  registerIpcHandlers();
  const win = new BrowserWindow({ show: false, width: 1280, height: 840, webPreferences: {
    preload: path.join(ROOT, 'electron/preload/index.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true
  } });

  try {
    await win.loadFile(path.join(ROOT, 'src/index.html'));
    await win.webContents.executeJavaScript(`localStorage.setItem('dtm_active_skin', 'msnmessenger')`);
    await win.webContents.reload();
    await wait(2200);

    const info = await win.webContents.executeJavaScript(`(() => {
      const m = window.dtmSkinManager;
      const s = m && m.skins && m.skins.get ? m.skins.get('msnmessenger') : null;
      return {
        registered: !!s,
        entry: s ? s.entry : null,
        current: m && m.getCurrentSkin ? m.getCurrentSkin().id : null,
        hasShell: !!window.dtmShellApps
      };
    })()`);
    assert('msnmessenger is registered', info.registered, JSON.stringify(info));
    assert('msnmessenger is the active skin', info.current === 'msnmessenger', JSON.stringify(info));
    assert('shell app API is exposed', info.hasShell, JSON.stringify(info));

    // Every clickable div in the MSN skin must be reachable and activatable
    // with the keyboard (contacts, Start menu items and taskbar tasks).
    const keyboard = await win.webContents.executeJavaScript(`(async () => {
      const w = document.getElementById('skin-viewport').contentWindow;
      const doc = w.document;
      const controls = Array.from(doc.querySelectorAll('.contact[data-open], #menu div[data-open]'));
      const attrs = controls.map((el) => ({ role: el.getAttribute('role'), tab: el.tabIndex, text: (el.textContent || '').trim().slice(0, 32) }));
      const seen = [];
      const listener = (event) => {
        if (!event.data) return;
        if (event.data.type === 'dtm:launch-webapp') seen.push('launch:' + event.data.app);
        if (event.data.type === 'dtm:webapp-focus') seen.push('focus:' + event.data.app);
      };
      window.addEventListener('message', listener);
      doc.querySelector('.contact[data-open="browser"]').dispatchEvent(
        new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      doc.querySelector('#menu div[data-open="discord"]').dispatchEvent(
        new w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      // A taskbar task is added dynamically by the shell webapp-state message.
      w.postMessage({ type: 'dtm:webapp-state', app: 'discord', open: true, title: 'Discord' }, '*');
      await new Promise((r) => setTimeout(r, 250));
      const task = doc.querySelector('#running .task');
      if (task) task.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const taskAttrs = task ? { role: task.getAttribute('role'), tab: task.tabIndex, text: task.textContent } : null;
      await new Promise((r) => setTimeout(r, 150));
      window.removeEventListener('message', listener);
      return { count: controls.length, attrs, taskAttrs, seen };
    })()`);
    assert('MSN contacts and menu items are focusable buttons',
      keyboard.count >= 6 && keyboard.attrs.every((a) => a.role === 'button' && a.tab === 0),
      JSON.stringify(keyboard.attrs));
    assert('a taskbar task is a focusable button',
      !!keyboard.taskAttrs && keyboard.taskAttrs.role === 'button' && keyboard.taskAttrs.tab === 0,
      JSON.stringify(keyboard.taskAttrs));
    assert('Enter activates a contact and a task',
      keyboard.seen.includes('launch:browser') && keyboard.seen.includes('focus:discord'),
      JSON.stringify(keyboard.seen));
    assert('Space activates a Start menu item', keyboard.seen.includes('launch:discord'),
      JSON.stringify(keyboard.seen));

    // The probes launched real webapps; close them before the chrome checks.
    await win.webContents.executeJavaScript(`(() => {
      window.dtmShellApps.close('browser');
      window.dtmShellApps.close('discord');
      return true;
    })()`);
    await wait(350);

    // Discord under MSN gets the msn chrome.
    await win.webContents.executeJavaScript(`window.dtmShellApps.open('discord')`);
    await wait(300);
    const msnChrome = await win.webContents.executeJavaScript(`(() => {
      const w = document.querySelector('#shell-app-layer .dtmshell-win');
      return {
        winMsn: !!(w && w.classList.contains('msn')),
        titleMsn: !!(w && w.querySelector('.dtmshell-title.msn'))
      };
    })()`);
    assert('Discord window uses msn chrome under MSN skin', msnChrome.winMsn && msnChrome.titleMsn, JSON.stringify(msnChrome));

    // Switching to Mac OS X must close the MSN-chrome Discord window.
    await win.webContents.executeJavaScript(`window.dtmSkinManager.switchSkin('macosx')`);
    await wait(2500);
    const closedOnMac = await win.webContents.executeJavaScript(`!window.dtmShellApps.isOpen('discord')`);
    assert('Discord window closes when chrome flavour changes to Mac', closedOnMac === true);

    // Reopening under Mac OS X uses Aqua chrome, not msn chrome.
    await win.webContents.executeJavaScript(`window.dtmShellApps.open('discord')`);
    await wait(300);
    const macChrome = await win.webContents.executeJavaScript(`(() => {
      const w = document.querySelector('#shell-app-layer .dtmshell-win');
      return { mac: !!(w && w.classList.contains('mac')), msn: !!(w && w.classList.contains('msn')) };
    })()`);
    assert('Discord window uses Aqua chrome under Mac OS X', macChrome.mac && !macChrome.msn, JSON.stringify(macChrome));
    await win.webContents.executeJavaScript(`window.dtmShellApps.close('discord')`);
  } catch (error) {
    assert('msn skin suite runs without exception', false, error && error.stack ? error.stack : String(error));
  } finally {
    const summary = { passed: results.passed, failed: results.failed, tests: results.tests };
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = results.failed ? 1 : 0;
    app.exit(results.failed ? 1 : 0);
  }
});
