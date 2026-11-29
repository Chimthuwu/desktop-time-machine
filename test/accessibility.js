/** Regression checks: static accessibility invariants and the shell's alert region. */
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

function sourceFiles(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.(html|js)$/.test(entry.name)) found.push(full);
  }
  return found;
}

function staticChecks() {
  const shell = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
  const untitled = [];
  for (const file of sourceFiles(path.join(ROOT, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(/<iframe\b[^>]*>/g)) {
      if (!/\btitle=/.test(match[0])) untitled.push(path.relative(ROOT, file));
    }
  }
  assert('every iframe in src has a title', untitled.length === 0, untitled.join(', '));
  assert('startup failure overlay is an alert region',
    /setAttribute\('role', 'alert'\)/.test(shell) && /aria-live="assertive"/.test(shell));

  const win98 = fs.readFileSync(path.join(ROOT, 'src/skins/windows98/desktop.html'), 'utf8');
  const requiredLabels = [
    'Recipient', 'Sender', 'Screen area', 'Read-ahead optimization',
    'Low memory allocation', 'Reserved memory in kilobytes',
    'MS-DOS command', 'Folder address', 'Web address', 'Screen saver wait in minutes'
  ];
  const missing = requiredLabels.filter((label) => !win98.includes(`aria-label="${label}"`));
  assert('Win98 unpaired controls have accessible names', missing.length === 0, missing.join(', '));

  const focusGaps = [];
  const focusedFiles = sourceFiles(path.join(ROOT, 'src')).filter((file) =>
    file === path.join(ROOT, 'src', 'index.html') ||
    (path.basename(file) === 'desktop.html' && path.basename(path.dirname(file)) !== 'shared'));
  for (const file of focusedFiles) {
    const lower = fs.readFileSync(file, 'utf8').toLowerCase();
    let styleStart = lower.indexOf('<style');
    let styleIndex = 0;
    while (styleStart !== -1) {
      const contentStart = lower.indexOf('>', styleStart) + 1;
      const styleEnd = lower.indexOf('</style>', contentStart);
      if (contentStart === 0 || styleEnd === -1) break;
      styleIndex++;
      const css = lower.slice(contentStart, styleEnd).replaceAll(' ', '');
      const suppressesOutline = css.includes('outline:none') || css.includes('outline:0');
      const visibleReplacement = css.includes(':focus-visible') && css.includes('outline:2pxsolidcurrentcolor');
      if (suppressesOutline && !visibleReplacement) {
        focusGaps.push(`${path.relative(ROOT, file)} style ${styleIndex}`);
      }
      styleStart = lower.indexOf('<style', styleEnd + 8);
    }
  }
  assert('every stylesheet suppressing default outlines has a visible focus-visible replacement',
    focusGaps.length === 0, focusGaps.join(', '));

  const nameGaps = controlNameGaps();
  assert('every control in every skin has an accessible name',
    nameGaps.length === 0, nameGaps.slice(0, 20).join(', '));
}

/** Every desktop.html for the registered skins, as {name, html}. */
function skinDocuments() {
  const dir = path.join(ROOT, 'src/skins');
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(dir, entry.name, 'desktop.html');
    if (fs.existsSync(file)) out.push({ name: path.relative(ROOT, file), html: fs.readFileSync(file, 'utf8') });
  }
  return out;
}

/**
 * Accessible names for every control in every skin, via a text scan.
 *
 * Most skin controls are generated from JS template strings, so a DOM parse of
 * the source would miss them; scanning the raw text catches all of them.
 * Buttons need visible text or an aria-label/title; inputs and selects need an
 * aria-label, a for-linked label or a wrapping label.
 */
function controlNameGaps() {
  const gaps = [];
  for (const { name, html } of skinDocuments()) {
    for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const attrs = m[1];
      const text = m[2].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
      const named = /\baria-label\s*=/.test(attrs) || /\baria-labelledby\s*=/.test(attrs) || /\btitle\s*=/.test(attrs);
      if (!named && text === '') gaps.push(`${name} button`);
    }
    for (const m of html.matchAll(/<(input|select)\b([^>]*)>/g)) {
      const tag = m[1];
      const attrs = m[2];
      const at = m.index;
      if (/\baria-label\s*=/.test(attrs) || /\baria-labelledby\s*=/.test(attrs)) continue;
      const idMatch = attrs.match(/\bid\s*=\s*["']([^"']+)["']/);
      if (idMatch && new RegExp('for\\s*=\\s*["\']' + idMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '["\']').test(html)) continue;
      const before = html.slice(0, at);
      if (before.lastIndexOf('<label') > before.lastIndexOf('</label>')) continue;
      gaps.push(`${name} ${tag}`);
    }
  }
  return gaps;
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


    const viewportTitle = await win.webContents.executeJavaScript(
      `document.querySelector('#skin-viewport')?.getAttribute('title') || ''`);
    assert('skin viewport exposes an accessible title', !!viewportTitle, viewportTitle);

    const alert = await win.webContents.executeJavaScript(`(() => {
      window.showStartupFailure('accessibility regression check');
      const overlay = document.getElementById('dtmStartupFailure');
      const detail = document.getElementById('dtmStartupFailureDetail');
      const result = {
        role: overlay && overlay.getAttribute('role'),
        live: detail && detail.getAttribute('aria-live'),
        message: detail && detail.textContent
      };
      if (overlay) overlay.remove();
      return result;
    })()`);
    assert('startup failure announces via role=alert', alert.role === 'alert', JSON.stringify(alert));
    assert('startup failure detail is an assertive live region', alert.live === 'assertive', JSON.stringify(alert));
    assert('startup failure detail carries the message', alert.message === 'accessibility regression check', JSON.stringify(alert));
  } catch (error) {
    assert('accessibility suite runs without exception', false, error && error.stack ? error.stack : String(error));
  } finally {
    const summary = { passed: results.passed, failed: results.failed, tests: results.tests };
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = results.failed ? 1 : 0;
    app.exit(results.failed ? 1 : 0);
  }
});
