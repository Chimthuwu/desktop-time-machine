/**
 * Terminal PTY sessions: start a real tool session, receive output, reject
 * foreign senders and bad tool names, then kill it. Run with:
 *   node test/run-electron.js test/terminal-pty.js
 */
const { app } = require('electron');
const path = require('path');
const os = require('os');
const { isSafePath } = require('../electron/security/permissions');
const pty = require('../electron/main/terminal-pty');

const results = [];
const assert = (name, ok) => results.push({ name, status: ok ? 'PASS' : 'FAIL' });

app.whenReady().then(async () => {
  const chunks = [];
  let exited = null;
  const sender = {
    id: 4242,
    isDestroyed: () => false,
    once: () => {},
    send: (channel, id, payload) => {
      if (channel === 'dtm:pty-data') chunks.push(payload);
      if (channel === 'dtm:pty-exit') exited = { id, payload };
    }
  };
  const intruder = { id: 7, isDestroyed: () => false, once: () => {}, send: () => {} };
  const cwd = path.resolve(__dirname, '..');

  const badTool = await pty.startToolSession({ toolId: 'cmd', dirPath: cwd, sender, isSafePath }).then(() => false, () => true);
  assert('pty rejects tools outside the allowlist', badTool);

  let session = null;
  try {
    session = await pty.startToolSession({ toolId: 'claude', dirPath: cwd, cols: 100, rows: 30, sender, isSafePath });
    assert('pty session starts', !!session && !!session.id);
  } catch (error) {
    assert('pty session starts (' + error.message + ')', false);
  }

  if (session) {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && chunks.join('').length === 0) await new Promise((r) => setTimeout(r, 200));
    assert('session streams output to its window', chunks.join('').length > 0);

    let foreign = false;
    try { pty.writeSession(session.id, intruder, 'x'); } catch { foreign = true; }
    assert('other windows cannot write to the session', foreign);

    pty.killSession(session.id, sender);
    await new Promise((r) => setTimeout(r, 1500));
    let gone = false;
    try { pty.writeSession(session.id, sender, 'x'); } catch { gone = true; }
    assert('killed session is removed', gone);
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  console.log(JSON.stringify({ results, failed: failed.length }, null, 2));
  app.exit(failed.length ? 1 : 0);
});
