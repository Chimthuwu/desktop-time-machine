/** Regression check: Mac OS X Safari webview rect sync is event-driven.
 *
 * The skin used to post dtm:safari-sync every 120 ms while Safari was active.
 * Navigation/tab messages from the shell and pointer drags/resizes now drive
 * the sync directly; a 1 s beat remains only as a safety net. This suite
 * checks the cadence, the event triggers and the timer cleanup.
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
  const src = fs.readFileSync(path.join(ROOT, 'src/skins/macosx/apps.js'), 'utf8');
  assert('the Safari fallback beat runs at 1 s', /setInterval\(syncSafariWeb, 1000\)/.test(src));
  assert('shell url/title/tab messages trigger a sync',
    /window\.addEventListener\('message'[\s\S]{0,500}dtm:safari-url[\s\S]{0,500}scheduleSafariSync\(\)/.test(src));
  assert('pointer moves over a Safari window trigger a sync',
    /document\.addEventListener\('pointermove', safariSyncOnMove, true\)/.test(src));
  assert('the geometry listener is removed with the last Safari',
    /removeEventListener\('pointermove', safariSyncOnMove, true\)/.test(src));
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  const win = new BrowserWindow({ show: false, width: 1024, height: 768, webPreferences: {
    preload: path.join(ROOT, 'electron/preload/index.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true
  } });

  try {
    staticChecks();
    await win.loadFile(path.join(ROOT, 'src/index.html'));
    await win.webContents.executeJavaScript(`localStorage.setItem('dtm_active_skin', 'macosx')`);
    await win.webContents.reload();
    await wait(2200);

    // Count rect syncs posted from the skin iframe to the shell.
    await win.webContents.executeJavaScript(`(() => {
      window.__syncTimes = [];
      window.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'dtm:safari-sync') window.__syncTimes.push(Date.now());
      });
      const w = document.getElementById('skin-viewport').contentWindow;
      window.__ivMs = new Map();
      const oi = w.setInterval.bind(w), oc = w.clearInterval.bind(w);
      w.setInterval = function (fn, ms, ...a) { const id = oi(fn, ms, ...a); window.__ivMs.set(id, ms); return id; };
      w.clearInterval = function (id) { window.__ivMs.delete(id); return oc(id); };
      return true;
    })()`);
    const countBeats = () => win.webContents.executeJavaScript(
      '[...window.__ivMs.values()].filter((m) => m === 1000).length');

    const opened = await win.webContents.executeJavaScript(`(() => {
      const w = document.getElementById('skin-viewport').contentWindow;
      if (typeof w.openApp !== 'function') return { opened: false };
      w.openApp('safari');
      const safari = w.document.querySelector('.window[data-app="safari"]');
      if (!safari) return { opened: false };
      safari.querySelector('.safari-url').value = 'https://example.com/';
      safari.querySelector('.safari-go').click();
      return { opened: true };
    })()`);
    assert('Safari window opens and activates', opened.opened === true, JSON.stringify(opened));

    await wait(250);
    const immediate = await win.webContents.executeJavaScript('window.__syncTimes.length');
    assert('activation posts an immediate rect sync', immediate >= 1, `syncs: ${immediate}`);
    assert('activation starts one 1 s fallback timer', await countBeats() === 1,
      `1 s intervals: ${await countBeats()}`);

    // Idle: only the low-frequency safety net should fire. Let the webview's
    // navigation/title messages finish first — those legitimately trigger syncs.
    await wait(2500);
    await win.webContents.executeJavaScript('window.__syncTimes.length = 0');
    await wait(1300);
    const beats = await win.webContents.executeJavaScript('window.__syncTimes.length');
    assert('idle cadence is low frequency (1-2 beats in 1.3 s)', beats >= 1 && beats <= 2,
      `syncs in 1.3 s: ${beats}`);

    // A shell tab update must trigger a sync straight away.
    await win.webContents.executeJavaScript('window.__syncTimes.length = 0');
    await win.webContents.executeJavaScript(
      `document.getElementById('skin-viewport').contentWindow.postMessage({ type: 'dtm:safari-tabs', tabs: [], windowId: 'probe' }, '*')`);
    await wait(250);
    const afterMessage = await win.webContents.executeJavaScript('window.__syncTimes.length');
    assert('a shell tab message triggers a sync', afterMessage >= 1, `syncs: ${afterMessage}`);

    // Pointer movement inside the Safari window (drag/resize) also syncs.
    await win.webContents.executeJavaScript('window.__syncTimes.length = 0');
    await win.webContents.executeJavaScript(`(() => {
      const w = document.getElementById('skin-viewport').contentWindow;
      const safari = w.document.querySelector('.window[data-app="safari"]');
      safari.dispatchEvent(new w.Event('pointermove', { bubbles: true }));
      return true;
    })()`);
    await wait(250);
    const afterMove = await win.webContents.executeJavaScript('window.__syncTimes.length');
    assert('a pointer move over Safari triggers a sync', afterMove >= 1, `syncs: ${afterMove}`);

    await win.webContents.executeJavaScript(
      `document.getElementById('skin-viewport').contentWindow.closeActiveWindow()`);
    await wait(300);
    assert('closing the last Safari clears the fallback timer', await countBeats() === 0,
      `1 s intervals after close: ${await countBeats()}`);
  } catch (error) {
    assert('Safari sync suite runs without exception', false, error && error.stack ? error.stack : String(error));
  } finally {
    const summary = { passed: results.passed, failed: results.failed, tests: results.tests };
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = results.failed ? 1 : 0;
    app.exit(results.failed ? 1 : 0);
  }
});
