/**
 * Desktop Time Machine — Real Desktop Integration
 *
 * Backend helpers that live entirely in the Electron main process and are
 * reached only through validated IPC handlers. Every function operates on the
 * REAL Windows host filesystem and uses Windows shell APIs where practical.
 *
 * PowerShell scripts are built from single-quoted strings (concatenated with
 * '\n') so the backticks used by PowerShell escape sequences (e.g. `n) remain
 * literal and do NOT terminate a JavaScript template literal.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { isSafePath, isProtectedPath } = require('../security/permissions');

let _app = null;
function getApp() {
  if (!_app) {
    // eslint-disable-next-line global-require
    _app = require('electron').app;
  }
  return _app;
}

let _shell = null;
function getShell() {
  if (!_shell) {
    // eslint-disable-next-line global-require
    _shell = require('electron').shell;
  }
  return _shell;
}

const PS_TIMEOUT_MS = 15000;

function toBase64(text) {
  return Buffer.from(String(text), 'utf8').toString('base64');
}

function runPowerShell(script, expectJson = false) {
  return new Promise((resolve, reject) => {
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'Bypass',
      '-Command',
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script
    ];
    execFile('powershell.exe', args, {
      windowsHide: true,
      timeout: PS_TIMEOUT_MS,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024
    }, (err, stdout) => {
      if (err) return reject(err);
      const out = (stdout || '').trim();
      if (expectJson) {
        try { resolve(JSON.parse(out)); }
        catch (e) { reject(new Error('Could not parse shell response: ' + out)); }
        return;
      }
      resolve(out);
    });
  });
}

let _desktopCache = null;
let _desktopCacheAt = 0;
const DESKTOP_CACHE_TTL_MS = 30000;
const DESKTOP_DEBUG = process.env.DTM_DESKTOP_DEBUG === '1';

function debugLog(...args) {
  if (DESKTOP_DEBUG) console.log('[dtm:desktop]', ...args);
}

// ---------------------------------------------------------------------------
// Desktop known-folder discovery
//
// Historically this used a PowerShell + COM Shell.Application probe. On some
// hosts that call can hang forever (a blocked COM/shell provider), which made
// `dtm:fs-desktop` — and therefore every skin's desktop — wait indefinitely.
// Discovery is now registry-first with hard per-step timeouts and environment
// fallbacks, so it can never block the shared desktop mount.
// ---------------------------------------------------------------------------

const REG_QUERY_TIMEOUT_MS = 2500;
const DESKTOP_DISCOVERY_TIMEOUT_MS = 4000;

function withTimeout(promise, ms, fallback) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms))
  ]);
}

function expandEnvironmentVariables(value) {
  if (!value) return value;
  return String(value).replace(/%([^%]+)%/g, (match, name) => {
    // Windows environment variable names are case-insensitive.
    let v = process.env[name];
    if (v === undefined) {
      const upper = name.toUpperCase();
      const key = Object.keys(process.env).find((k) => k.toUpperCase() === upper);
      if (key) v = process.env[key];
    }
    return v === undefined ? match : v;
  });
}

function queryRegistryValue(keyPath, valueName) {
  const regExe = require('../security/permissions').getPinnedSystemBinary('reg.exe') ||
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  return new Promise((resolve) => {
    execFile(regExe, ['query', keyPath, '/v', valueName], {
      windowsHide: true,
      timeout: REG_QUERY_TIMEOUT_MS,
      encoding: 'utf8'
    }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      // Example line:
      //     Desktop    REG_EXPAND_SZ    C:\Users\Serge\OneDrive\Desktop
      for (const line of String(stdout).split(/\r?\n/)) {
        const m = line.match(/^\s*\S(?:.*?)\s{2,}(REG_[A-Z_]+)\s{2,}(.*)$/);
        if (m && m[2] !== undefined) return resolve(m[2].trim());
      }
      resolve(null);
    });
  });
}

function isExistingDirectory(p) {
  if (!p) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function firstExistingDirectory(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const expanded = path.resolve(expandEnvironmentVariables(candidate));
    if (isExistingDirectory(expanded)) return expanded;
  }
  return null;
}

function uniqueDirectories(list) {
  const seen = new Set();
  const out = [];
  for (const dir of list) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    const key = resolved.toLowerCase().replace(/[\\/]+$/, '');
    if (seen.has(key)) continue;
    if (!isExistingDirectory(resolved)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

async function getDesktopPaths() {
  if (_desktopCache && (Date.now() - _desktopCacheAt) < DESKTOP_CACHE_TTL_MS) return _desktopCache;
  const started = Date.now();

  const home = os.homedir();
  const userProfile = process.env.USERPROFILE || home;
  const publicRoot = process.env.PUBLIC || path.join(path.parse(home).root || 'C:\\', 'Users', 'Public');
  const oneDriveRoots = [
    process.env.OneDrive,
    process.env.OneDriveConsumer,
    process.env.OneDriveCommercial
  ].filter(Boolean);

  let registryUserDesktop = null;
  let registryCommonDesktop = null;
  try {
    const discovered = await withTimeout(Promise.all([
      queryRegistryValue('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', 'Desktop'),
      queryRegistryValue('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', 'Common Desktop')
    ]), DESKTOP_DISCOVERY_TIMEOUT_MS, [null, null]);
    registryUserDesktop = discovered && discovered[0];
    registryCommonDesktop = discovered && discovered[1];
  } catch {
    // Registry lookup is best-effort; environment fallbacks below always run.
  }

  const userCandidates = [
    registryUserDesktop && expandEnvironmentVariables(registryUserDesktop),
    path.join(userProfile, 'Desktop'),
    ...oneDriveRoots.map((root) => path.join(root, 'Desktop')),
    path.join(home, 'Desktop')
  ];

  const commonCandidates = [
    registryCommonDesktop && expandEnvironmentVariables(registryCommonDesktop),
    path.join(publicRoot, 'Desktop'),
    path.join('C:\\Users\\Public', 'Desktop')
  ];

  const all = uniqueDirectories([...userCandidates, ...commonCandidates]);
  const user = firstExistingDirectory(userCandidates) || path.resolve(path.join(userProfile, 'Desktop'));
  const common = firstExistingDirectory(commonCandidates);

  _desktopCache = {
    user: path.resolve(user),
    public: common ? path.resolve(common) : null,
    oneDrive: oneDriveRoots.length ? path.resolve(oneDriveRoots[0]) : null,
    all
  };
  _desktopCacheAt = Date.now();
  debugLog('discovery', {
    ms: _desktopCacheAt - started,
    registryUserDesktop,
    registryCommonDesktop,
    user: _desktopCache.user,
    public: _desktopCache.public,
    all: _desktopCache.all
  });
  return _desktopCache;
}

async function resolveShortcut(shortcutPath) {
  const resolved = path.resolve(shortcutPath);
  if (!isSafePath(resolved)) throw new Error('Access denied: shortcut path outside permitted boundaries');

  // Internet shortcuts (.url) are INI files, not WScript shortcuts. Reading the
  // URL directly is fast and avoids spawning PowerShell for the common case.
  if (/\.url$/i.test(resolved)) {
    let text = '';
    try { text = await fsp.readFile(resolved, 'utf8'); } catch { text = ''; }
    const urlMatch = text.match(/^\s*URL\s*=\s*(.+?)\s*$/mi);
    const iconMatch = text.match(/^\s*IconFile\s*=\s*(.+?)\s*$/mi);
    const target = urlMatch ? urlMatch[1] : null;
    return {
      target,
      arguments: '',
      workingDirectory: '',
      description: '',
      icon: iconMatch ? iconMatch[1] : '',
      exists: true,
      targetExists: !!target,
      kind: 'url'
    };
  }

  // Native .lnk parsing is instant; the WScript fallback below only runs for
  // links the native reader rejects (corrupt links, unusual link formats).
  if (/\.lnk$/i.test(resolved)) {
    try {
      const sc = getShell().readShortcutLink(resolved);
      let targetExists = false;
      if (sc && sc.target) {
        try { targetExists = fs.existsSync(sc.target); } catch { targetExists = false; }
      }
      return {
        target: sc.target || null,
        arguments: sc.args || '',
        workingDirectory: sc.cwd || '',
        description: sc.description || '',
        icon: sc.icon || '',
        exists: true,
        targetExists,
        kind: 'lnk'
      };
    } catch (err) {
      // Fall through to the WScript.Shell probe.
    }
  }

  const b64 = toBase64(resolved);
  const script =
    '$bytes = [System.Convert]::FromBase64String(\'' + b64 + '\')\n' +
    '$p = [System.Text.Encoding]::UTF8.GetString($bytes)\n' +
    '$ws = New-Object -ComObject WScript.Shell\n' +
    '$sc = $ws.CreateShortcut($p)\n' +
    '$exists = Test-Path $p\n' +
    '$targetExists = $false\n' +
    'if ($sc.TargetPath) { try { $targetExists = Test-Path $sc.TargetPath } catch { $targetExists = $false } }\n' +
    '$obj = [PSCustomObject]@{\n' +
    '  target = $sc.TargetPath\n' +
    '  arguments = $sc.Arguments\n' +
    '  workingDirectory = $sc.WorkingDirectory\n' +
    '  description = $sc.Description\n' +
    '  exists = $exists\n' +
    '  targetExists = $targetExists\n' +
    '}\n' +
    '$obj | ConvertTo-Json -Compress\n';

  const json = await runPowerShell(script, true);
  return {
    target: json.target || null,
    arguments: json.arguments || '',
    workingDirectory: json.workingDirectory || '',
    description: json.description || '',
    exists: !!json.exists,
    targetExists: !!json.targetExists
  };
}

// Chromium writes shortcuts that Electron's readShortcutLink refuses to parse,
// so the Shell Link header is walked directly to reach the icon string.
function readLinkIconLocation(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  if (buf.length < 76 || buf.readUInt32LE(0) !== 0x0000004c) return null;
  const flags = buf.readUInt32LE(20);
  let offset = 76;
  if (flags & 0x1) {
    if (offset + 2 > buf.length) return null;
    offset += 2 + buf.readUInt16LE(offset);
  }
  if (flags & 0x2) {
    if (offset + 4 > buf.length) return null;
    const size = buf.readUInt32LE(offset);
    if (size < 4) return null;
    offset += size;
  }
  const unicode = (flags & 0x80) !== 0;
  function readString() {
    if (offset + 2 > buf.length) return null;
    const count = buf.readUInt16LE(offset);
    offset += 2;
    const bytes = count * (unicode ? 2 : 1);
    if (offset + bytes > buf.length) return null;
    const value = unicode
      ? buf.toString('utf16le', offset, offset + bytes)
      : buf.toString('latin1', offset, offset + bytes);
    offset += bytes;
    return value;
  }
  const order = [];
  if (flags & 0x4) order.push('name');
  if (flags & 0x8) order.push('relativePath');
  if (flags & 0x10) order.push('workingDir');
  if (flags & 0x20) order.push('arguments');
  if (flags & 0x40) order.push('iconLocation');
  let iconLocation = null;
  for (const field of order) {
    const value = readString();
    if (value == null) return null;
    if (field === 'iconLocation') iconLocation = value;
  }
  return iconLocation || null;
}

// Shortcut IconLocation values look like "C:\\Icons\\ie.ico,0" and may use
// environment variables, so tidy them up before handing them to the shell.
function shortcutIconPath(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^"|"$/g, '').replace(/,\s*-?\d+\s*$/, '').trim();
  if (!cleaned) return null;
  const expanded = cleaned.replace(/%([^%]+)%/g, (match, name) => process.env[name] || match);
  try {
    if (!fs.existsSync(expanded)) return null;
    if (!isSafePath(expanded)) return null;
  } catch {
    return null;
  }
  return expanded;
}

// The file whose artwork actually gets drawn for a desktop item: a shortcut's
// own IconLocation when it has one, otherwise its target. Callers can watch this
// path so artwork edited in place is noticed without touching the desktop.
async function getIconSource(filePath) {
  const resolved = path.resolve(filePath);
  if (!isSafePath(resolved)) return null;

  let iconPath = resolved;
  if (/\.lnk$/i.test(resolved)) {
    // Read the shortcut natively — resolving every link through PowerShell made
    // a full desktop of icons take tens of seconds.
    let details = null;
    try { details = getShell().readShortcutLink(resolved); } catch {
      // fall back to the link file itself
    }
    // Explorer draws a shortcut with its own IconLocation when it has one, which
    // is how the retro "Internet Explorer" keeps its logo over Chromium's.
    const declared = (details && details.icon) || readLinkIconLocation(resolved);
    const custom = shortcutIconPath(declared);
    if (custom) iconPath = custom;
    else if (details && details.target && isSafePath(details.target) && fs.existsSync(details.target)) {
      iconPath = details.target;
    }
  } else if (/\.url$/i.test(resolved)) {
    try {
      const sc = await resolveShortcut(resolved);
      const target = sc && sc.target;
      if (target && /^[a-zA-Z]:\\/.test(target) && isSafePath(target) && fs.existsSync(target)) {
        iconPath = target;
      }
    } catch {
      // fall back to the link file itself
    }
  }

  return iconPath;
}

// Electron's shell lookup answers with a canned "generic application" icon for
// a lot of executables (notepad.exe included), which made a desktop full of
// identical blank icons. The canned answer is fingerprinted once per size so it
// can be replaced with an icon extracted by Windows itself.
const genericIconCache = new Map();
const extractedIconCache = new Map();
const EXTRACTED_ICON_LIMIT = 500;

async function genericIconUrl(size) {
  const key = String(size);
  if (genericIconCache.has(key)) return genericIconCache.get(key);
  let url = null;
  try {
    const probe = path.join(os.tmpdir(), 'dtm-icon-probe-not-a-real-file.exe');
    url = (await getApp().getFileIcon(probe, { size })).toDataURL();
  } catch { url = null; }
  genericIconCache.set(key, url);
  return url;
}

// System.Drawing reads the icon resource directly, so it handles the modern
// PNG-compressed frames Electron cannot decode. Cached per file mtime.
async function extractShellIcon(filePath) {
  const key = String(filePath).toLowerCase();
  let mtime = 0;
  try { mtime = (await fsp.stat(filePath)).mtimeMs; } catch { return null; }
  const cached = extractedIconCache.get(key);
  if (cached && cached.mtime === mtime) return cached.url;

  const b64 = toBase64(filePath);
  const script =
    'Add-Type -AssemblyName System.Drawing\n' +
    '$p = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String(\'' + b64 + '\'))\n' +
    '$ico = [System.Drawing.Icon]::ExtractAssociatedIcon($p)\n' +
    'if (-not $ico) { exit 1 }\n' +
    '$ms = New-Object System.IO.MemoryStream\n' +
    '$ico.ToBitmap().Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)\n' +
    '[Console]::Out.Write([System.Convert]::ToBase64String($ms.ToArray()))\n';

  let url = null;
  try {
    const out = String(await withTimeout(runPowerShell(script), 6000, '') || '').trim();
    if (out && /^[A-Za-z0-9+/=]+$/.test(out) && out.length > 200) {
      url = 'data:image/png;base64,' + out;
    }
  } catch { url = null; }

  if (extractedIconCache.size > EXTRACTED_ICON_LIMIT) extractedIconCache.clear();
  extractedIconCache.set(key, { mtime, url });
  return url;
}

async function getFileIcon(filePath, size = 32) {
  const resolved = path.resolve(filePath);
  if (!isSafePath(resolved)) throw new Error('Access denied: icon path outside permitted boundaries');

  const iconPath = (await getIconSource(resolved)) || resolved;

  // The shell API cannot decode a standalone .ico, so read its bytes instead.
  // Sending the bytes (rather than a file:// URL) keeps the artwork current: a
  // re-drawn .ico is picked up on the next request with no cached copy in the
  // way, so a shortcut re-pointed at new art needs no app restart.
  if (/\.ico$/i.test(iconPath)) {
    try {
      const buf = await fsp.readFile(iconPath);
      if (buf.length && buf.length <= 4 * 1024 * 1024) {
        return 'data:image/x-icon;base64,' + buf.toString('base64');
      }
    } catch {
      // Unreadable icon file: fall back to the shell's own icon below.
    }
  }

  const app = getApp();
  const nativeImage = await app.getFileIcon(iconPath, { size });
  const url = nativeImage.toDataURL();
  if (/^data:image\//.test(url) && url === await genericIconUrl(size)) {
    const extracted = await extractShellIcon(iconPath);
    if (extracted) return extracted;
  }
  return url;
}

// Explorer's Properties > Change Icon writes the shortcut's IconLocation. Do
// the same through the shell so every other field of the link is preserved.
async function setShortcutIcon(shortcutPath, iconPath) {
  const link = path.resolve(shortcutPath);
  const icon = path.resolve(iconPath);
  if (!/\.lnk$/i.test(link)) throw new Error('Only shortcuts can carry a custom icon');
  if (!isSafePath(link) || !isSafePath(icon)) {
    throw new Error('Access denied: path outside permitted boundaries');
  }
  if (isProtectedPath(link, { destructive: true })) {
    throw new Error('Access denied: this location is protected');
  }
  try { await fsp.access(link); } catch { throw new Error('Not found: ' + link); }
  try { await fsp.access(icon); } catch { throw new Error('Icon not found: ' + icon); }

  const quote = (value) => value.replace(/'/g, "''");
  const script =
    '$ws = New-Object -ComObject WScript.Shell\n' +
    "$sc = $ws.CreateShortcut('" + quote(link) + "')\n" +
    "$sc.IconLocation = '" + quote(icon) + ",0'\n" +
    '$sc.Save()\n' +
    "'OK'\n";
  try {
    await runPowerShell(script);
  } catch (err) {
    throw new Error('Could not change icon: ' + err.message);
  }
  // Any cached listing would still describe the old artwork.
  _desktopCache = null;
  _desktopCacheAt = 0;
  return { success: true, link, icon };
}

async function recycleItem(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!isSafePath(resolved)) throw new Error('Access denied: path outside permitted boundaries');
  if (isProtectedPath(resolved, { destructive: true })) throw new Error('Access denied: this location is protected');

  try {
    await fsp.access(resolved);
  } catch {
    throw new Error('Not found: ' + resolved);
  }

  const b64 = toBase64(resolved);
  let stat;
  try {
    stat = await fsp.stat(resolved);
  } catch {
    throw new Error('Not found: ' + resolved);
  }
  // DeleteFile only handles files; directories need DeleteDirectory.
  const recycleCall = stat.isDirectory() ? 'DeleteDirectory' : 'DeleteFile';
  const script =
    'Add-Type -AssemblyName Microsoft.VisualBasic\n' +
    '$bytes = [System.Convert]::FromBase64String(\'' + b64 + '\')\n' +
    '$p = [System.Text.Encoding]::UTF8.GetString($bytes)\n' +
    '[Microsoft.VisualBasic.FileIO.FileSystem]::' + recycleCall + '(\n' +
    '  $p,\n' +
    '  [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,\n' +
    '  [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin\n' +
    ')\n' +
    "'OK'\n";

  try {
    await runPowerShell(script);
    return { success: true, path: resolved, recycled: true };
  } catch (err) {
    throw new Error('Could not move to Recycle Bin: ' + err.message);
  }
}

async function listRecycleBin() {
  const script =
    '$shell = New-Object -ComObject Shell.Application\n' +
    '$bin = $shell.Namespace(0xA)\n' +
    'if (-not $bin) { \'[]\'; exit }\n' +
    '$items = @()\n' +
    'foreach ($item in $bin.Items()) {\n' +
    '  $delFrom = \'\'\n' +
    '  try { $delFrom = $item.ExtendedProperty(\'System.Recycle.DeletedFrom\') } catch {}\n' +
    '  $size = 0\n' +
    '  try { $size = $item.Size } catch {}\n' +
    '  $items += [PSCustomObject]@{\n' +
    '    name = $item.Name\n' +
    '    path = $item.Path\n' +
    '    size = $size\n' +
    '    deletedFrom = $delFrom\n' +
    '  }\n' +
    '}\n' +
    '$items | ConvertTo-Json -Compress\n';

  try {
    const json = await runPowerShell(script, true);
    return Array.isArray(json) ? json : [];
  } catch {
    return [];
  }
}

async function emptyRecycleBin() {
  const script =
    '$shell = New-Object -ComObject Shell.Application\n' +
    '$bin = $shell.Namespace(0xA)\n' +
    'if ($bin) {\n' +
    '  $bin.Items() | ForEach-Object { try { $_.InvokeVerb(\'Delete\') } catch {} }\n' +
    '}\n' +
    "'OK'\n";

  try {
    await runPowerShell(script);
    return { success: true };
  } catch (err) {
    throw new Error('Could not empty Recycle Bin: ' + err.message);
  }
}

const DRIVE_TYPE_MAP = {
  0: 'Unknown',
  2: 'Removable',
  3: 'Fixed',
  4: 'Network',
  5: 'CD-ROM',
  6: 'RAM Disk'
};

async function getEnhancedDrives() {
  const fallback = scanDrivesNode();
  try {
    const script =
      'Get-CimInstance Win32_LogicalDisk | ForEach-Object {\n' +
      '  [PSCustomObject]@{\n' +
      '    letter = $_.DeviceID.TrimEnd(\':\')\n' +
      '    label = $_.VolumeName\n' +
      '    type = $_.DriveType\n' +
      '    total = $_.Size\n' +
      '    free = $_.FreeSpace\n' +
      '  }\n' +
      '} | ConvertTo-Json -Compress\n';

    const json = await runPowerShell(script, true);
    const list = Array.isArray(json) ? json : (json ? [json] : []);
    return list.map((d) => ({
      letter: d.letter,
      path: d.letter + ':\\',
      label: d.label && d.label.length ? d.letter + ': (' + d.label + ')' : d.letter + ':',
      rawLabel: d.label || '',
      type: DRIVE_TYPE_MAP[d.type] || 'Unknown',
      totalBytes: Number(d.total) || 0,
      freeBytes: Number(d.free) || 0,
      available: true
    }));
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Network Neighborhood — mapped drives, this PC's shares, UNC browsing.
// ---------------------------------------------------------------------------
async function getNetworkLocations() {
  const computerName = process.env.COMPUTERNAME || os.hostname();

  // The three probes are independent — run them together so a slow or
  // unavailable SMB provider cannot serialize the whole window.
  const [mappingJson, shareJson, allDrives] = await Promise.all([
    withTimeout(runPowerShell(
      'Get-SmbMapping | ForEach-Object {\n' +
      '  [PSCustomObject]@{ local = $_.LocalPath; remote = $_.RemotePath; status = "" + $_.Status }\n' +
      '} | ConvertTo-Json -Compress\n', true), 4000, null).catch(() => null),
    withTimeout(runPowerShell(
      'Get-SmbShare | Where-Object { -not $_.Special } | ForEach-Object {\n' +
      '  [PSCustomObject]@{ name = $_.Name; local = $_.Path; description = "" + $_.Description }\n' +
      '} | ConvertTo-Json -Compress\n', true), 4000, null).catch(() => null),
    withTimeout(getEnhancedDrives(), 4000, []).catch(() => [])
  ]);

  const toList = (json) => (Array.isArray(json) ? json : (json ? [json] : []));

  const mappings = toList(mappingJson).filter(Boolean).map((m) => ({
    localPath: m.local || null,
    remotePath: m.remote || null,
    status: m.status || ''
  }));

  const shares = toList(shareJson).filter(Boolean).map((s) => ({
    name: s.name,
    path: '\\\\' + computerName + '\\' + s.name,
    localPath: s.local || null,
    description: s.description || ''
  }));

  const drives = (Array.isArray(allDrives) ? allDrives : []).filter((d) => d && d.type === 'Network');

  return { computerName, mappings, shares, drives };
}

// ---------------------------------------------------------------------------
// Real Windows taskbar mirror — pinned apps, running windows, tray items.
// ---------------------------------------------------------------------------

async function listPinnedTaskbarApps() {
  const dirs = [];
  if (process.env.APPDATA) {
    dirs.push(path.join(process.env.APPDATA, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'));
  }
  if (process.env.PROGRAMDATA) {
    dirs.push(path.join(process.env.PROGRAMDATA, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'));
  }

  const out = [];
  const seen = new Set();
  for (const dir of dirs) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(lnk|url)$/i.test(entry.name)) continue;
      const key = entry.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const fullPath = path.join(dir, entry.name);
      let icon = null;
      try { icon = await getFileIcon(fullPath, 16); } catch { icon = null; }
      out.push({ name: entry.name.replace(/\.(lnk|url)$/i, ''), path: fullPath, icon });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return out;
}

// Only windows observed in the latest enumeration may be activated.
let _lastWindowPids = new Set();

async function listRunningWindows() {
  try {
    const script =
      '$items = @()\n' +
      'Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne "" } | ForEach-Object {\n' +
      '  $exe = $null\n' +
      '  try { $exe = $_.Path } catch { }\n' +
      '  $items += [PSCustomObject]@{ pid = $_.Id; name = $_.ProcessName; title = $_.MainWindowTitle; path = $exe }\n' +
      '}\n' +
      'ConvertTo-Json -InputObject @($items) -Compress\n';
    const json = await withTimeout(runPowerShell(script, true), 5000, null);
    const list = Array.isArray(json) ? json : (json ? [json] : []);
    const windows = [];
    for (const w of list) {
      if (!w || !w.pid || !w.title) continue;
      // The host shell window itself is not a "real app" in the mirror.
      if (w.title === 'Desktop Time Machine') continue;
      let icon = null;
      if (w.path) { try { icon = await getFileIcon(w.path, 16); } catch { icon = null; } }
      windows.push({
        pid: Number(w.pid),
        processName: w.name || '',
        title: w.title,
        path: w.path || null,
        icon
      });
    }
    windows.sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
    _lastWindowPids = new Set(windows.map((w) => w.pid));
    return windows;
  } catch {
    _lastWindowPids = new Set();
    return [];
  }
}

// Shell flyout buttons are hosted by explorer.exe, whose icon is a plain
// folder, so their art has to come from name matching instead.
function shellTrayKind(name) {
  const n = String(name || '').toLowerCase();
  if (/network|wi-?fi|wireless|ethernet|wlan|airplane|internet access/.test(n)) return 'network';
  if (/volume|sound|audio|speaker|mute/.test(n)) return 'volume';
  if (/battery|power/.test(n)) return 'battery';
  if (/security|shield|defender|virus|threat/.test(n)) return 'security';
  if (/bluetooth/.test(n)) return 'bluetooth';
  if (/notification|action center/.test(n)) return 'notification';
  if (/input indicator|keyboard|language/.test(n)) return 'input';
  return 'other';
}

const SHELL_TRAY_OWNERS = /^(explorer|ShellExperienceHost|StartMenuExperienceHost|SystemSettings|TextInputHost)$/i;

async function listTrayItems() {
  try {
    const script =
      'Add-Type -AssemblyName UIAutomationClient\n' +
      'Add-Type -AssemblyName UIAutomationTypes\n' +
      '$items = @()\n' +
      '$root = [System.Windows.Automation.AutomationElement]::RootElement\n' +
      '$condClass = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "TrayNotifyWnd")\n' +
      '$tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $condClass)\n' +
      'if (-not $tray) { $tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condClass) }\n' +
      'if ($tray) {\n' +
      '  $all = $tray.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)\n' +
      '  $seen = @{}\n' +
      '  foreach ($b in $all) {\n' +
      '    $n = $b.Current.Name\n' +
      '    $cls = $b.Current.ClassName\n' +
      '    if (-not $n) { continue }\n' +
      '    if ($cls -eq "TrayClockWClass" -or $cls -eq "TrayShowDesktopButtonWClass") { continue }\n' +
      '    if ($n -match "^System Clock") { continue }\n' +
      '    if ($seen.ContainsKey($n)) { continue }\n' +
      '    $seen[$n] = $true\n' +
      '    $ownerId = $b.Current.ProcessId\n' +
      '    $exe = $null\n' +
      '    $pn = ""\n' +
      '    try { $proc = [System.Diagnostics.Process]::GetProcessById($ownerId); $pn = $proc.ProcessName; $exe = $proc.MainModule.FileName } catch { }\n' +
      '    $items += [PSCustomObject]@{ name = $n; owner = $ownerId; process = $pn; path = $exe }\n' +
      '  }\n' +
      '}\n' +
      'ConvertTo-Json -InputObject @($items) -Compress\n';
    const json = await withTimeout(runPowerShell(script, true), 5000, null);
    const list = Array.isArray(json) ? json : (json ? [json] : []);
    const items = [];
    for (const t of list) {
      if (!t || !t.name) continue;
      const kind = shellTrayKind(t.name);
      const shellOwned = SHELL_TRAY_OWNERS.test(t.process || '');
      let icon = null;
      if (kind === 'other' && !shellOwned && t.path) {
        try { icon = await getFileIcon(t.path, 16); } catch { icon = null; }
      }
      items.push({ name: t.name, pid: Number(t.owner) || null, processName: t.process || '', kind, icon });
    }
    return items;
  } catch {
    return [];
  }
}

async function toggleTrayOverflow() {
  const script =
    'Add-Type -AssemblyName UIAutomationClient\n' +
    'Add-Type -AssemblyName UIAutomationTypes\n' +
    'Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms @\'\n' +
    'using System;\n' +
    'using System.Runtime.InteropServices;\n' +
    'using System.Drawing;\n' +
    'using System.Drawing.Imaging;\n' +
    'using System.IO;\n' +
    'using System.Windows.Forms;\n' +
    'public class Cap {\n' +
    '  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }\n' +
    '  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);\n' +
    '  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint n);\n' +
    '  public static string Capture(IntPtr hwnd) {\n' +
    '    RECT rc; GetWindowRect(hwnd, out rc);\n' +
    '    int w = rc.Right-rc.Left; int h = rc.Bottom-rc.Top;\n' +
    '    if (w<=0 || h<=0) return "";\n' +
    '    using (var bmp = new Bitmap(w,h)) {\n' +
    '      using (var g = Graphics.FromImage(bmp)) {\n' +
    '        var hdc = g.GetHdc();\n' +
    '        PrintWindow(hwnd, hdc, 0);\n' +
    '        g.ReleaseHdc(hdc);\n' +
    '      }\n' +
    '      using (var ms = new MemoryStream()) { bmp.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray()); }\n' +
    '    }\n' +
    '  }\n' +
    '}\n' +
    '\'@\n' +
    '$root = [System.Windows.Automation.AutomationElement]::RootElement\n' +
    '$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "TrayNotifyWnd")\n' +
    '$tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)\n' +
    'if (-not $tray) { throw "tray not found" }\n' +
    '$all = $tray.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)\n' +
    '$chev = $null\n' +
    'foreach ($b in $all) { if ($b.Current.ClassName -eq "Button") { $chev = $b; break } }\n' +
    'if (-not $chev) { throw "chevron not found" }\n' +
    '$hwnd = $chev.Current.NativeWindowHandle\n' +
    'if ($hwnd -eq 0) { throw "no hwnd" }\n' +
    'Add-Type -MemberDefinition \'[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);\' -Name U -Namespace Dtm\n' +
    '$before = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "NotifyIconOverflowWindow")))\n' +
    '$wasOpen = ($before -ne $null)\n' +
    '[Dtm.U]::SendMessage([IntPtr]$hwnd, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null\n' +
    'Start-Sleep -Milliseconds 900\n' +
    '$after = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "NotifyIconOverflowWindow")))\n' +
    'if ($after -ne $null -and -not $wasOpen) {\n' +
    '  $img = [Cap]::Capture($after.Current.NativeWindowHandle)\n' +
    '  $o = @{ success = $true; open = $true; image = ("data:image/png;base64," + $img) }\n' +
    '} elseif ($after -eq $null) {\n' +
    '  $o = @{ success = $true; open = $false; image = $null }\n' +
    '} else {\n' +
    '  $o = @{ success = $true; open = $true; image = $null }\n' +
    '}\n' +
    '$o | ConvertTo-Json -Compress\n';
  try {
    const json = await withTimeout(runPowerShell(script, true), 8000, null);
    return json || { success: true };
  } catch (e) {
    throw new Error((e && e.message) ? e.message : 'Could not toggle notification area overflow');
  }
}

let _taskbarCache = null;
let _taskbarCacheAt = 0;

async function getTaskbarState() {
  if (_taskbarCache && (Date.now() - _taskbarCacheAt) < 5000) return _taskbarCache;
  const [pinned, windows, tray] = await Promise.all([
    listPinnedTaskbarApps(),
    listRunningWindows(),
    listTrayItems()
  ]);
  _taskbarCache = { pinned, windows, tray };
  _taskbarCacheAt = Date.now();
  return _taskbarCache;
}

async function activateWindow(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid window process');
  if (!_lastWindowPids.has(id)) throw new Error('That window is no longer running');
  // AppActivate alone often fails to raise a minimized window or to steal
  // focus from the foreground app; restore + SetForegroundWindow is reliable.
  const script =
    '$p = Get-Process -Id ' + id + ' -ErrorAction SilentlyContinue\n' +
    'if (-not $p) { throw \'process gone\' }\n' +
    '$h = $p.MainWindowHandle\n' +
    'if ($h -eq 0) { throw \'no window handle\' }\n' +
    'if (-not ([System.Management.Automation.PSTypeName]"Dtm.W").Type) { Add-Type -MemberDefinition \'[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);\' -Name W -Namespace Dtm }\n' +
    '[Dtm.W]::ShowWindowAsync($h, 9) | Out-Null\n' +
    '[Dtm.W]::SetForegroundWindow($h) | Out-Null\n';
  await runPowerShell(script);
  return { success: true, pid: id };
}

// Opens an interactive shell in a validated folder. The command string is
// constant — the directory travels through an environment variable — so no
// user-controlled text is ever parsed by the shell.
async function openTerminal(dirPath) {
  const resolved = path.resolve(dirPath || os.homedir());
  if (!isSafePath(resolved)) throw new Error('Access denied: terminal path outside permitted boundaries');
  let stat;
  try { stat = await fsp.stat(resolved); } catch { throw new Error('Folder not found: ' + resolved); }
  if (!stat.isDirectory()) throw new Error('Terminal path is not a folder');
  if (process.platform !== 'win32') throw new Error('Terminal launch is only supported on Windows');

  const env = { ...process.env, DTM_TERM_CWD: resolved };
  const options = { cwd: resolved, env, detached: true, stdio: 'ignore', windowsHide: false };

  // A GUI process cannot hand a console to a child directly, so `start` creates
  // the console window. The directory still travels via the environment, never
  // as shell text.
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const comspec = process.env.ComSpec || path.join(systemRoot, 'System32', 'cmd.exe');
  spawn(comspec, [
    '/c', 'start', '', 'powershell.exe',
    '-NoExit', '-Command', 'Set-Location -LiteralPath $env:DTM_TERM_CWD'
  ], options).unref();
  return { success: true, path: resolved, terminal: 'powershell' };
}

// Fixed allowlist of CLI tools the skin Terminal may start. The renderer only
// sends a key; the command text here is constant, so no renderer-supplied text
// ever reaches a shell. Each tool opens in its own PowerShell console window.
const LAUNCHABLE_TOOLS = Object.freeze({
  claude: 'claude',
  hermes: 'hermes'
});

async function launchTool(toolId, dirPath) {
  if (typeof toolId !== 'string' || !Object.prototype.hasOwnProperty.call(LAUNCHABLE_TOOLS, toolId)) {
    throw new Error('Unknown tool: ' + String(toolId));
  }
  if (process.platform !== 'win32') throw new Error('Tool launch is only supported on Windows');
  const resolved = path.resolve(dirPath || os.homedir());
  if (!isSafePath(resolved)) throw new Error('Access denied: terminal path outside permitted boundaries');
  let stat;
  try { stat = await fsp.stat(resolved); } catch { throw new Error('Folder not found: ' + resolved); }
  if (!stat.isDirectory()) throw new Error('Terminal path is not a folder');

  const env = { ...process.env, DTM_TERM_CWD: resolved };
  const options = { cwd: resolved, env, detached: true, stdio: 'ignore', windowsHide: false };
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const comspec = process.env.ComSpec || path.join(systemRoot, 'System32', 'cmd.exe');
  // The command string is built only from the constant allowlist value above.
  const script = `Set-Location -LiteralPath $env:DTM_TERM_CWD; & ${LAUNCHABLE_TOOLS[toolId]}`;
  const child = spawn(comspec, [
    '/c', 'start', '', 'powershell.exe', '-NoExit', '-Command', script
  ], options);
  child.on('error', () => {});
  child.unref();
  return { success: true, tool: toolId, path: resolved };
}

// The in-skin Command Prompt deliberately does NOT execute an arbitrary
// renderer-supplied string in a host shell. A compromised skin or injected
// script could otherwise run commands as the current Windows user. Only a
// small, side-effect-free command set is implemented here, entirely in the
// main process, with validated paths.
const MAX_TERMINAL_COMMAND = 2000;
const MAX_TERMINAL_OUTPUT = 200 * 1024;
const TERMINAL_COMMANDS = Object.freeze([
  'help', 'ver', 'date', 'time', 'echo', 'pwd', 'whoami', 'dir', 'type'
]);

async function runTerminalCommand(command, cwd) {
  if (typeof command !== 'string' || !command.trim()) throw new Error('Command must be a non-empty string');
  if (command.length > MAX_TERMINAL_COMMAND) throw new Error('Command is too long');
  if (command.includes('\0')) throw new Error('Invalid command');
  // Shell metacharacters must never reach a host command, even for a safe verb.
  if (/[|&;<>`]/.test(command)) {
    return { stdout: '', stderr: 'Shell metacharacters are not supported.\r\n', code: 1 };
  }

  const resolved = path.resolve(cwd || os.homedir());
  if (!isSafePath(resolved)) throw new Error('Access denied: terminal path outside permitted boundaries');
  let stat;
  try { stat = await fsp.stat(resolved); } catch { throw new Error('Folder not found: ' + resolved); }
  if (!stat.isDirectory()) throw new Error('Terminal path is not a folder');

  const parts = command.trim().split(/\s+/);
  const verb = parts[0].toLowerCase();
  const output = { stdout: '', stderr: '', code: 0 };

  if (!TERMINAL_COMMANDS.includes(verb)) {
    output.stderr = `'${verb}' is not a supported command. Type HELP for the command list.`;
    output.code = 1;
    return output;
  }

  switch (verb) {
    case 'help':
      output.stdout = 'Supported commands: ' + TERMINAL_COMMANDS.join(', ') + '\r\n';
      break;
    case 'ver':
      output.stdout = 'Desktop Time Machine Command Prompt [Version 1.0]\r\n';
      break;
    case 'date':
      output.stdout = new Date().toLocaleDateString() + '\r\n';
      break;
    case 'time':
      output.stdout = new Date().toLocaleTimeString() + '\r\n';
      break;
    case 'echo':
      output.stdout = parts.slice(1).join(' ') + '\r\n';
      break;
    case 'pwd':
      output.stdout = resolved + '\r\n';
      break;
    case 'whoami':
      output.stdout = os.userInfo().username + '\r\n';
      break;
    case 'dir': {
      const entries = await fsp.readdir(resolved, { withFileTypes: true });
      const lines = [
        ' Directory of ' + resolved,
        '',
        ...entries.map((entry) => `${entry.isDirectory() ? '<DIR>' : '     '} ${entry.name}`),
        '',
        `    ${entries.length} item(s)`
      ];
      output.stdout = lines.join('\r\n') + '\r\n';
      break;
    }
    case 'type': {
      if (!parts[1]) { output.stderr = 'Syntax: type <file>\r\n'; output.code = 1; break; }
      const target = path.resolve(resolved, parts[1]);
      if (!isSafePath(target)) { output.stderr = 'Access denied.\r\n'; output.code = 1; break; }
      try {
        const content = await fsp.readFile(target, 'utf8');
        output.stdout = content.slice(0, MAX_TERMINAL_OUTPUT) + '\r\n';
      } catch (e) {
        output.stderr = e.message + '\r\n';
        output.code = 1;
      }
      break;
    }
  }
  return output;
}

function scanDrivesNode() {
  const drives = [];
  for (let code = 65; code <= 90; code++) {
    const letter = String.fromCharCode(code);
    const root = letter + ':\\';
    try {
      if (!fs.existsSync(root)) continue;
      const stats = fs.statfsSync(root);
      const totalBytes = stats.bsize * stats.blocks;
      const freeBytes = stats.bsize * stats.bavail;
      drives.push({
        letter,
        path: root,
        label: letter + ':',
        rawLabel: '',
        type: letter === 'A' || letter === 'B' ? 'Removable' : 'Fixed',
        totalBytes,
        freeBytes,
        available: true
      });
    } catch (err) {
      drives.push({ letter, path: root, label: letter + ':', rawLabel: '', type: 'Unknown', error: err.message, available: false });
    }
  }
  return drives;
}

// Tray buttons on Windows 11 are XAML islands: they expose no automation
// pattern and ignore posted clicks, and the flyouts they open cannot be driven
// from a full-screen window. The real settings page behind each area is the
// closest thing Windows exposes programmatically, so that is what opens.
const TRAY_SETTINGS = {
  notification: { uri: 'ms-settings:notifications', label: 'Notifications settings' },
  network: { uri: 'ms-settings:network-status', label: 'Network settings' },
  volume: { uri: 'ms-settings:sound', label: 'Sound settings' },
  battery: { uri: 'ms-settings:batterysaver', label: 'Battery settings' },
  bluetooth: { uri: 'ms-settings:bluetooth', label: 'Bluetooth settings' },
  input: { uri: 'ms-settings:regionlanguage', label: 'Language settings' },
  security: { uri: 'ms-settings:windowsdefender', label: 'Security settings' },
  other: null
};

// Clicking a mirrored tray button runs the real one, so the flyout that opens
// is the genuine Windows panel rather than a copy of it.
async function invokeTrayItem(name) {
  const wanted = String(name || '').trim();
  if (!wanted || wanted.length > 200) throw new Error('Invalid tray item');
  const fallback = TRAY_SETTINGS[shellTrayKind(wanted)] || null;
  const encoded = toBase64(wanted);
  const script =
    'Add-Type -AssemblyName UIAutomationClient\n' +
    'Add-Type -AssemblyName UIAutomationTypes\n' +
    '$name = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("' + encoded + '"))\n' +
    '$root = [System.Windows.Automation.AutomationElement]::RootElement\n' +
    '$condClass = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "TrayNotifyWnd")\n' +
    '$tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $condClass)\n' +
    'if (-not $tray) { $tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condClass) }\n' +
    'if (-not $tray) { "notray"; exit }\n' +
    '$el = $null\n' +
    '$all = $tray.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)\n' +
    'foreach ($b in $all) { if ($b.Current.Name -ieq $name) { $el = $b; break } }\n' +
    'if (-not $el) { foreach ($b in $all) { if ($b.Current.Name -and $b.Current.Name -ilike ($name + "*")) { $el = $b; break } } }\n' +
    'if ($el) {\n' +
    '  $pat = $null\n' +
    '  if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pat)) { $pat.Invoke(); "invoked"; exit }\n' +
    '  if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) { $pat.Toggle(); "toggled"; exit }\n' +
    '}\n' +
    '"nopattern"\n';
  const result = await withTimeout(runPowerShell(script), 8000, null);
  if (result === null) throw new Error('The notification area did not respond');
  if (result === 'invoked' || result === 'toggled') return { success: true, action: result, name: wanted };
  if (result === 'notray') throw new Error('Could not reach the Windows notification area');
  if (!fallback) throw new Error('That tray icon cannot be opened directly');
  await getShell().openExternal(fallback.uri);
  return { success: true, action: 'settings', settings: fallback.label, name: wanted };
}

const VOLUME_SCRIPT = path.join(__dirname, 'system-volume.ps1');

function runVolumeScript(args) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', VOLUME_SCRIPT].concat(args),
      { windowsHide: true, timeout: 8000, maxBuffer: 1 << 20, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr || err.message).trim()));
        const text = String(stdout || '').trim();
        try { resolve(JSON.parse(text)); }
        catch { reject(new Error('invalid volume response')); }
      });
  });
}

async function getSystemVolume() {
  if (process.platform !== 'win32') return { level: 1, muted: false };
  try {
    const state = await runVolumeScript(['-Action', 'get']);
    return { level: Number(state.level) || 0, muted: !!state.muted };
  } catch {
    return { level: 1, muted: false };
  }
}

async function setSystemVolume(level, muted) {
  const l = Number(level);
  if (!Number.isFinite(l)) throw new Error('Invalid volume level');
  const clamped = Math.max(0, Math.min(1, l));
  if (process.platform !== 'win32') return { success: false };
  const args = ['-Action', 'set', '-Level', String(clamped)];
  if (muted !== null && muted !== undefined) args.push('-Muted', muted ? '1' : '0');
  const result = await runVolumeScript(args);
  return { success: result.success !== false, level: clamped };
}

async function clickTrayOverflowAt(relX, relY) {
  const x = Math.round(Number(relX));
  const y = Math.round(Number(relY));
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) {
    throw new Error('Invalid coordinates');
  }
  const script =
    'Add-Type -AssemblyName UIAutomationClient\n' +
    'Add-Type -AssemblyName UIAutomationTypes\n' +
    '$root = [System.Windows.Automation.AutomationElement]::RootElement\n' +
    '$ow = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "NotifyIconOverflowWindow")))\n' +
    'if (-not $ow) { throw "overflow not open" }\n' +
    '$hwnd = $ow.Current.NativeWindowHandle\n' +
    'if ($hwnd -eq 0) { throw "no hwnd" }\n' +
    'Add-Type -MemberDefinition \'[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);\' -Name U -Namespace Dtm\n' +
    '$lp = [IntPtr]((' + y + ' -shl 16) -bor (' + x + ' -band 0xFFFF))\n' +
    '[Dtm.U]::SendMessage([IntPtr]$hwnd, 0x0201, [IntPtr]::Zero, $lp) | Out-Null\n' +  // WM_LBUTTONDOWN
    'Start-Sleep -Milliseconds 40\n' +
    '[Dtm.U]::SendMessage([IntPtr]$hwnd, 0x0202, [IntPtr]::Zero, $lp) | Out-Null\n' +  // WM_LBUTTONUP
    '\'ok\'\n';
  try {
    await withTimeout(runPowerShell(script), 5000, null);
    return { success: true };
  } catch (e) {
    throw new Error((e && e.message) ? e.message : 'Could not click notification area overflow');
  }
}

module.exports = {
  getDesktopPaths,
  resolveShortcut,
  getFileIcon,
  getIconSource,
  setShortcutIcon,
  recycleItem,
  listRecycleBin,
  emptyRecycleBin,
  getEnhancedDrives,
  scanDrivesNode,
  getNetworkLocations,
  getTaskbarState,
  invokeTrayItem,
  toggleTrayOverflow,
  clickTrayOverflowAt,
  getSystemVolume,
  setSystemVolume,
  activateWindow,
  openTerminal,
  launchTool,
  runTerminalCommand
};
