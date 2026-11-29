/** Mutation bursts should coalesce without delaying explicit refreshes. */
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('mute-audio');
const path = require('path');
const fs = require('fs');
const { registerIpcHandlers } = require('../electron/main/ipc-handlers');

const ROOT = path.resolve(__dirname, '..');
const results = { passed: 0, failed: 0, tests: [] };
function assert(name, condition, detail) {
  if (condition) { results.passed++; results.tests.push({ name, status: 'PASS' }); }
  else { results.failed++; results.tests.push({ name, status: 'FAIL', detail }); }
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  const win = new BrowserWindow({ show: false, width: 1024, height: 768, webPreferences: {
    preload: path.join(ROOT, 'electron/preload/index.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true
  } });
  try {
    await win.loadFile(path.join(ROOT, 'src/index.html'));
    await new Promise((resolve) => setTimeout(resolve, 1800));

    const registry = fs.readFileSync(path.join(ROOT, 'src/components/WindowTracking/window-registry.js'), 'utf8');
    assert('mutation scheduler coalesces calls while a collect is pending',
      /function scheduleCollect\(\) \{\s*if \(collectScheduled\) return;/.test(registry));
    assert('shell and skin mutation observers use the scheduler',
      (registry.match(/new MutationObserver\(function \(\) \{ scheduleCollect\(\); \}\)/g) || []).length === 2);

    const burst = await win.webContents.executeJavaScript(`(() => {
      const layer = document.getElementById('shell-app-layer');
      const before = window.dtmWindows.collectCount();
      for (let i = 0; i < 12; i++) {
        const node = document.createElement('div');
        node.textContent = 'window registry probe ' + i;
        node.dataset.windowRegistryProbe = 'true';
        layer.appendChild(node);
      }
      const beforeBeat = window.dtmWindows.collectCount();
      document.querySelectorAll('#shell-app-layer [data-window-registry-probe]').forEach((node) => node.remove());
      return { before, beforeBeat };
    })()`);
    assert('synchronous mutation burst defers collection', burst.beforeBeat === burst.before, burst);

    const direct = await win.webContents.executeJavaScript(`(() => {
      const before = window.dtmWindows.collectCount();
      window.dtmWindows.refresh();
      return window.dtmWindows.collectCount() - before;
    })()`);
    assert('explicit refresh still collects synchronously', direct === 1, String(direct));
  } catch (error) {
    assert('window registry suite runs without exception', false, error && error.stack ? error.stack : String(error));
  } finally {
    console.log(JSON.stringify(results, null, 2));
    win.close();
    app.exit(results.failed ? 1 : 0);
  }
});
