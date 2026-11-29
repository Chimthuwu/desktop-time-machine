/**
 * Desktop Time Machine — Shell web apps
 *
 * The browser and Discord need a real browser engine, and Electron's
 * <webview> is only available in the top-level shell document — not inside a
 * skin's iframe. These windows are therefore drawn in the shell, styled as
 * Windows 95 windows (or Mac OS 8 windows when on that skin), and positioned
 * over the skin's desktop area. The skin drives them with postMessage and
 * mirrors their taskbar buttons.
 */
(function () {
  'use strict';

  const layer = document.getElementById('shell-app-layer');
  if (!layer) return;

  const PARTITION = 'persist:dtm-web';
  const APP_CONFIG = {
    browser: { title: 'Internet Explorer 4.0', icon: '🌐', url: 'https://www.google.com/' },
    discord: { title: 'Discord', icon: '💬', url: 'https://discord.com/app' },
    mediaplayer: { title: 'Windows Media Player', icon: '🎬' }
  };

  // Optional "Messenger look" for Discord under the MSN skin. It is a user
  // stylesheet injected into the guest page: it recolours accents only and
  // never touches Discord's DOM. Discord changes its CSS often, so this can
  // stop matching; the toggle turns it off.
  const MSN_STYLE_KEY = 'dtm_msn_discord_style';
  const MSN_DISCORD_CSS = ':root { --brand-experiment: #2a6cc4 !important; --brand-500: #2a6cc4 !important; --text-link: #1f5bb0 !important; }';

  function msnStyleOn() {
    try { return localStorage.getItem(MSN_STYLE_KEY) !== 'off'; } catch (e) { return true; }
  }

  function setMsnStyle(entry, on) {
    if (!entry || !entry.webview) return;
    const wv = entry.webview;
    try {
      if (entry.msnStyleKey) { wv.removeInsertedCSS(entry.msnStyleKey).catch(() => {}); entry.msnStyleKey = null; }
      if (on) wv.insertCSS(MSN_DISCORD_CSS).then((key) => { entry.msnStyleKey = key; }).catch(() => {});
    } catch (e) { /* guest not ready */ }
    try { localStorage.setItem(MSN_STYLE_KEY, on ? 'on' : 'off'); } catch (e) {}
  }

  // Track active skin for styling
  let activeSkinId = 'windows95';

  // Listen for skin changes
  if (window.dtmEngine) {
    window.dtmEngine.on('dtm:skin-changed', (skin) => {
      activeSkinId = skin.id;
      if (skin.id !== 'macosx') Array.from(safariWindows.keys()).forEach(closeSafariWeb);
      // Chrome is fixed when a window is created, so a Discord/browser window
      // whose chrome no longer matches the new skin is closed. Its web session
      // lives in the persistent partition, so reopening it keeps the login.
      Array.from(windows.keys()).forEach((app) => {
        if (app !== 'discord' && app !== 'browser') return;
        const entry = windows.get(app);
        const current = entry.flavor || (entry.isMac ? 'mac' : 'win');
        if (current !== chromeFlavor(app, skin.id)) closeWindow(app);
      });
    });
  }

  // A cold start mounts the remembered skin without emitting dtm:skin-changed,
  // so read the real current skin rather than trusting the initial default.
  function currentSkinId() {
    try {
      const manager = window.dtmEngine && window.dtmEngine.skins;
      const skin = manager && manager.getCurrentSkin ? manager.getCurrentSkin() : null;
      if (skin && skin.id) return skin.id;
    } catch (e) { /* fall back to the tracked id */ }
    return activeSkinId;
  }

  function isMacSkin() {
    const id = currentSkinId();
    return id === 'macos8' || id === 'macosx';
  }

  // Window chrome flavour: 'mac' (Aqua/Platinum), 'msn' (Messenger look, used
  // only by Discord in the MSN skin) or 'win' (Windows furniture).
  function chromeFlavor(app, skinId) {
    const id = skinId || currentSkinId();
    if (id === 'macos8' || id === 'macosx') return 'mac';
    if (id === 'msnmessenger' && app === 'discord') return 'msn';
    return 'win';
  }

  // One live window per app, keyed by app id.
  const windows = new Map();
  let zTop = 900;

  function skinFrame() {
    return document.getElementById('skin-viewport');
  }

  function postToSkin(data) {
    const frame = skinFrame();
    if (!frame || !frame.contentWindow) return;
    try { frame.contentWindow.postMessage(data, '*'); } catch (e) { /* skin not mounted */ }
  }

  // Mac OS X Safari is a real window inside the skin iframe, but <webview>
  // only works in this top-level document. Keep a borderless webview parked
  // over Safari's content area; the skin sends rect updates as the Safari
  // window moves/resizes, so the page appears to render inside Safari itself.
  // Safari windows are keyed by the skin window that owns them. Each has its
  // own wrapper and its own tab webviews so one window can never blank another.
  const safariWindows = new Map();
  let safariTabSeq = 0;

  function safariWindow(windowId) {
    const id = windowId || 'default';
    let entry = safariWindows.get(id);
    if (!entry) {
      entry = { wrapper: null, tabs: new Map(), activeTab: null };
      safariWindows.set(id, entry);
    }
    return entry;
  }

  function postSafari(windowId, data) {
    postToSkin(Object.assign({ windowId: windowId || 'default' }, data));
  }

  function postSafariTabs(windowId, entry) {
    const tabs = Array.from(entry.tabs, ([id, tab]) => ({ id, title: tab.title, url: tab.url, active: id === entry.activeTab }));
    postSafari(windowId, { type: 'dtm:safari-tabs', tabs });
  }

  function showSafariTab(windowId, id) {
    const entry = safariWindow(windowId);
    if (!entry.tabs.has(id)) return;
    entry.activeTab = id;
    entry.tabs.forEach((tab, tabId) => { tab.webview.style.display = tabId === id ? 'flex' : 'none'; });
    const tab = entry.tabs.get(id);
    postSafari(windowId, { type: 'dtm:safari-url', url: tab.url });
    postSafari(windowId, { type: 'dtm:safari-title', title: tab.title });
    postSafariTabs(windowId, entry);
  }

  function makeSafariTab(windowId, url) {
    const entry = safariWindow(windowId);
    const id = 'st' + (++safariTabSeq);
    const webview = document.createElement('webview');
    webview.className = 'dtmshell-web';
    webview.setAttribute('partition', PARTITION);
    webview.setAttribute('useragent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Version/10.1 Safari/605.1.15');
    webview.setAttribute('src', normalizeUrl(url));
    webview.style.display = 'none';
    const tab = { webview, title: 'New Tab', url: normalizeUrl(url) };
    entry.tabs.set(id, tab);
    if (entry.wrapper) entry.wrapper.appendChild(webview);

    webview.addEventListener('did-navigate', (e) => {
      tab.url = e.url;
      if (entry.activeTab === id) postSafari(windowId, { type: 'dtm:safari-url', url: e.url });
      postSafariTabs(windowId, entry);
    });
    webview.addEventListener('did-navigate-in-page', (e) => {
      tab.url = e.url;
      if (entry.activeTab === id) postSafari(windowId, { type: 'dtm:safari-url', url: e.url });
    });
    webview.addEventListener('page-title-updated', (e) => {
      if (!e.title) return;
      tab.title = e.title;
      if (entry.activeTab === id) postSafari(windowId, { type: 'dtm:safari-title', title: e.title });
      postSafariTabs(windowId, entry);
    });
    return id;
  }

  function applySafariRect(windowId, rect) {
    const entry = safariWindow(windowId);
    if (!entry.wrapper || !rect) return;
    const visible = rect.visible !== false &&
      Number.isFinite(rect.width) && rect.width > 0 &&
      Number.isFinite(rect.height) && rect.height > 0;
    entry.wrapper.style.display = visible ? 'flex' : 'none';
    if (!visible) return;
    entry.wrapper.style.left = rect.left + 'px';
    entry.wrapper.style.top = rect.top + 'px';
    entry.wrapper.style.width = rect.width + 'px';
    entry.wrapper.style.height = rect.height + 'px';
  }

  function closeSafariWeb(windowId) {
    const entry = safariWindows.get(windowId || 'default');
    if (!entry) return;
    entry.tabs.forEach((tab) => { try { tab.webview.stop(); } catch (e) {} });
    if (entry.wrapper) entry.wrapper.remove();
    safariWindows.delete(windowId || 'default');
    // Always publish the empty state so the skin removes the last tab.
    postSafari(windowId, { type: 'dtm:safari-tabs', tabs: [] });
  }

  function openSafariWeb(windowId, url, rect, options = {}) {
    const entry = safariWindow(windowId);
    if (!entry.wrapper) {
      entry.wrapper = document.createElement('div');
      entry.wrapper.className = 'dtmshell-safari-web';
      entry.wrapper.dataset.safariWindow = windowId || 'default';
      layer.appendChild(entry.wrapper);
      entry.tabs.forEach((tab) => entry.wrapper.appendChild(tab.webview));
    }
    if (options.newTab || entry.tabs.size === 0) {
      showSafariTab(windowId, makeSafariTab(windowId, url || 'https://www.google.com/'));
    } else if (options.tabId && entry.tabs.has(options.tabId)) {
      const tab = entry.tabs.get(options.tabId);
      try { tab.webview.loadURL(normalizeUrl(url)); } catch (e) {}
      showSafariTab(windowId, options.tabId);
    } else if (entry.activeTab && entry.tabs.has(entry.activeTab)) {
      const tab = entry.tabs.get(entry.activeTab);
      try { tab.webview.loadURL(normalizeUrl(url)); } catch (e) {}
    }
    applySafariRect(windowId, rect);
  }

  function safariAction(windowId, action, data = {}) {
    const entry = safariWindow(windowId);
    const url = data.url;
    if (action === 'newTab') { openSafariWeb(windowId, url || 'https://www.google.com/', null, { newTab: true }); return; }
    if (action === 'switchTab') { showSafariTab(windowId, data.tabId); return; }
    if (action === 'closeTab') {
      const tab = entry.tabs.get(data.tabId);
      if (!tab) return;
      try { tab.webview.stop(); } catch (e) {}
      tab.webview.remove();
      entry.tabs.delete(data.tabId);
      if (entry.tabs.size === 0) closeSafariWeb(windowId);
      else if (entry.activeTab === data.tabId) showSafariTab(windowId, Array.from(entry.tabs.keys())[0]);
      else postSafariTabs(windowId, entry);
      return;
    }
    const tab = entry.tabs.get(entry.activeTab);
    const webview = tab && tab.webview;
    if (!webview) return;
    try {
      if (action === 'back') webview.goBack();
      else if (action === 'forward') webview.goForward();
      else if (action === 'reload') webview.reload();
      else if (action === 'stop') webview.stop();
      else if (action === 'navigate' && url) webview.loadURL(normalizeUrl(url));
    } catch (e) {}
  }

  function notifySkin(app, isOpen, minimized) {
    const frame = skinFrame();
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage({
        type: 'dtm:webapp-state',
        app,
        title: (APP_CONFIG[app] && APP_CONFIG[app].title) || app,
        open: isOpen,
        minimized: !!minimized
      }, '*');
    } catch (e) { /* skin not mounted */ }
  }

  function setActive(app) {
    windows.forEach((entry, key) => {
      entry.win.classList.toggle('active', key === app);
    });
  }

  function focusWindow(app) {
    const entry = windows.get(app);
    if (!entry) return;
    entry.win.style.display = 'flex';
    entry.win.style.zIndex = String(++zTop);
    setActive(app);
    notifySkin(app, true, false);
    // The docked Waterfox window is a real Windows window; re-raise it above
    // the shell after the OS activates us.
    if (entry.waterfox && entry.wfReady) setTimeout(() => { try { wfBridge.raise(); } catch (e) {} }, 0);
    if (entry.waterfox && !entry.wfReady && entry.begin) entry.begin();
  }

  function sendState(app) {
    const entry = windows.get(app);
    if (!entry) { notifySkin(app, false); return; }
    notifySkin(app, true, entry.win.style.display === 'none');
  }

  function closeWindow(app) {
    const entry = windows.get(app);
    if (!entry) return;
    if (app === 'browser') closeMenus();
    // The media-player menu registers a document-level dismiss handler;
    // drop it here so closing the window does not leave it behind.
    if (entry.menuDismiss) {
      try { document.removeEventListener('pointerdown', entry.menuDismiss); } catch (e) {}
      entry.menuDismiss = null;
    }
    if (entry.video) { try { entry.video.pause(); } catch (e) {} }
    try { if (entry.webview) entry.webview.stop(); } catch (e) {}
    if (entry.waterfox && wfBridge) {
      lastDockRect = null;
      lastDockShown = null;
      try { wfBridge.close(); } catch (e) {}
    }
    // The browser loops (60 ms dock sync, 1.5 s state poll) belong to the
    // window: stop them here rather than waiting for their next beat to
    // notice the entry is gone.
    if (app === 'browser') {
      if (dockTimer) { clearInterval(dockTimer); dockTimer = null; }
      if (stateTimer) { clearInterval(stateTimer); stateTimer = null; }
    }
    entry.win.remove();
    windows.delete(app);
    setActive(null);
    notifySkin(app, false);
  }

  function minimizeWindow(app) {
    const entry = windows.get(app);
    if (!entry) return;
    entry.win.style.display = 'none';
    notifySkin(app, true, true);
  }

  function toggleMaximize(app) {
    const entry = windows.get(app);
    if (!entry) return;
    entry.maximized = !entry.maximized;
    entry.win.classList.toggle('max', entry.maximized);
    const maxBtn = entry.win.querySelector('.dtmshell-buttons button:nth-child(2)');
    if (maxBtn) { maxBtn.textContent = entry.maximized ? '❐' : '□'; maxBtn.title = entry.maximized ? 'Restore' : 'Maximize'; }
    focusWindow(app);
  }

  function makeButtons(app, isMac) {
    const wrap = document.createElement('div');
    if (isMac) {
      wrap.className = 'dtmshell-buttons mac';
      // Mac traffic-light buttons: close (red), minimize (yellow), zoom (green)
      const close = document.createElement('button');
      close.className = 'mac-btn close';
      close.title = 'Close';
      close.setAttribute('aria-label', 'Close');
      const minimize = document.createElement('button');
      minimize.className = 'mac-btn minimize';
      minimize.title = 'Minimize';
      minimize.setAttribute('aria-label', 'Minimize');
      const zoom = document.createElement('button');
      zoom.className = 'mac-btn zoom';
      zoom.title = 'Zoom';
      zoom.setAttribute('aria-label', 'Zoom');
      close.addEventListener('click', (e) => { e.stopPropagation(); closeWindow(app); });
      minimize.addEventListener('click', (e) => { e.stopPropagation(); minimizeWindow(app); });
      zoom.addEventListener('click', (e) => { e.stopPropagation(); toggleMaximize(app); });
      // Mac order: close, minimize, zoom (left to right)
      wrap.append(close, minimize, zoom);
    } else {
      wrap.className = 'dtmshell-buttons';
      const min = document.createElement('button');
      min.textContent = '_';
      min.title = 'Minimize';
      const max = document.createElement('button');
      max.textContent = '□';
      max.title = 'Maximize';
      const close = document.createElement('button');
      close.textContent = '×';
      close.title = 'Close';
      min.addEventListener('click', (e) => { e.stopPropagation(); minimizeWindow(app); });
      max.addEventListener('click', (e) => { e.stopPropagation(); toggleMaximize(app); });
      close.addEventListener('click', (e) => { e.stopPropagation(); closeWindow(app); });
      wrap.append(min, max, close);
    }
    return wrap;
  }

  function makeDraggable(win, handle, app) {
    handle.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      if (app) toggleMaximize(app);
    });
    let ox = 0, oy = 0, dragging = false;
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      if (win.classList.contains('max')) return;
      dragging = true;
      ox = e.clientX - win.offsetLeft;
      oy = e.clientY - win.offsetTop;
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
    });
    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const maxLeft = layer.clientWidth - 120;
      const maxTop = layer.clientHeight - 34;
      win.style.left = Math.max(-win.offsetWidth + 140, Math.min(maxLeft, e.clientX - ox)) + 'px';
      win.style.top = Math.max(0, Math.min(maxTop, e.clientY - oy)) + 'px';
    });
    const stop = () => { dragging = false; };
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  function normalizeUrl(input) {
    let value = String(input || '').trim();
    if (!value) return APP_CONFIG.browser.url;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) value = 'https://' + value;
    return value;
  }

  function openWindow(app, requestedUrl) {
    const config = APP_CONFIG[app];
    if (!config) return;
    if (app === 'mediaplayer') { openMediaPlayer(requestedUrl); return; }
    if (app === 'browser') { openBrowser(requestedUrl); return; }

    const existing = windows.get(app);
    if (existing) {
      if (requestedUrl) {
        try { existing.webview.loadURL(normalizeUrl(requestedUrl)); } catch (e) {}
      }
      focusWindow(app);
      return;
    }

    const flavor = chromeFlavor(app);
    const isMac = flavor === 'mac';
    const isMsn = flavor === 'msn';
    const win = document.createElement('div');
    win.className = 'dtmshell-win active' + (isMac ? ' mac' : '') + (isMsn ? ' msn' : '');
    const offset = windows.size * 26;
    win.style.left = (56 + offset) + 'px';
    win.style.top = (36 + offset) + 'px';
    win.style.width = '900px';
    win.style.height = '600px';
    win.style.zIndex = String(++zTop);

    const titlebar = document.createElement('div');
    titlebar.className = 'dtmshell-title' + (isMac ? ' mac' : '') + (isMsn ? ' msn' : '');
    const icon = document.createElement('span');
    icon.className = 'dtmshell-title-icon';
    icon.textContent = config.icon;
    const titleText = document.createElement('span');
    titleText.className = 'dtmshell-title-text';
    titleText.textContent = config.title;
    titlebar.append(icon, titleText, makeButtons(app, isMac));

    const body = document.createElement('div');
    body.className = 'dtmshell-body';

    let statusText = null;

    {
      const toolbar = document.createElement('div');
      toolbar.className = 'dtmshell-toolbar' + (isMac ? ' mac' : '') + (isMsn ? ' msn' : '');
      const reload = document.createElement('button');
      reload.className = 'dtmshell-btn';
      reload.textContent = 'Refresh';
      reload.addEventListener('click', () => { try { webview.reload(); } catch (e) {} });
      const home = document.createElement('button');
      home.className = 'dtmshell-btn';
      home.textContent = 'Discord Home';
      home.addEventListener('click', () => { try { webview.loadURL(config.url); } catch (e) {} });
      toolbar.append(reload, home);
      if (isMsn) {
        const look = document.createElement('button');
        look.className = 'dtmshell-btn';
        look.textContent = msnStyleOn() ? 'Messenger look: on' : 'Messenger look: off';
        look.addEventListener('click', () => {
          const next = !msnStyleOn();
          setMsnStyle(windows.get(app), next);
          look.textContent = next ? 'Messenger look: on' : 'Messenger look: off';
        });
        toolbar.append(look);
      }
      body.appendChild(toolbar);
    }

    const webview = document.createElement('webview');
    webview.className = 'dtmshell-web';
    webview.setAttribute('partition', PARTITION);
    webview.setAttribute('useragent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');
    webview.setAttribute('src', normalizeUrl(requestedUrl || config.url));
    body.appendChild(webview);

    const status = document.createElement('div');
    status.className = 'dtmshell-status';
    const statusLeft = document.createElement('span');
    statusLeft.textContent = 'Loading…';
    const statusRight = document.createElement('span');
    statusRight.textContent = config.title + (isMac ? ' for Mac OS X' : isMsn ? ' — Messenger' : ' for Windows 95');
    status.append(statusLeft, statusRight);
    body.appendChild(status);
    statusText = statusLeft;

    win.append(titlebar, body);
    layer.appendChild(win);
    windows.set(app, { win, webview, titleText, maximized: false, flavor });
    makeDraggable(win, titlebar, app);

    win.addEventListener('pointerdown', () => focusWindow(app));

    webview.addEventListener('did-start-loading', () => { statusText.textContent = 'Opening page…'; });
    webview.addEventListener('did-stop-loading', () => { statusText.textContent = 'Done'; });
    webview.addEventListener('did-fail-load', (e) => {
      if (e.errorCode === -3) return; // aborted navigations are not failures
      statusText.textContent = 'Could not load page (' + (e.errorDescription || e.errorCode) + ')';
    });
    webview.addEventListener('page-title-updated', (e) => {
      if (!e.title) return;
      titleText.textContent = e.title;
      document.title = e.title;
    });
    // Injected CSS is per page, so it is re-applied on every fresh load.
    if (isMsn) {
      webview.addEventListener('dom-ready', () => setMsnStyle(windows.get(app), msnStyleOn()));
    }
    if (app === 'discord') {
      webview.addEventListener('did-navigate', (e) => {
        if (/discord\.com\/login|discord\.com\/app/.test(e.url)) statusText.textContent = e.url;
      });
    }

    focusWindow(app);
    notifySkin(app, true, false);
  }

  // -------------------------------------------------------------------------
  // Retro "Internet Explorer" — a docked, real browser window
  //
  // The browser engine is a separate process (Ungoogled Chromium by default,
  // Waterfox as a fallback), so it cannot render inside a <webview>. Instead a
  // private, chrome-less instance is docked into this window's page area,
  // which keeps real browser rendering (logins, certificates) inside the 1998
  // window furniture. Navigation is driven over DevTools (or WebDriver BiDi).
  // -------------------------------------------------------------------------

  const preloadBridge = window.dtmPreload || {};
  const wfBridge = preloadBridge.waterfox || null;
  let wfAvailable = null;
  let wfEngine = 'browser';
  const engineName = () => (wfEngine === 'chromium' ? 'Chromium' : wfEngine === 'waterfox' ? 'Waterfox' : 'Browser');
  let wfSetup = null;
  let lastDockRect = null;
  let lastDockShown = null;
  let dockTimer = null;
  let stateTimer = null;
  let lastAssertAt = 0;
  let overlayHold = false;

  async function waterfoxAvailable() {
    if (wfAvailable !== null) return wfAvailable;
    if (!wfBridge) { wfAvailable = false; return false; }
    try {
      const s = await wfBridge.status();
      wfAvailable = !!(s && s.available);
      if (s && s.engine) wfEngine = s.engine;
    } catch (e) { wfAvailable = false; }
    return wfAvailable;
  }

  // A friend's machine has no Ungoogled Chromium, so the first visit to the
  // retro browser starts a silent install and reports it in the status bar
  // until the real engine can take over.
  function provisionRealBrowser() {
    if (wfSetup || !wfBridge || typeof wfBridge.ensure !== 'function') return wfSetup;
    const say = (message) => {
      const entry = windows.get('browser');
      if (entry && entry.statusLeft) entry.statusLeft.textContent = message;
    };
    say('Setting up Ungoogled Chromium…');
    wfSetup = wfBridge.ensure()
      .then(async (result) => {
        wfAvailable = null;
        const ok = await waterfoxAvailable();
        if (ok) say('Ungoogled Chromium is ready — reopen Internet Explorer');
        else say('Could not set up Ungoogled Chromium' + (result && result.error ? ': ' + result.error : ''));
        return ok;
      })
      .catch(() => { say('Could not set up Ungoogled Chromium'); return false; })
      .finally(() => { wfSetup = null; });
    return wfSetup;
  }

  function openBrowser(requestedUrl) {
    const existing = windows.get('browser');
    if (existing) {
      if (requestedUrl) navigateBrowser(existing, requestedUrl);
      focusWindow('browser');
      return;
    }
    // The page is drawn by an inline <webview>, exactly like Discord: the retro
    // window shows the site the moment it opens, with no second browser window,
    // no docking step and no extra host taskbar button.
    buildWebviewBrowser(normalizeUrl(requestedUrl || APP_CONFIG.browser.url));
  }

  function browserChrome(startUrl) {
      const isMac = isMacSkin();
      const config = APP_CONFIG.browser;
      const win = document.createElement('div');
      win.className = 'dtmshell-win active' + (isMac ? ' mac' : '');
      const offset = windows.size * 26;
      win.style.left = (56 + offset) + 'px';
      win.style.top = (36 + offset) + 'px';
      win.style.width = '780px';
      win.style.height = '540px';
      win.style.zIndex = String(++zTop);

      const titlebar = document.createElement('div');
      titlebar.className = isMac ? 'dtmshell-title mac' : 'dtmshell-title';
      const icon = document.createElement('span');
      icon.className = 'dtmshell-title-icon';
      icon.textContent = config.icon;
      const titleText = document.createElement('span');
      titleText.className = 'dtmshell-title-text';
      titleText.textContent = isMac ? 'Netscape Navigator' : config.title;
      titlebar.append(icon, titleText, makeButtons('browser', isMac));

      const body = document.createElement('div');
      body.className = 'dtmshell-body';
    
      // Tab bar - add it before toolbar
      const tabBar = document.createElement('div');
      tabBar.className = 'dtmshell-tabbar' + (isMac ? ' mac' : '');
      body.appendChild(tabBar);
    
      const toolbar = document.createElement('div');
      toolbar.className = 'dtmshell-toolbar' + (isMac ? ' mac' : '');
      body.appendChild(toolbar);

      const status = document.createElement('div');
      status.className = 'dtmshell-status';
      const statusLeft = document.createElement('span');
      statusLeft.textContent = 'Ready';
      const statusRight = document.createElement('span');
      statusRight.textContent = isMac ? 'Netscape Navigator 4.0' : 'Microsoft Internet Explorer 4.0';
      status.append(statusLeft, statusRight);

      win.append(titlebar, body);
      layer.appendChild(win);
      makeDraggable(win, titlebar, 'browser');
      win.addEventListener('pointerdown', () => focusWindow('browser'));

      return { win, body, tabBar, toolbar, status, statusLeft, titleText, startUrl, isMac };
  }

