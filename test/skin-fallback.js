/** Regression check: the stale active-skin fallback in SkinManager.init().
 *
 * A remembered `localStorage.dtm_active_skin` that no longer names a loadable
 * skin (removed, renamed, or never registered) must not strand the user: the
 * manager falls back to Windows 95 and rewrites the stored value. This suite
 * sets a bogus id, re-inits the real manager and asserts the fallback, then
 * checks a valid id is still honoured.
 */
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
  const win = new BrowserWindow({ show: false, width: 1024, height: 768, webPreferences: {
    preload: path.join(ROOT, 'electron/preload/index.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true
  } });

  try {
    await win.loadFile(path.join(ROOT, 'src/index.html'));
    await wait(1500);

    // A bogus remembered skin must fall back to windows95.
    const bogus = await win.webContents.executeJavaScript(`(async () => {
      localStorage.setItem('dtm_active_skin', 'totally-not-a-skin');
      await window.dtmSkinManager.init();
      return {
        active: window.dtmSkinManager.activeSkinId,
        stored: localStorage.getItem('dtm_active_skin'),
        current: window.dtmSkinManager.getCurrentSkin() && window.dtmSkinManager.getCurrentSkin().id
      };
    })()`);
    assert('stale remembered skin falls back to windows95', bogus.active === 'windows95', JSON.stringify(bogus));
    assert('stored skin id is rewritten to the fallback', bogus.stored === 'windows95', JSON.stringify(bogus));
    assert('current skin resolves to the fallback', bogus.current === 'windows95', JSON.stringify(bogus));

    // A valid remembered skin is still honoured.
    const valid = await win.webContents.executeJavaScript(`(async () => {
      localStorage.setItem('dtm_active_skin', 'windows98');
      await window.dtmSkinManager.init();
      return { active: window.dtmSkinManager.activeSkinId, stored: localStorage.getItem('dtm_active_skin') };
    })()`);
    assert('valid remembered skin is kept', valid.active === 'windows98', JSON.stringify(valid));
    assert('valid stored skin id is unchanged', valid.stored === 'windows98', JSON.stringify(valid));
  } catch (error) {
    assert('skin fallback suite runs without exception', false, error && error.stack ? error.stack : String(error));
  } finally {
    const summary = { passed: results.passed, failed: results.failed, tests: results.tests };
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = results.failed ? 1 : 0;
    app.exit(results.failed ? 1 : 0);
  }
});
