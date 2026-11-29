/** Regression checks: Windows 98 folders open in its own Explorer, and Command Prompt here opens MS-DOS Prompt. */
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('mute-audio');
const path = require('path');
const fs = require('fs');
const os = require('os');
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
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dtm-w98-'));
  const folder = path.join(work, 'Cartoons');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'toon.txt'), 'x');

  try {
    await win.loadFile(path.join(ROOT, 'src/index.html'));
    await win.webContents.executeJavaScript(`localStorage.setItem('dtm_active_skin', 'windows98')`);
    await win.webContents.reload();
    await wait(2200);

    const hooks = await win.webContents.executeJavaScript(`(() => {
      const w = document.getElementById('skin-viewport').contentWindow;
      return { folder: typeof w.dtmOpenFolder, prompt: typeof w.dtmOpenCommandPrompt };
    })()`);
    assert('Windows 98 exposes the folder and Command Prompt hooks', hooks.folder === 'function' && hooks.prompt === 'function', JSON.stringify(hooks));

    // Double-clicking a folder opens the skin's own Explorer at that folder.
    // The first fs.list can take over a second on a cold start (attrib.exe
    // spawn), so poll for the address instead of sleeping a fixed 900 ms.
    const explorer = await win.webContents.executeJavaScript(`(async () => {
      const w = document.getElementById('skin-viewport').contentWindow;
      w.dtmOpenFolder(${JSON.stringify(folder)});
      let addrVal = '';
      // A cold attrib.exe spawn can take well over a second; poll generously
      // instead of assuming the first listing is fast.
      const addrSel = '.window[data-app="explorer"] #exp-path, .window[data-app="explorer"] [data-exp="path"]';
      for (let i = 0; i < 50 && !addrVal; i++) {
        await new Promise((r) => setTimeout(r, 400));
        const a = w.document.querySelector(addrSel);
        addrVal = a ? a.value : '';
      }
      const win = w.document.querySelector('.window[data-app="explorer"]:last-of-type') || w.document.querySelector('.window[data-app="explorer"]');
      const addr = w.document.querySelector(addrSel);
      const grid = w.document.querySelector(addrSel) ? w.document.querySelector('.window[data-app="explorer"] .explorer-grid') : null;
      return { exists: !!win, addr: addr ? addr.value : null, items: w.document.querySelectorAll('.explorer-item').length, gridText: grid ? grid.textContent.slice(0, 120) : '' };
    })()`);
    assert('folder opens an in-skin Explorer window', explorer.exists === true, JSON.stringify(explorer));
    assert('the Explorer shows the folder path', typeof explorer.addr === 'string' && explorer.addr.toLowerCase().includes('cartoons'), JSON.stringify(explorer));

    // Command Prompt here opens the MS-DOS Prompt in that folder.
    const dos = await win.webContents.executeJavaScript(`(async () => {
      const w = document.getElementById('skin-viewport').contentWindow;
      w.dtmOpenCommandPrompt(${JSON.stringify(folder)});
      await new Promise((r) => setTimeout(r, 700));
      const win = w.document.querySelector('.window[data-app="msdos"]');
      const input = w.document.querySelector('#termInput');
      const prompt = w.document.querySelector('#termPrompt');
      return { exists: !!win, hasInput: !!input, prompt: prompt ? prompt.textContent : null };
    })()`);
    assert('Command Prompt here opens the MS-DOS Prompt window', dos.exists === true, JSON.stringify(dos));
    assert('MS-DOS Prompt has a command line', dos.hasInput === true, JSON.stringify(dos));
    assert('MS-DOS Prompt starts in the chosen folder', typeof dos.prompt === 'string' && dos.prompt.toLowerCase().includes('cartoons'), JSON.stringify(dos));

    // A stalled fs.list must not leave the grid on "Reading directory..." for
    // ever: after the bounded timeout it shows an error and a Retry button.
    const stalled = await win.webContents.executeJavaScript(`(async () => {
      const w = document.getElementById('skin-viewport').contentWindow;
      const engine = window.dtmEngine;
      // engine.fs is a getter that builds a fresh object on every read, so
      // patching engine.fs.list directly would be a no-op. Override the getter
      // on the instance; deleting it restores the prototype getter.
      const stuckFs = Object.assign({}, engine.fs, { list: () => new Promise(() => {}) });
      Object.defineProperty(engine, 'fs', { value: stuckFs, configurable: true });
      // openApp() restores an already-open Explorer instead of re-running
      // setupExplorer, so drive that window's address bar directly.
      let wins0 = w.document.querySelectorAll('.window[data-app="explorer"]');
      let targetWin = wins0[wins0.length - 1];
      if (!targetWin) {
        w.openApp('explorer');
        wins0 = w.document.querySelectorAll('.window[data-app="explorer"]');
        targetWin = wins0[wins0.length - 1];
      }
      const go = targetWin && (targetWin.querySelector('#exp-go') || targetWin.querySelector('[data-exp="go"]'));
      if (go) go.click(); else w.openApp('explorer');
      await new Promise((r) => setTimeout(r, 15800)); // just past the 15 s timeout
      const wins = w.document.querySelectorAll('.window[data-app="explorer"]');
      const last = wins[wins.length - 1];
      const grid = last ? last.querySelector('.explorer-grid') : null;
      const retry = last ? Array.from(last.querySelectorAll('button')).find((b) => b.textContent === 'Retry') : null;
      const status = last ? last.querySelector('#exp-status, [data-exp="status"]') : null;
      const out = {
        gridText: grid ? grid.textContent : '',
        hasRetry: !!retry,
        status: status ? status.textContent : ''
      };
      delete engine.fs; // restore the prototype getter before the next check
      return out;
    })()`);
    assert('a stalled fs.list shows an error instead of a spinner', /Error:/.test(stalled.gridText), JSON.stringify(stalled));
    assert('a stalled fs.list offers a Retry button', stalled.hasRetry === true, JSON.stringify(stalled));

    // Clicking Retry once the filesystem responds clears the error.
    const recovered = await win.webContents.executeJavaScript(`(async () => {
      const w = document.getElementById('skin-viewport').contentWindow;
      const wins = w.document.querySelectorAll('.window[data-app="explorer"]');
      const last = wins[wins.length - 1];
      const retry = Array.from(last.querySelectorAll('button')).find((b) => b.textContent === 'Retry');
      if (retry) retry.click();
      await new Promise((r) => setTimeout(r, 1600));
      const grid = last.querySelector('.explorer-grid');
      return { gridText: grid ? grid.textContent : '' };
    })()`);
    assert('Retry reloads the directory once the filesystem responds', !/Error:/.test(recovered.gridText), JSON.stringify(recovered));
  } catch (error) {
    assert('win98 folder and prompt suite runs without exception', false, error && error.stack ? error.stack : String(error));
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) {}
    console.log(JSON.stringify({ passed: results.passed, failed: results.failed, tests: results.tests }, null, 2));
    process.exitCode = results.failed ? 1 : 0;
    app.exit(results.failed ? 1 : 0);
  }
});
