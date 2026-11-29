/**
 * Regression check for electron/main/webview-security.js.
 *
 * Remote <webview> guests (the in-app browser and Discord) must stay sandboxed:
 * http(s) only, no inherited preload or Node access, no popups. A second check
 * covers the main window's navigation guard in window-manager.js. Both live in
 * the main process, so they can be exercised with lightweight event emitters —
 * no real guest page or network access is needed.
 */
const { app } = require('electron');
app.commandLine.appendSwitch('mute-audio');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { hardenWebviews, isAllowedWebUrl } = require('../electron/main/webview-security');

const ROOT = path.resolve(__dirname, '..');
const results = { passed: 0, failed: 0, tests: [] };
function assert(name, condition, detail) {
  if (condition) {
    results.passed++;
    results.tests.push({ name, status: 'PASS' });
  } else {
    results.failed++;
    results.tests.push({ name, status: 'FAIL', detail });
  }
}
function cancelableEvent() {
  let prevented = false;
  return {
    get prevented() { return prevented; },
    preventDefault() { prevented = true; }
  };
}
function guestPreferences() {
  return {
    preload: 'C:/leak/preload.js',
    preloadURL: 'file:///C:/leak/preload.js',
    nodeIntegration: true,
    nodeIntegrationInSubFrames: true,
    contextIsolation: false,
    sandbox: false,
    webSecurity: false,
    allowRunningInsecureContent: true,
    webviewTag: true
  };
}

app.whenReady().then(() => {
  // URL policy used by both the attach guard and the navigation/redirect guards.
  assert('https guest URL accepted', isAllowedWebUrl('https://example.com/page') === true);
  assert('http guest URL accepted', isAllowedWebUrl('http://example.com/') === true);
  assert('javascript: guest URL rejected', isAllowedWebUrl('javascript:alert(1)') === false);
  assert('file: guest URL rejected', isAllowedWebUrl('file:///C:/Windows/win.ini') === false);
  assert('data: guest URL rejected', isAllowedWebUrl('data:text/html,<h1>x</h1>') === false);
  assert('about:blank guest URL rejected', isAllowedWebUrl('about:blank') === false);
  assert('non-string guest URL rejected', isAllowedWebUrl(undefined) === false && isAllowedWebUrl(null) === false);

  const contents = new EventEmitter();
  let openHandler = null;
  const guest = new EventEmitter();
  guest.setWindowOpenHandler = (handler) => { openHandler = handler; };
  hardenWebviews(contents);

  let event = cancelableEvent();
  let preferences = guestPreferences();
  let params = { src: 'javascript:alert(1)', allowpopups: true };
  contents.emit('will-attach-webview', event, preferences, params);
  assert('non-http(s) webview attachment is cancelled', event.prevented === true);
  assert('rejected guest is cancelled before its preferences are touched', 'preload' in preferences);

  event = cancelableEvent();
  preferences = guestPreferences();
  params = { src: 'https://example.com/', allowpopups: true };
  contents.emit('will-attach-webview', event, preferences, params);
  assert('https webview attachment is allowed', event.prevented === false);
  assert('guest preload is removed', !('preload' in preferences) && !('preloadURL' in preferences));
  assert('guest Node integration is disabled',
    preferences.nodeIntegration === false && preferences.nodeIntegrationInSubFrames === false);
  assert('guest is sandboxed with context isolation and webSecurity',
    preferences.sandbox === true && preferences.contextIsolation === true && preferences.webSecurity === true);
  assert('guest cannot run insecure content or nest webviews',
    preferences.allowRunningInsecureContent === false && preferences.webviewTag === false);
  assert('guest popups are disabled', params.allowpopups === false);

  contents.emit('did-attach-webview', {}, guest);
  assert('guest window.open is denied',
    typeof openHandler === 'function' && openHandler({ url: 'https://example.com/' }).action === 'deny');

  event = cancelableEvent();
  guest.emit('will-navigate', event, 'file:///C:/Windows/win.ini');
  assert('guest navigation to file: is cancelled', event.prevented === true);
  event = cancelableEvent();
  guest.emit('will-navigate', event, 'https://example.com/next');
  assert('guest navigation to https: is allowed', event.prevented === false);
  event = cancelableEvent();
  guest.emit('will-redirect', event, 'javascript:alert(1)');
  assert('guest redirect to javascript: is cancelled', event.prevented === true);
  event = cancelableEvent();
  guest.emit('before-input-event', event, { type: 'keyDown', key: 'F5' });
  assert('F5 inside a focused guest is intercepted for the app fullscreen toggle', event.prevented === true);

  const manager = fs.readFileSync(path.join(ROOT, 'electron/main/window-manager.js'), 'utf8');
  assert('main window denies window.open', /setWindowOpenHandler[\s\S]{0,160}action: 'deny'/.test(manager));
  assert('main window will-navigate requires an app-local file URL',
    /parsed\.protocol !== 'file:'/.test(manager) && /resolved\.startsWith\(appRoot \+ path\.sep\)/.test(manager));

  console.log('=== WEBVIEW HARDENING TEST RESULTS ===');
  console.log(JSON.stringify(results, null, 2));
  app.exit(results.failed ? 1 : 0);
}).catch((error) => {
  console.error('[webview-hardening] unexpected error:', error);
  app.exit(1);
});