// Tab management functions
function createTabElement(tabId, title, isActive, onClose) {
    const tab = document.createElement('div');
    tab.className = 'dtmshell-tab' + (isActive ? ' active' : '');
    tab.dataset.tabId = tabId;
    
    const titleSpan = document.createElement('span');
    titleSpan.className = 'dtmshell-tab-title';
    titleSpan.textContent = title || 'New Tab';
    tab.appendChild(titleSpan);
    
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dtmshell-tab-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Close tab';
    closeBtn.dataset.tabId = tabId; // Add tabId to close button for easier handling
    closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClose(tabId);
    });
    tab.appendChild(closeBtn);
    
    return tab;
}

function updateTabBar(entry) {
    if (!entry.tabBar) return;
    
    const tabBar = entry.tabBar;
    const tabs = entry.tabs || new Map();
    const activeTabId = entry.activeTabId;
    const signature = JSON.stringify(Array.from(tabs, ([tabId, tabInfo]) => [
        tabId, tabInfo.title || 'New Tab', tabId === activeTabId
    ]));
    // State polling can run every 1.5s. Keep the controls mounted when nothing
    // changed so a refresh cannot cancel an in-progress mouse click.
    if (entry.tabBarSignature === signature) return;
    entry.tabBarSignature = signature;
    
    // Clear existing tabs
    tabBar.innerHTML = '';
    
    // Add tab elements
    for (const [tabId, tabInfo] of tabs) {
        const tabEl = createTabElement(
            tabId, 
            tabInfo.title, 
            tabId === activeTabId,
            (id) => entry.waterfox ? closeTab(entry, id) : closeTabWebview(entry, id)
        );
        // Keep tab selection separate from the tab's close control.
        tabEl.addEventListener('click', (e) => {
            // Don't switch if clicking the close button
            if (e.target.classList.contains('dtmshell-tab-close')) {
                return;
            }
            if (entry.waterfox) switchTab(entry, tabId);
            else switchTabWebview(entry, tabId);
        });
        tabBar.appendChild(tabEl);
    }
    
    // Add new tab button
    const newTabBtn = document.createElement('button');
    newTabBtn.type = 'button';
    newTabBtn.className = 'dtmshell-tab-new';
    newTabBtn.textContent = '+';
    newTabBtn.title = 'New tab';
    newTabBtn.setAttribute('aria-label', 'New tab');
    newTabBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (entry.waterfox) newTab(entry);
        else newTabWebview(entry);
    });
    tabBar.appendChild(newTabBtn);
}

