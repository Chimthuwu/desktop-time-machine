/**
 * Pseudo-terminal sessions for the in-skin Terminal app.
 *
 * Only the fixed tools below can be started. The command text is a constant
 * here; the renderer supplies a tool key, a folder and keystrokes. Keystrokes
 * go to that tool's own terminal and are never parsed as a host command.
 * Each session belongs to the window that started it and is killed when that
 * window goes away.
 */
const path = require('path');
const os = require('os');
const fsp = require('fs').promises;

let pty = null;
try { pty = require('node-pty'); } catch { pty = null; }

const PTY_TOOLS = Object.freeze({ claude: 'claude', hermes: 'hermes' });
const MAX_INPUT = 4096;
const sessions = new Map(); // id -> { term, ownerId, tool }
let nextId = 1;

function clamp(value, min, max, fallback) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function ownedSession(id, sender) {
  const session = sessions.get(id);
  if (!session || !sender || session.ownerId !== sender.id) throw new Error('Unknown terminal session');
  return session;
}

async function startToolSession({ toolId, dirPath, cols, rows, sender, isSafePath }) {
  if (typeof toolId !== 'string' || !Object.prototype.hasOwnProperty.call(PTY_TOOLS, toolId)) {
    throw new Error('Unknown tool: ' + String(toolId));
  }
  if (process.platform !== 'win32') throw new Error('Tool sessions are only supported on Windows');
  if (!pty) throw new Error('Terminal support (node-pty) is not installed');

  const resolved = path.resolve(dirPath || os.homedir());
  if (!isSafePath(resolved)) throw new Error('Access denied: terminal path outside permitted boundaries');
  let stat;
  try { stat = await fsp.stat(resolved); } catch { throw new Error('Folder not found: ' + resolved); }
  if (!stat.isDirectory()) throw new Error('Terminal path is not a folder');

  // Constant script; the folder travels through the environment.
  const script = `Set-Location -LiteralPath $env:DTM_TERM_CWD; & ${PTY_TOOLS[toolId]}`;
  const term = pty.spawn('powershell.exe', ['-NoLogo', '-Command', script], {
    name: 'xterm-256color',
    cols: clamp(cols, 20, 400, 80),
    rows: clamp(rows, 5, 200, 24),
    cwd: resolved,
    env: { ...process.env, DTM_TERM_CWD: resolved },
    useConpty: true
  });

  const id = 'pty-' + (nextId++);
  sessions.set(id, { term, ownerId: sender.id, tool: toolId });

  term.onData((data) => {
    if (!sender.isDestroyed()) sender.send('dtm:pty-data', id, data);
  });
  term.onExit(({ exitCode }) => {
    sessions.delete(id);
    if (!sender.isDestroyed()) sender.send('dtm:pty-exit', id, exitCode);
  });
  // Stop the process when its window closes.
  if (!sender.__ptyCleanupBound) {
    sender.__ptyCleanupBound = true;
    sender.once('destroyed', () => {
      for (const [sessionId, session] of sessions) {
        if (session.ownerId === sender.id) {
          try { session.term.kill(); } catch {}
          sessions.delete(sessionId);
        }
      }
    });
  }
  return { id, tool: toolId, path: resolved };
}

function writeSession(id, sender, data) {
  if (typeof data !== 'string' || data.length > MAX_INPUT) throw new Error('Invalid input');
  ownedSession(id, sender).term.write(data);
  return { success: true };
}

function resizeSession(id, sender, cols, rows) {
  const session = ownedSession(id, sender);
  session.term.resize(clamp(cols, 20, 400, 80), clamp(rows, 5, 200, 24));
  return { success: true };
}

function killSession(id, sender) {
  const session = ownedSession(id, sender);
  try { session.term.kill(); } catch {}
  sessions.delete(id);
  return { success: true };
}

module.exports = { PTY_TOOLS, startToolSession, writeSession, resizeSession, killSession };
