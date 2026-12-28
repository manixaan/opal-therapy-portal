'use strict';

const os = require('os');
const path = require('path');
const { fork } = require('child_process');

/** True if any interface has an address that could reach beyond this Mac. */
function hasLink(interfaces = os.networkInterfaces()) {
  return Object.values(interfaces).flat().some((a) => a && !a.internal && !/^(fe80:|169\.254\.)/i.test(a.address));
}

/** Runs probe-child.js, restarting it if it dies. Never rejects. */
class Prober {
  constructor(portalUrl, { timeoutMs = 7000 } = {}) {
    this.portalUrl = portalUrl;
    this.timeoutMs = timeoutMs;
    this.child = null;
  }

  check() {
    if (!hasLink() && !/^https?:\/\/(127\.|[a-z0-9.-]+\.localhost(:|\/|$))/.test(this.portalUrl)) return Promise.resolve({ reading: 'no_link' });
    if (!this.child) {
      const child = fork(path.join(__dirname, 'probe-child.js'), [this.portalUrl], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      const gone = () => { if (this.child === child) this.child = null; };
      child.on('exit', gone);
      child.on('error', gone);
      this.child = child;
    }
    const { child } = this;
    return new Promise((resolve) => {
      const finish = (r) => {
        clearTimeout(timer);
        child.off('message', onMessage);
        child.off('exit', onExit);
        resolve(r);
      };
      const onMessage = (m) => finish({ reading: m && m.reachable === true ? 'up' : 'down', policy: m && m.policy });
      const onExit = () => finish({ reading: 'unknown' });
      const timer = setTimeout(() => { child.kill('SIGKILL'); finish({ reading: 'unknown' }); }, this.timeoutMs);
      child.once('message', onMessage);
      child.once('exit', onExit);
      try { child.send('probe', (e) => { if (e) onExit(); }); } catch { onExit(); }
    });
  }

  stop() { if (this.child) this.child.kill(); }
}

module.exports = { Prober, hasLink };