async function newTab(entry, url) {
    if (!url) url = entry.isMac ? 'https://home.netscape.com/' : 'https://www.google.com/';
    if (!window.dtmPreload || !window.dtmPreload.waterfox) return;
    
    try {
        const result = await window.dtmPreload.waterfox.newTab(url);
        if (result && result.ok && result.tabId) {
            // Initialize tabs map if not exists
            if (!entry.tabs) entry.tabs = new Map();
            entry.tabs.set(result.tabId, { url, title: 'New Tab' });
            entry.activeTabId = result.tabId;
            updateTabBar(entry);
            
            // Switch the browser view to the new tab
            if (entry.waterfox) {
                await window.dtmPreload.waterfox.switchTab(result.tabId);
            }
        } else if (entry.statusLeft) {
            entry.statusLeft.textContent = (result && result.error) || 'Could not create tab';
        }
    } catch (e) {
        console.error('Failed to create new tab:', e);
        if (entry.statusLeft) entry.statusLeft.textContent = 'Could not create tab: ' + e.message;
    }
}

async function switchTab(entry, tabId) {
    if (!window.dtmPreload || !window.dtmPreload.waterfox) return;
    
    try {
        const result = await window.dtmPreload.waterfox.switchTab(tabId);
        if (result && result.ok) {
            entry.activeTabId = tabId;
            updateTabBar(entry);
            
            // Refresh browser state for the new active tab
            if (entry.waterfox) {
                refreshBrowserState(entry);
            }
        } else if (entry.statusLeft) {
            entry.statusLeft.textContent = (result && result.error) || 'Could not switch tabs';
        }
    } catch (e) {
        console.error('Failed to switch tab:', e);
        if (entry.statusLeft) entry.statusLeft.textContent = 'Could not switch tab: ' + e.message;
    }
}

