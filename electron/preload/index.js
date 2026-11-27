/**
 * Desktop Time Machine - Preload Script
 * Safely exposes a controlled bridge to renderer scripts via contextBridge
 */

const { contextBridge, ipcRenderer } = require('electron');

const dtmBridge = {
  // System Info
  getSystemInfo: () => ipcRenderer.invoke('dtm:get-system-info'),
  getAccountPicture: () => ipcRenderer.invoke('dtm:system-account-picture'),

  // Legacy filesystem browsing (kept for backward compatibility with older skins)
  listDirectory: (dirPath) => ipcRenderer.invoke('dtm:list-directory', dirPath),

  // Real filesystem API — shared by every skin
  fs: {
    list: (dirPath) => ipcRenderer.invoke('dtm:fs-list', dirPath),
    stat: (targetPath) => ipcRenderer.invoke('dtm:fs-stat', targetPath),
    read: (targetPath) => ipcRenderer.invoke('dtm:fs-read', targetPath),
    readBinary: (targetPath) => ipcRenderer.invoke('dtm:fs-read-binary', targetPath),
    write: (targetPath, content) => ipcRenderer.invoke('dtm:fs-write', targetPath, content),
    writeBinary: (targetPath, data) => ipcRenderer.invoke('dtm:fs-write-binary', targetPath, data),
    mkdir: (targetPath) => ipcRenderer.invoke('dtm:fs-mkdir', targetPath),
    rename: (targetPath, newName) => ipcRenderer.invoke('dtm:fs-rename', targetPath, newName),
    copy: (srcPath, destPath) => ipcRenderer.invoke('dtm:fs-copy', srcPath, destPath),
    move: (srcPath, destPath) => ipcRenderer.invoke('dtm:fs-move', srcPath, destPath),
    remove: (targetPath) => ipcRenderer.invoke('dtm:fs-remove', targetPath),
    removeRecursive: (targetPath) => ipcRenderer.invoke('dtm:fs-remove-recursive', targetPath),
    exists: (targetPath) => ipcRenderer.invoke('dtm:fs-exists', targetPath),
    getDrives: () => ipcRenderer.invoke('dtm:fs-drives'),
    getSpecialFolders: () => ipcRenderer.invoke('dtm:fs-special-folders'),

    // Phase 4 — real desktop mirroring & system integration
    getDesktop: () => ipcRenderer.invoke('dtm:fs-desktop'),
    resolveShortcut: (targetPath) => ipcRenderer.invoke('dtm:fs-resolve-shortcut', targetPath),
    icon: (targetPath, size) => ipcRenderer.invoke('dtm:fs-icon', targetPath, size),
    recycle: (targetPath) => ipcRenderer.invoke('dtm:fs-recycle', targetPath),
    recycleList: () => ipcRenderer.invoke('dtm:fs-recycle-list'),
    recycleEmpty: () => ipcRenderer.invoke('dtm:fs-recycle-empty'),
    watch: (watchPath) => ipcRenderer.invoke('dtm:fs-watch', watchPath),
    unwatch: (subId) => ipcRenderer.invoke('dtm:fs-unwatch', subId),
    network: () => ipcRenderer.invoke('dtm:fs-network'),
    desktopLayout: () => ipcRenderer.invoke('dtm:fs-desktop-layout'),
    desktopLayoutReset: () => ipcRenderer.invoke('dtm:fs-desktop-layout-reset'),
    pickMedia: () => ipcRenderer.invoke('dtm:fs-pick-media'),
    pickMediaMany: () => ipcRenderer.invoke('dtm:fs-pick-media-many'),
    pickIcon: () => ipcRenderer.invoke('dtm:fs-pick-icon'),
    setShortcutIcon: (targetPath, iconPath) => ipcRenderer.invoke('dtm:fs-set-shortcut-icon', targetPath, iconPath)
  },

  // Retro "Internet Explorer": a docked, real Waterfox window driven over BiDi.
  waterfox: {
    status: () => ipcRenderer.invoke('dtm:waterfox-status'),
    // Installs Ungoogled Chromium if this machine has none, then brands it.
    ensure: () => ipcRenderer.invoke('dtm:browser-ensure'),
    open: (url) => ipcRenderer.invoke('dtm:waterfox-open', url),
    newTab: (url) => ipcRenderer.invoke('dtm:waterfox-new-tab', url),
    switchTab: (tabId) => ipcRenderer.invoke('dtm:waterfox-switch-tab', tabId),
    closeTab: (tabId) => ipcRenderer.invoke('dtm:waterfox-close-tab', tabId),
    getTabs: () => ipcRenderer.invoke('dtm:waterfox-get-tabs'),
    navigate: (url) => ipcRenderer.invoke('dtm:waterfox-navigate', url),
    reload: () => ipcRenderer.invoke('dtm:waterfox-reload'),
    history: (delta) => ipcRenderer.invoke('dtm:waterfox-history', delta),
    state: () => ipcRenderer.invoke('dtm:waterfox-state'),
    dock: (rect) => ipcRenderer.invoke('dtm:waterfox-dock', rect),
    show: () => ipcRenderer.invoke('dtm:waterfox-show'),
    hide: () => ipcRenderer.invoke('dtm:waterfox-hide'),
    raise: () => ipcRenderer.invoke('dtm:waterfox-raise'),
    close: () => ipcRenderer.invoke('dtm:waterfox-close')
  },

  // Real Windows taskbar mirror (pinned apps / running windows / tray items)
  getTaskbar: () => ipcRenderer.invoke('dtm:shell-taskbar'),
  activateWindow: (pid) => ipcRenderer.invoke('dtm:shell-activate-window', pid),
  invokeTrayItem: (name) => ipcRenderer.invoke('dtm:shell-tray-invoke', name),
  toggleTrayOverflow: () => ipcRenderer.invoke('dtm:shell-tray-overflow'),
  clickTrayOverflowAt: (x, y) => ipcRenderer.invoke('dtm:shell-tray-overflow-click', x, y),
  getVolume: () => ipcRenderer.invoke('dtm:system-volume-get'),
  setVolume: (level, muted) => ipcRenderer.invoke('dtm:system-volume-set', level, muted),
  openTerminal: (dirPath) => ipcRenderer.invoke('dtm:open-terminal', dirPath),
  runTerminal: (command, cwd) => ipcRenderer.invoke('dtm:terminal-run', command, cwd),
  launchTool: (toolId, dirPath) => ipcRenderer.invoke('dtm:terminal-launch-tool', toolId, dirPath),
  ptyStart: (toolId, dirPath, cols, rows) => ipcRenderer.invoke('dtm:pty-start', toolId, dirPath, cols, rows),
  ptyWrite: (id, data) => ipcRenderer.invoke('dtm:pty-write', id, data),
  ptyResize: (id, cols, rows) => ipcRenderer.invoke('dtm:pty-resize', id, cols, rows),
  ptyKill: (id) => ipcRenderer.invoke('dtm:pty-kill', id),

  // File / Path Execution
  openPath: (targetPath) => ipcRenderer.invoke('dtm:open-path', targetPath),

  // External Web Browsing
  openExternalUrl: (url) => ipcRenderer.invoke('dtm:open-external-url', url),

  // Application Launching
  launchProgram: (program) => ipcRenderer.invoke('dtm:launch-program', program),

  // Window Management
  toggleFullScreen: () => ipcRenderer.invoke('dtm:toggle-fullscreen'),
  minimizeWindow: () => ipcRenderer.invoke('dtm:minimize-window'),
  maximizeWindow: () => ipcRenderer.invoke('dtm:maximize-window'),
  exitApp: () => ipcRenderer.invoke('dtm:exit-app'),

  // Event subscription is limited to the two channels the application uses
  // for live desktop updates. A renderer must not be able to listen to every
  // main-process event.
  on: (channel, callback) => {
    const ALLOWED_EVENTS = ['dtm:fs-changed', 'dtm:fs-icons-changed', 'dtm:pty-data', 'dtm:pty-exit'];
    if (!ALLOWED_EVENTS.includes(channel)) throw new Error('Unsupported event channel');
    return ipcRenderer.on(channel, (_event, ...args) => callback(...args));
  },

  // Skin Management
  getAvailableSkins: () => ipcRenderer.invoke('dtm:get-available-skins'),

  // Manifest Validation
  validateManifest: (manifest, skinFolderName) => ipcRenderer.invoke('dtm:validate-manifest', manifest, skinFolderName)
};

// Expose safe API to the renderer process
// Files dragged in from Windows (Explorer, the real desktop) arrive as File
// objects, which only the preload can turn into host paths. The paths are sent
// to the page as a message; the desktop mirror copies them into place.
const { webUtils } = require('electron');
window.addEventListener('dragover', function (event) {
  const types = event.dataTransfer ? Array.from(event.dataTransfer.types || []) : [];
  if (types.includes('Files')) event.preventDefault();
}, true);
window.addEventListener('drop', function (event) {
  const files = event.dataTransfer && event.dataTransfer.files;
  if (!files || !files.length) return;
  event.preventDefault();
  const paths = Array.from(files).map(function (file) {
    try { return webUtils.getPathForFile(file); } catch (error) { return ''; }
  }).filter(Boolean);
  if (paths.length) window.postMessage({ type: 'dtm:file-drop', paths: paths, x: event.clientX, y: event.clientY }, '*');
}, true);

contextBridge.exposeInMainWorld('dtmPreload', dtmBridge);
