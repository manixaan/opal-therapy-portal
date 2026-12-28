'use strict';

const path = require('path');
const { fork } = require('child_process');

/** Ask the portal one thing. Never rejects: { ok: false } covers every failure. */
function portalCall(portalUrl, { timeoutMs = 60000 } = {}) {
  return (route, { token, body } = {}) => new Promise((resolve) => {
    const child = fork(path.join(__dirname, 'portal-child.js'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const finish = (r) => { clearTimeout(timer); child.removeAllListeners(); child.on('error', () => {}); child.kill(); resolve(r); };
    const timer = setTimeout(() => finish({ ok: false }), timeoutMs);
    child.once('message', finish);
    child.once('exit', () => finish({ ok: false }));
    child.once('error', () => finish({ ok: false }));
    child.send({ portalUrl, path: route, token, body }, (e) => { if (e) finish({ ok: false }); });
  });
}

module.exports = { portalCall };