async function closeTab(entry, tabId) {
    if (!window.dtmPreload || !window.dtmPreload.waterfox) return;
    
    const tabs = entry.tabs;
    if (!tabs || !tabs.has(tabId)) return;
    
    if (tabs.size <= 1) {
        closeWindow('browser');
        return;
    }
    
    try {
        const result = await window.dtmPreload.waterfox.closeTab(tabId);
        if (result && result.ok) {
            tabs.delete(tabId);
            
            // If we closed the active tab, switch to the first available tab
            if (entry.activeTabId === tabId) {
                const firstTabId = tabs.keys().next().value;
                entry.activeTabId = firstTabId;
                if (entry.waterfox) {
                    await window.dtmPreload.waterfox.switchTab(firstTabId);
                }
            }
            
            updateTabBar(entry);
            
            // Refresh browser state
            if (entry.waterfox) {
                refreshBrowserState(entry);
            }
        } else if (entry.statusLeft) {
            entry.statusLeft.textContent = (result && result.error) || 'Could not close tab';
        }
    } catch (e) {
        console.error('Failed to close tab:', e);
        if (entry.statusLeft) entry.statusLeft.textContent = 'Could not close tab: ' + e.message;
    }
}

async function syncTabsFromBridge(entry) {
    if (!window.dtmPreload || !window.dtmPreload.waterfox || !entry.waterfox) return;
    
    try {
        const result = await window.dtmPreload.waterfox.getTabs();
        if (result && result.ok && result.tabs) {
            if (!entry.tabs) entry.tabs = new Map();
            entry.tabs.clear();
            for (const tab of result.tabs) {
                entry.tabs.set(tab.tabId, { url: tab.url, title: tab.title });
            }
            entry.activeTabId = result.activeTabId;
            updateTabBar(entry);
        }
    } catch (e) {
        console.error('Failed to sync tabs:', e);
    }
}

// -------------------------------------------------------------------------
// 1998-style menu bar (File / View)
  //
  // The docked Waterfox window is a separate Windows window sitting above this
  // one, so a dropdown opened over the page area would be hidden behind it.
  // Opening a menu therefore parks the page (the same way clicking outside
  // does) and closing the menu docks it again.
  // -------------------------------------------------------------------------

  let openMenu = null;
  let menuRelease = null;

  function closeMenus() {
    if (openMenu) {
      openMenu.wrap.classList.remove('open');
      openMenu.list.setAttribute('aria-hidden', 'true');
      openMenu = null;
    }
    if (menuRelease) {
      const release = menuRelease;
      menuRelease = null;
      release();
    }
  }

  function makeMenuBar(defs, holdPage) {
    const menubar = document.createElement('div');
    menubar.className = 'dtmshell-menubar';

    defs.forEach((def) => {
      const wrap = document.createElement('div');
      wrap.className = 'dtmshell-menu';
      const title = document.createElement('button');
      title.className = 'dtmshell-menu-title';
      title.textContent = def.label;
      const list = document.createElement('div');
      list.className = 'dtmshell-menu-list';
      list.setAttribute('role', 'menu');
      list.setAttribute('aria-hidden', 'true');

      const openThis = () => {
        if (openMenu && openMenu.wrap === wrap) return;
        closeMenus();
        wrap.classList.add('open');
        list.setAttribute('aria-hidden', 'false');
        openMenu = { wrap, title, list };
        if (holdPage) menuRelease = holdPage();
      };
      title.addEventListener('click', (event) => {
        event.stopPropagation();
        if (openMenu && openMenu.wrap === wrap) closeMenus();
        else openThis();
      });
      // Once one menu is down, sliding across the bar switches menus.
      title.addEventListener('mouseenter', () => { if (openMenu) openThis(); });

      def.items.forEach((item) => {
        if (item === '-') {
          const sep = document.createElement('div');
          sep.className = 'dtmshell-menu-sep';
          list.appendChild(sep);
          return;
        }
        const button = document.createElement('button');
        button.className = 'dtmshell-menu-item';
        button.textContent = item.label;
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          closeMenus();
          try { item.action(); } catch (e) { /* command failed, keep the window usable */ }
        });
        list.appendChild(button);
      });

      wrap.append(title, list);
      menubar.appendChild(wrap);
    });

    return menubar;
  }

  function browserMenuDefinitions(cmd) {
    return [
      { label: 'File', items: [
        { label: 'New Tab', action: cmd.newTab },
        { label: 'Close Tab', action: () => { if (cmd.closeTab) cmd.closeTab(windows.get('browser')?.activeTabId); } },
        '-',
        { label: 'Open Location…', action: cmd.openLocation },
        '-',
        { label: 'Back', action: cmd.back },
        { label: 'Forward', action: cmd.forward },
        { label: 'Refresh', action: cmd.refresh },
        { label: 'Go to Home Page', action: cmd.home },
        '-',
        { label: 'Close', action: cmd.close }
      ] },
      { label: 'View', items: [
        { label: 'Back', action: cmd.back },
        { label: 'Forward', action: cmd.forward },
        { label: 'Refresh', action: cmd.refresh }
      ] }
    ];
  }

  function browserButton(label, title, fn, isMac) {
    const b = document.createElement('button');
    b.className = 'dtmshell-btn';
    if (isMac) {
      // Mac-style toolbar icons
      const macIcons = {
        '⬅ Back': '◀',
        '➡ Forward': '▶',
        'Refresh': '⟳',
        'Home': '⌂',
        'Stop': '■',
        'Go': '→'
      };
      b.textContent = macIcons[label] || label;
    } else {
      b.textContent = label;
    }
    b.title = title;
    b.addEventListener('click', fn);
    return b;
  }

  function browserAddress(frame, submit) {
    const input = document.createElement('input');
    input.className = 'dtmshell-addr';
    input.value = frame.startUrl;
    input.spellcheck = false;
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      submit(input.value);
    });
    return input;
  }

  function buildWaterfoxBrowser(startUrl) {
    if (!wfBridge) { buildWebviewBrowser(startUrl); return; }
    const frame = browserChrome(startUrl);
    const pane = document.createElement('div');
    pane.className = 'dtmshell-pane';
    const paneMsg = document.createElement('div');
    paneMsg.className = 'dtmshell-pane-msg';
    paneMsg.textContent = 'Starting ' + engineName() + '…';
    pane.appendChild(paneMsg);

    const entry = {
      win: frame.win,
      titleText: frame.titleText,
      maximized: false,
      waterfox: true,
      wfReady: false,
      pane,
      paneMsg,
      statusLeft: frame.statusLeft,
      tabBar: frame.tabBar,
      tabs: new Map(),
      activeTabId: null,
      isMac: frame.isMac
    };

    const address = browserAddress(frame, (value) => navigateBrowser(entry, value));
    entry.addressInput = address;

    const homeUrl = frame.isMac ? 'https://home.netscape.com/' : APP_CONFIG.browser.url;
    const cmd = {
      back: () => { wfBridge.history(-1).then(() => refreshBrowserState(entry)); },
      forward: () => { wfBridge.history(1).then(() => refreshBrowserState(entry)); },
      refresh: () => { wfBridge.reload().then(() => refreshBrowserState(entry)); },
      home: () => navigateBrowser(entry, homeUrl),
      openLocation: () => { address.focus(); address.select(); },
      close: () => closeWindow('browser'),
      newTab: () => newTab(entry),
      closeTab: (tabId) => closeTab(entry, tabId)
    };

    // Park the page while a dropdown is open so it cannot cover the menu.
    const holdPage = () => {
      if (!entry.wfReady) return null;
      overlayHold = true;
      lastDockShown = false;
      try { wfBridge.hide(); } catch (e) {}
      return () => {
        overlayHold = false;
        lastDockRect = null;
        lastDockShown = null;
        if (windows.has('browser')) syncBrowserDock();
      };
    };

    frame.toolbar.append(
      browserButton('⬅ Back', 'Back', cmd.back, frame.isMac),
      browserButton('➡ Forward', 'Forward', cmd.forward, frame.isMac),
      browserButton('Refresh', 'Refresh', cmd.refresh, frame.isMac),
      browserButton('Home', 'Home', cmd.home, frame.isMac),
      address,
      browserButton('Go', 'Go', () => navigateBrowser(entry, address.value), frame.isMac)
    );
    
    frame.body.insertBefore(makeMenuBar(browserMenuDefinitions(cmd), holdPage), frame.toolbar);
    frame.body.append(pane, frame.status);

    windows.set('browser', entry);
    lastDockRect = null;
    lastDockShown = null;
    startDockSync();

    entry.begin = () => {
      entry.wfReady = false;
      entry.stateFails = 0;
      entry.paneMsg.textContent = 'Starting ' + engineName() + '…';
      entry.statusLeft.textContent = 'Starting ' + engineName() + '…';
      wfBridge.open(startUrl).then((res) => {
        if (!windows.has('browser')) { try { wfBridge.close(); } catch (e) {} return; }
        if (!res || !res.ok) {
          entry.paneMsg.textContent = 'Could not start ' + engineName() + (res && res.error ? ': ' + res.error : '.');
          entry.statusLeft.textContent = engineName() + ' unavailable';
          return;
        }
        entry.wfReady = true;
        entry.paneMsg.textContent = engineName() + ' page hidden — click the window to bring it back.';
        entry.statusLeft.textContent = engineName() + ' is rendering this page';
        lastDockRect = null;
        lastDockShown = null;
        syncBrowserDock();
        startStatePolling();
        
        // Initialize tabs from bridge immediately
        syncTabsFromBridge(entry);
        
        refreshBrowserState(entry);
      }).catch((e) => {
        entry.paneMsg.textContent = 'Could not start ' + engineName() + ': ' + e.message;
      });
    };

    focusWindow('browser');
    entry.begin();
  }

  function buildWebviewBrowser(startUrl) {
      const frame = browserChrome(startUrl);
      const stack = document.createElement('div');
      stack.className = 'dtmshell-webviews';
      const entry = {
        win: frame.win,
        titleText: frame.titleText,
        statusLeft: frame.statusLeft,
        maximized: false,
        tabBar: frame.tabBar,
        tabs: new Map(),
        activeTabId: 1,
        isMac: frame.isMac
      };

      function activeWebview() {
        const tab = entry.tabs.get(entry.activeTabId);
        return tab ? tab.webview : null;
      }
      Object.defineProperty(entry, 'webview', { get: activeWebview });

      function attachTabWebview(tabId, url) {
        const webview = document.createElement('webview');
        webview.className = 'dtmshell-web';
        webview.setAttribute('partition', PARTITION);
        webview.setAttribute('useragent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');
        webview.setAttribute('src', normalizeUrl(url));
        const tab = entry.tabs.get(tabId);
        tab.webview = webview;
        stack.appendChild(webview);

        webview.addEventListener('did-navigate', (e) => {
          tab.url = e.url;
          if (entry.activeTabId === tabId) address.value = e.url;
          frame.statusLeft.textContent = e.url;
        });
        webview.addEventListener('did-navigate-in-page', (e) => {
          tab.url = e.url;
          if (entry.activeTabId === tabId) address.value = e.url;
        });
        webview.addEventListener('did-start-loading', () => {
          if (entry.activeTabId === tabId) frame.statusLeft.textContent = 'Opening page…';
        });
        webview.addEventListener('did-stop-loading', () => {
          if (entry.activeTabId === tabId) frame.statusLeft.textContent = 'Done';
        });
        webview.addEventListener('did-fail-load', (e) => {
          if (e.errorCode === -3) return;
          if (entry.activeTabId === tabId) frame.statusLeft.textContent = 'Could not load page (' + (e.errorDescription || e.errorCode) + ')';
        });
        webview.addEventListener('page-title-updated', (e) => {
          if (!e.title) return;
          tab.title = e.title;
          updateTabBar(entry);
          if (entry.activeTabId === tabId) {
            frame.titleText.textContent = e.title + ' - Internet Explorer';
            document.title = e.title;
          }
        });
        return webview;
      }

      function applyTabVisibility() {
        entry.tabs.forEach((tab, tabId) => {
          if (tab.webview) tab.webview.style.display = tabId === entry.activeTabId ? 'flex' : 'none';
        });
      }

      entry.tabs.set(1, { url: normalizeUrl(startUrl), title: 'New Tab' });
      attachTabWebview(1, startUrl);
      updateTabBar(entry);

      const address = browserAddress(frame, (value) => {
        const webview = activeWebview();
        try { if (webview) webview.loadURL(normalizeUrl(value)); } catch (e) {}
      });

      const homeUrl = frame.isMac ? 'https://home.netscape.com/' : APP_CONFIG.browser.url;
      const cmd = {
        back: () => { const w = activeWebview(); try { if (w) w.goBack(); } catch (e) {} },
        forward: () => { const w = activeWebview(); try { if (w) w.goForward(); } catch (e) {} },
        refresh: () => { const w = activeWebview(); try { if (w) w.reload(); } catch (e) {} },
        home: () => { const w = activeWebview(); try { if (w) w.loadURL(homeUrl); } catch (e) {} },
        openLocation: () => { address.focus(); address.select(); },
        close: () => closeWindow('browser'),
        newTab: () => newTabWebview(entry),
        closeTab: (tabId) => closeTabWebview(entry, tabId),
        switchTab: (tabId) => switchTabWebview(entry, tabId)
      };

      const holdPage = () => {
        entry.tabs.forEach((tab) => { if (tab.webview) tab.webview.style.visibility = 'hidden'; });
        return () => {
          entry.tabs.forEach((tab) => { if (tab.webview && tab.webview.isConnected) tab.webview.style.visibility = ''; });
        };
      };

      frame.toolbar.append(
        browserButton('⬅ Back', 'Back', cmd.back, frame.isMac),
        browserButton('➡ Forward', 'Forward', cmd.forward, frame.isMac),
        browserButton('Stop', 'Stop', () => { const w = activeWebview(); try { if (w) w.stop(); } catch (e) {} }, frame.isMac),
        browserButton('Refresh', 'Refresh', cmd.refresh, frame.isMac),
        browserButton('Home', 'Home', cmd.home, frame.isMac),
        address,
        browserButton('Go', 'Go', () => { const w = activeWebview(); try { if (w) w.loadURL(normalizeUrl(address.value)); } catch (e) {} }, frame.isMac)
      );

      frame.body.insertBefore(makeMenuBar(browserMenuDefinitions(cmd), holdPage), frame.toolbar);
      frame.body.append(stack, frame.status);
      applyTabVisibility();

      windows.set('browser', entry);
      focusWindow('browser');
  }

  function newTabWebview(entry, url) {
    if (!url) url = entry.isMac ? 'https://home.netscape.com/' : 'https://www.google.com/';
    const newTabId = Math.max(...entry.tabs.keys(), 0) + 1;
    entry.tabs.set(newTabId, { url: normalizeUrl(url), title: 'New Tab' });
    attachTabWebviewToEntry(entry, newTabId, url);
    entry.activeTabId = newTabId;
    applyTabVisibilityForEntry(entry);
    updateTabBar(entry);
  }

  function attachTabWebviewToEntry(entry, tabId, url) {
    const webview = document.createElement('webview');
    webview.className = 'dtmshell-web';
    webview.setAttribute('partition', PARTITION);
    webview.setAttribute('useragent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');
    webview.setAttribute('src', normalizeUrl(url));
    const tab = entry.tabs.get(tabId);
    tab.webview = webview;
    const stack = entry.win.querySelector('.dtmshell-webviews');
    if (stack) stack.appendChild(webview);
    webview.addEventListener('did-navigate', (e) => { tab.url = e.url; });
    webview.addEventListener('did-navigate-in-page', (e) => { tab.url = e.url; });
    webview.addEventListener('page-title-updated', (e) => {
      if (!e.title) return;
      tab.title = e.title;
      updateTabBar(entry);
    });
  }

  function applyTabVisibilityForEntry(entry) {
    entry.tabs.forEach((tab, tabId) => {
      if (tab.webview) tab.webview.style.display = tabId === entry.activeTabId ? 'flex' : 'none';
    });
    const tab = entry.tabs.get(entry.activeTabId);
    if (tab && entry.statusLeft) entry.statusLeft.textContent = tab.url;
  }

  function switchTabWebview(entry, tabId) {
    if (!entry.tabs.has(tabId)) return;
    // No reload: each tab keeps its own live webview and page state.
    entry.activeTabId = tabId;
    applyTabVisibilityForEntry(entry);
    updateTabBar(entry);
  }

  function closeTabWebview(entry, tabId) {
    if (!entry.tabs.has(tabId)) return;
    if (entry.tabs.size <= 1) { closeWindow('browser'); return; }
    const tab = entry.tabs.get(tabId);
    if (tab && tab.webview) tab.webview.remove();
    entry.tabs.delete(tabId);
    if (entry.activeTabId === tabId) entry.activeTabId = entry.tabs.keys().next().value;
    applyTabVisibilityForEntry(entry);
    updateTabBar(entry);
  }

  function navigateBrowser(entry, value) {
    if (!entry) return;
    const url = normalizeUrl(value);
    if (entry.webview) {
      try { entry.webview.loadURL(url); } catch (e) {}
      return;
    }
    if (entry.waterfox && entry.wfReady && wfBridge) {
      entry.statusLeft.textContent = 'Opening page…';
      wfBridge.navigate(url).then(() => { setTimeout(() => refreshBrowserState(entry), 700); });
      
      // Update current tab URL immediately
      if (entry.tabs && entry.activeTabId && entry.tabs.has(entry.activeTabId)) {
        entry.tabs.get(entry.activeTabId).url = url;
        updateTabBar(entry);
      }
    }
  }

  function refreshBrowserState(entry) {
    if (!entry || !entry.waterfox || !wfBridge) return;
    wfBridge.state().then((st) => {
      if (!st || !st.ok) {
        entry.stateFails = (entry.stateFails || 0) + 1;
        // Waterfox was closed by hand (Alt+F4 on the docked page).
        if (entry.wfReady && entry.stateFails >= 3) {
          entry.wfReady = false;
          lastDockRect = null;
          lastDockShown = null;
          entry.paneMsg.textContent = engineName() + ' was closed — click the window to open it again.';
          entry.statusLeft.textContent = engineName() + ' closed';
          try { wfBridge.hide(); } catch (e) {}
        }
        return;
      }
      entry.stateFails = 0;
      if (document.activeElement !== entry.addressInput) entry.addressInput.value = st.url;
      entry.titleText.textContent = (st.title ? st.title + ' - ' : '') + (entry.isMac ? 'Netscape Navigator' : 'Internet Explorer');
      entry.statusLeft.textContent = st.url;
      
      // Update current tab info
      if (entry.tabs && entry.activeTabId && entry.tabs.has(entry.activeTabId)) {
        const tabInfo = entry.tabs.get(entry.activeTabId);
        tabInfo.url = st.url;
        if (st.title) tabInfo.title = st.title;
        updateTabBar(entry);
      }
    }).catch(() => {});
  }

  function startStatePolling() {
    if (stateTimer) return;
    stateTimer = setInterval(() => {
      const entry = windows.get('browser');
      if (!entry) {
        // The browser window was closed; stop polling until one reopens
        // (startStatePolling runs again from the engine-ready path).
        clearInterval(stateTimer);
        stateTimer = null;
        return;
      }
      if (!entry.waterfox || !entry.wfReady) return;
      if (!entry.win.classList.contains('active') || entry.win.style.display === 'none') return;
      refreshBrowserState(entry);
      // Don't sync tabs on every poll - only when user actions change them
      // syncTabsFromBridge(entry);
    }, 1500);
  }

  // Where the docked Waterfox window should sit, in physical screen pixels.
  function browserPageRect(entry) {
    const rect = entry.pane.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const frameX = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
    const frameY = Math.max(0, window.outerHeight - window.innerHeight - frameX);
    const dpr = window.devicePixelRatio || 1;
    return {
      x: Math.round((window.screenX + frameX + rect.left) * dpr),
      y: Math.round((window.screenY + frameY + rect.top) * dpr),
      w: Math.round(rect.width * dpr),
      h: Math.round(rect.height * dpr)
    };
  }

  function syncBrowserDock() {
    if (!windows.has('browser')) {
      // No browser window (closed): nothing can change until one is opened
      // again, so park the 60 ms loop instead of spinning forever. The next
      // openWindow() restarts it via startDockSync().
      if (dockTimer) { clearInterval(dockTimer); dockTimer = null; }
      return;
    }
    bindSkinDocument();
    if (overlayHold) return;
    const entry = windows.get('browser');
    if (!entry || !entry.waterfox || !entry.wfReady || !wfBridge) return;
    // Minimizing the whole shell must not leave a page floating on the desktop.
    const active = entry.win.classList.contains('active') && entry.win.style.display !== 'none' && !document.hidden;
    if (active) {
      const rect = browserPageRect(entry);
      if (rect && (!lastDockRect || Math.abs(rect.x - lastDockRect.x) > 1 || Math.abs(rect.y - lastDockRect.y) > 1 ||
        Math.abs(rect.w - lastDockRect.w) > 2 || Math.abs(rect.h - lastDockRect.h) > 2)) {
        lastDockRect = rect;
        wfBridge.dock(rect);
        lastAssertAt = Date.now();
      } else if (Date.now() - lastAssertAt > 3000 && lastDockRect) {
        // Kiosk windows can re-assert fullscreen when they are activated;
        // re-applying the bounds keeps the page inside its retro frame.
        lastAssertAt = Date.now();
        wfBridge.dock(lastDockRect);
        wfBridge.raise();
      }
    }
    if (active !== lastDockShown) {
      lastDockShown = active;
      if (active) { wfBridge.raise(); wfBridge.show(); }
      else wfBridge.hide();
    }
  }

  function startDockSync() {
    if (dockTimer) return;
    dockTimer = setInterval(syncBrowserDock, 60);
  }

  // Any click outside the browser window (desktop, Start menu, another
  // window) drops it out of the foreground: park the Waterfox window so it
  // cannot float over the rest of the retro UI.
  function deactivateBrowser(entry) {
    if (!entry || !entry.waterfox || !entry.wfReady || !wfBridge) return;
    if (entry.win.classList.contains('active')) {
      entry.win.classList.remove('active');
      entry.paneMsg.textContent = engineName() + ' page hidden — click the window to bring it back.';
    }
    if (lastDockShown !== false) {
      lastDockShown = false;
      wfBridge.hide();
    }
  }

  document.addEventListener('pointerdown', (event) => {
    const entry = windows.get('browser');
    if (!entry || entry.win.contains(event.target)) return;
    deactivateBrowser(entry);
  }, true);

  // Shell windows are drawn in this top-level document, above the whole skin
  // iframe. Without this, a window opened in the skin (Terminal, Notepad, ...)
  // would appear behind an open Discord window and look like it never opened.
  // Touching the retro desktop therefore parks every shell window, exactly as
  // clicking another window would; its Dock/taskbar entry brings it back.
  function parkShellWindows() {
    windows.forEach((entry, app) => {
      // The retro browser keeps its window on screen and only parks its page.
      if (app === 'browser' || entry.win.style.display === 'none') return;
      entry.win.classList.remove('active');
      entry.win.style.display = 'none';
      notifySkin(app, true, true);
    });
    deactivateBrowser(windows.get('browser'));
  }

  // Dismiss an open menu on any click elsewhere, or on Escape.
  document.addEventListener('pointerdown', (event) => {
    if (!openMenu) return;
    if (openMenu.wrap.contains(event.target)) return;
    closeMenus();
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openMenu) closeMenus();
    
    // Windows key (Meta) - toggle Start menu in Windows skins
    if (event.key === 'Meta' || event.code === 'MetaLeft' || event.code === 'MetaRight') {
      event.preventDefault();
      const frame = skinFrame();
      const doc = frame && frame.contentDocument;
      if (doc) {
        const startBtn = doc.getElementById('startBtn');
        const startMenu = doc.getElementById('startMenu');
        if (startBtn && startMenu) {
          startMenu.classList.toggle('open');
        }
      }
    }
    
    // Tab keyboard shortcuts
    if (event.ctrlKey) {
      const entry = windows.get('browser');
      if (entry && (entry.waterfox || entry.webview)) {
        if (event.key === 't' || event.key === 'T') {
          event.preventDefault();
          if (entry.waterfox) newTab(entry);
          else newTabWebview(entry);
        } else if (event.key === 'w' || event.key === 'W') {
          event.preventDefault();
          if (entry.waterfox && entry.activeTabId) closeTab(entry, entry.activeTabId);
          else if (entry.webview && entry.activeTabId) closeTabWebview(entry, entry.activeTabId);
        } else if (event.key === 'Tab') {
          event.preventDefault();
          const tabs = Array.from(entry.tabs.keys());
          if (tabs.length > 1) {
            const currentIndex = tabs.indexOf(entry.activeTabId);
            const nextIndex = (currentIndex + 1) % tabs.length;
            const nextTabId = tabs[nextIndex];
            if (entry.waterfox) switchTab(entry, nextTabId);
            else switchTabWebview(entry, nextTabId);
          }
        }
      }
    }
  }, true);

  // The skin's desktop and Start menu live in the skin iframe, whose clicks
  // never reach this document. Bind each freshly loaded skin document.
  let boundSkinDoc = null;
  function bindSkinDocument() {
    const frame = skinFrame();
    const doc = frame && frame.contentDocument;
    if (!doc || doc === boundSkinDoc) return;
    boundSkinDoc = doc;
    doc.addEventListener('pointerdown', () => parkShellWindows(), true);
  }

  function formatTime(seconds) {
    const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return (h ? h + ':' + pad(m) : pad(m)) + ':' + pad(s);
  }

  /**
   * Windows Media Player 6.4–style window with real local playback.
   * PotPlayer taskbar entries route here instead of raising the real app.
   */
  function openMediaPlayer(clip) {
    if (typeof clip === 'string') clip = { url: clip };
    const app = 'mediaplayer';
    const config = APP_CONFIG[app];
    const existing = windows.get(app);
    if (existing) {
      if (clip && clip.url) loadClip(existing, clip);
      focusWindow(app);
      return;
    }

    const win = document.createElement('div');
    win.className = 'dtmshell-win dtmwmp active';
    win.style.left = '88px';
    win.style.top = '44px';
    win.style.width = '640px';
    win.style.height = '540px';
    win.style.zIndex = String(++zTop);

    const titlebar = document.createElement('div');
    titlebar.className = 'dtmshell-title';
    const icon = document.createElement('span');
    icon.className = 'dtmshell-title-icon';
    icon.textContent = config.icon;
    const titleText = document.createElement('span');
    titleText.className = 'dtmshell-title-text';
    titleText.textContent = config.title;
    titlebar.append(icon, titleText, makeButtons(app));

    const body = document.createElement('div');
    body.className = 'dtmshell-body dtmwmp-body';

    const menubar = document.createElement('div');
    menubar.className = 'dtmwmp-menubar';
    body.appendChild(menubar);

    const screen = document.createElement('div');
    screen.className = 'dtmwmp-screen';
    const video = document.createElement('video');
    video.className = 'dtmwmp-video';
    video.preload = 'metadata';
    const placeholder = document.createElement('div');
    placeholder.className = 'dtmwmp-placeholder';
    placeholder.textContent = 'File ▸ Open…';
    const placeholderSub = document.createElement('div');
    placeholderSub.className = 'dtmwmp-placeholder-sub';
    placeholderSub.textContent = 'Open an audio or video file to play it here.';
    screen.append(placeholder, placeholderSub, video);
    body.appendChild(screen);

    const seekRow = document.createElement('div');
    seekRow.className = 'dtmwmp-seekrow';
    const seek = document.createElement('input');
    seek.type = 'range';
    seek.className = 'dtmwmp-seek';
    seek.min = '0';
    seek.max = '0';
    seek.step = '0.1';
    seek.value = '0';
    const timeLabel = document.createElement('span');
    timeLabel.className = 'dtmwmp-time';
    timeLabel.textContent = '00:00 / 00:00';
    seekRow.append(seek, timeLabel);
    body.appendChild(seekRow);

    const controls = document.createElement('div');
    controls.className = 'dtmwmp-controls';
    const mkControl = (label, title, fn) => {
      const b = document.createElement('button');
      b.className = 'dtmshell-btn dtmwmp-btn';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    const playBtn = mkControl('▶', 'Play', () => { video.play().catch(() => {}); });
    const pauseBtn = mkControl('❙❙', 'Pause', () => { video.pause(); });
    const stopBtn = mkControl('■', 'Stop', () => { video.pause(); video.currentTime = 0; });
    const muteBtn = mkControl('🔊', 'Mute', () => {
      video.muted = !video.muted;
      muteBtn.textContent = video.muted ? '🔇' : '🔊';
    });
    const volume = document.createElement('input');
    volume.type = 'range';
    volume.className = 'dtmwmp-volume';
    volume.min = '0';
    volume.max = '100';
    volume.value = '70';
    volume.title = 'Volume';
    volume.addEventListener('input', () => { video.volume = Number(volume.value) / 100; });
    controls.append(playBtn, pauseBtn, stopBtn, muteBtn, volume);
    body.appendChild(controls);

    const status = document.createElement('div');
    status.className = 'dtmshell-status';
    const statusLeft = document.createElement('span');
    statusLeft.textContent = 'Ready';
    const statusRight = document.createElement('span');
    statusRight.textContent = config.title;
    status.append(statusLeft, statusRight);
    body.appendChild(status);

    win.append(titlebar, body);
    layer.appendChild(win);

    const entry = { win, video, titleText, maximized: false, clipName: null };
    windows.set(app, entry);
    makeDraggable(win, titlebar, 'mediaplayer');
    win.addEventListener('pointerdown', () => focusWindow(app));
    video.volume = 0.7;

    function showVideo(on) {
      video.style.display = on ? 'block' : 'none';
      placeholder.style.display = on ? 'none' : 'block';
      placeholderSub.style.display = on ? 'none' : 'block';
    }
    showVideo(false);

    video.addEventListener('loadedmetadata', () => {
      seek.max = String(Number.isFinite(video.duration) ? video.duration : 0);
      timeLabel.textContent = formatTime(0) + ' / ' + formatTime(video.duration);
      showVideo(true);
      statusLeft.textContent = entry.clipName || 'Media';
    });
    video.addEventListener('timeupdate', () => {
      if (!seek.dragging) seek.value = String(video.currentTime || 0);
      timeLabel.textContent = formatTime(video.currentTime) + ' / ' + formatTime(video.duration);
    });
    video.addEventListener('error', () => {
      showVideo(false);
      statusLeft.textContent = 'Cannot play this file (unsupported format)';
    });
    video.addEventListener('ended', () => { statusLeft.textContent = 'Stopped'; });
    video.addEventListener('play', () => { statusLeft.textContent = entry.clipName || 'Playing'; });
    video.addEventListener('pause', () => {
      if (!video.ended && video.currentTime > 0) statusLeft.textContent = 'Paused';
    });

    seek.addEventListener('pointerdown', () => { seek.dragging = true; });
    seek.addEventListener('pointerup', () => { seek.dragging = false; });
    seek.addEventListener('input', () => {
      if (!Number.isFinite(video.duration)) return;
      video.currentTime = Number(seek.value) || 0;
    });

    async function pickAndOpen() {
      let picked = null;
      try {
        const engine = window.dtmEngine;
        if (engine && engine.fs && engine.fs.pickMedia) picked = await engine.fs.pickMedia();
      } catch (e) { picked = null; }
      if (!picked) return;
      loadClip(entry, { url: picked.url, name: picked.name || picked.path });
    }

    function setMenu() {
      const menus = [
        { label: 'File', items: [
          { label: 'Open…', run: pickAndOpen },
          { label: 'Close', run: () => closeWindow(app) }
        ] },
        { label: 'View', items: [
          { label: 'Full Screen', run: () => { video.requestFullscreen && video.requestFullscreen().catch(() => {}); } },
          { label: 'Normal Size', run: () => toggleMaximize(app) }
        ] },
        { label: 'Play', items: [
          { label: 'Play', run: () => { video.play().catch(() => {}); } },
          { label: 'Pause', run: () => { video.pause(); } },
          { label: 'Stop', run: () => { video.pause(); video.currentTime = 0; } }
        ] },
        { label: 'Help', items: [
          { label: 'About Windows Media Player', run: () => { statusLeft.textContent = 'Windows Media Player 6.4 (Desktop Time Machine)'; } }
        ] }
      ];

      const closeAll = () => {
        menubar.querySelectorAll('.dtmwmp-menu-list').forEach((el) => { el.style.display = 'none'; });
      };

      let openList = null;
      menus.forEach((menu) => {
        const wrap = document.createElement('div');
        wrap.className = 'dtmwmp-menu';
        const label = document.createElement('button');
        label.className = 'dtmwmp-menu-title';
        label.textContent = menu.label;
        const list = document.createElement('div');
        list.className = 'dtmwmp-menu-list';
        list.style.display = 'none';
        menu.items.forEach((item) => {
          const row = document.createElement('button');
          row.className = 'dtmwmp-menu-item';
          row.textContent = item.label;
          row.addEventListener('click', (e) => {
            e.stopPropagation();
            closeAll();
            try { item.run(); } catch (err) {}
          });
          list.appendChild(row);
        });
        label.addEventListener('click', (e) => {
          e.stopPropagation();
          const wasOpen = openList === list && list.style.display !== 'none';
          closeAll();
          if (!wasOpen) { list.style.display = 'block'; openList = list; }
        });
        wrap.append(label, list);
        menubar.appendChild(wrap);
      });

      // Keep a reference so closeWindow can remove this document-level
      // listener; an anonymous one here would leak on every window close.
      entry.menuDismiss = (e) => {
        if (!menubar.contains(e.target)) closeAll();
      };
      document.addEventListener('pointerdown', entry.menuDismiss);
      win.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });
    }
    setMenu();

    focusWindow(app);
    notifySkin(app, true, false);

    if (clip && clip.url) loadClip(entry, clip);
  }

  function loadClip(entry, clip) {
    if (!entry || !clip || !clip.url) return;
    entry.clipName = clip.name || 'Media';
    entry.video.src = clip.url;
    try { entry.video.load(); } catch (e) {}
    entry.video.play().catch(() => {});
  }

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    // Only accept control messages from our own window (the desktop mirror) or
    // the active skin iframe. Guest webview content can reach window.top via
    // window.parent, so an unfiltered listener would let a remote page drive
    // the shell. Mirrors the guard in window-registry.js.
    const frame = skinFrame();
    const trusted = event.source === window || (frame && event.source === frame.contentWindow);
    if (!trusted) return;
    if (data.type === 'dtm:launch-webapp') {
      openWindow(data.app, data.url);
    } else if (data.type === 'dtm:webapp-park') {
      parkShellWindows();
    } else if (data.type === 'dtm:webapp-focus') {
      focusWindow(data.app);
    } else if (data.type === 'dtm:webapp-close') {
      closeWindow(data.app);
    } else if (data.type === 'dtm:safari-navigate') {
      openSafariWeb(data.windowId, data.url, data.rect, { newTab: data.newTab, tabId: data.tabId });
    } else if (data.type === 'dtm:safari-sync') {
      applySafariRect(data.windowId, data.rect);
    } else if (data.type === 'dtm:safari-action') {
      safariAction(data.windowId, data.action, data);
    } else if (data.type === 'dtm:safari-close') {
      closeSafariWeb(data.windowId);
    }
  });

  // Expose for diagnostics/tests.
  window.dtmShellApps = {
    open: openWindow,
    close: closeWindow,
    focus: focusWindow,
    isOpen: (app) => windows.has(app),
    listOpen: () => Array.from(windows.keys())
  };
})();
