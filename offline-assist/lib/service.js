'use strict';

/**
 * OFFLINE OPA SERVICE — watches the connection, raises the alarm, and serves
 * a page on this Mac that works only while the portal cannot be reached.
 *
 * It never sends anything to the portal or to Bedrock, and it is not a
 * fallback for a refusal: if the portal answers at all, this stays closed.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Connectivity } = require('./connectivity');

const PAGE = path.join(__dirname, '..', 'page');
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const MAX_BODY = 64 * 1024;
const READY_CHECK_MS = 6 * 3600 * 1000;
const NOT_READY_REMINDER_MS = 24 * 3600 * 1000;

// Reasons safe to show. Anything else becomes a general failure.
const STATUS = {
  online: 409, unknown_connection: 409, busy: 429,
  empty_text: 400, text_too_long: 400, unknown_task: 400,
};

class Service {
  constructor({ prober, permission, assistant, notify, port, log = () => {}, now = Date.now, connectivity = new Connectivity() }) {
    Object.assign(this, { prober, permission, assistant, notify, port, log, now, connectivity });
    this.setupProblem = 'not_checked';
    this.checkedAt = -Infinity;
    this.remindedAt = -Infinity;
    this.timer = null;
    this.stopped = false;
  }

  /** null when offline Opa may answer now, else the reason. */
  blockedBy() {
    const { state } = this.connectivity;
    if (state === 'online') return 'online';
    if (state !== 'offline') return 'unknown_connection';
    return this.permission.problem(this.now()) || this.setupProblem;
  }

  status() {
    const blocked = this.blockedBy();
    return {
      connection: this.connectivity.state,
      since: this.connectivity.since,
      usable: blocked === null,
      reason: blocked,
      // Shown while online, so a fault is found before the next outage.
      readyForOutage: (this.permission.problem(this.now()) || this.setupProblem) === null,
      setupProblem: this.permission.problem(this.now()) || this.setupProblem,
    };
  }

  async tick() {
    const { reading, policy } = await this.prober.check();
    const now = this.now();
    if (typeof policy === 'boolean') this.permission.record(policy, now);
    const changed = this.connectivity.observe(reading, now);

    if (changed || now - this.checkedAt > READY_CHECK_MS) {
      this.setupProblem = await this.assistant.problem();
      this.checkedAt = now;
    }
    if (changed) await this.onChange(changed);
    this.remind(now);
    return changed;
  }

  async onChange(state) {
    this.log({ event: 'connection', state });
    // Silent if the practice has not turned this on: no alarms about a
    // feature nobody was given.
    if (['never_authorised', 'switched_off_by_practice'].includes(this.permission.problem(this.now()))) return;
    if (state === 'offline') {
      this.notify(this.blockedBy() === null
        ? { title: 'Opal Portal can’t be reached', body: `Opa offline is ready at http://127.0.0.1:${this.port}` }
        : { title: 'Opal Portal can’t be reached', body: 'Opa offline isn’t available on this Mac right now.' });
      this.wasOffline = true;
    } else if (state === 'online' && this.wasOffline) {
      this.wasOffline = false;
      this.notify({ title: 'Opal Portal is back', body: 'Use Opa in the portal again. Copy anything you need from Opa offline.' });
      // A reply already being written is allowed to finish. Then free the memory.
      if (!this.assistant.busy) await this.assistant.unload();
    }
  }

  /** While online, say once a day that the safety net has a hole in it. */
  remind(now) {
    if (this.connectivity.state !== 'online' || !this.setupProblem) return;
    if (this.permission.problem(now) || now - this.remindedAt < NOT_READY_REMINDER_MS) return;
    this.remindedAt = now;
    this.log({ event: 'not_ready', reason: this.setupProblem });
    this.notify({ title: 'Opa offline needs attention', body: 'It would not work if the internet dropped now. Please tell your administrator.' });
  }

  async loop() {
    try { await this.tick(); } catch (e) { this.log({ event: 'tick_failed', reason: e.code || e.name }); }
    if (!this.stopped) this.timer = setTimeout(() => this.loop(), this.connectivity.nextDelayMs());
  }

  handler() {
    return (req, res) => {
      const self = `127.0.0.1:${this.server.address().port}`;
      const send = (status, type, body) => {
        res.writeHead(status, {
          'content-type': type,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'cross-origin-resource-policy': 'same-origin',
          'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        });
        res.end(body);
      };
      const json = (status, o) => send(status, 'application/json', JSON.stringify(o));

      // Another website must not be able to use this. The exact Host stops a
      // hostname that has been pointed at 127.0.0.1; the exact Origin stops a
      // page elsewhere from posting here.
      if (req.headers.host !== self) return json(403, { reason: 'forbidden' });
      if (req.method === 'GET' && Object.prototype.hasOwnProperty.call(FILES, req.url)) {
        const [file, type] = FILES[req.url];
        return send(200, type, fs.readFileSync(path.join(PAGE, file)));
      }
      if (req.method === 'GET' && req.url === '/api/state') return json(200, this.status());
      if (req.method !== 'POST' || !['/api/ask', '/api/stop'].includes(req.url)) return json(404, { reason: 'not_found' });
      if (req.headers.origin !== `http://${self}` || req.headers['content-type'] !== 'application/json') {
        return json(403, { reason: 'forbidden' });
      }
      if (req.url === '/api/stop') { this.assistant.stop(); return json(200, {}); }

      let raw = '';
      let tooBig = false;
      req.setEncoding('utf8');
      req.on('data', (d) => { if (raw.length + d.length > MAX_BODY) tooBig = true; else raw += d; });
      req.on('end', async () => {
        const started = this.now();
        let task = 'invalid';
        try {
          if (tooBig) return json(400, { reason: 'text_too_long' });
          let body;
          try { body = JSON.parse(raw); } catch { return json(400, { reason: 'empty_text' }); }
          const blocked = this.blockedBy();
          if (blocked) return json(STATUS[blocked] || 503, { reason: blocked });
          if (['ask', 'rephrase', 'case_note'].includes(body && body.task)) task = body.task;
          const result = await this.assistant.run({
            task: body.task, text: body.text, history: body.history,
            date: /^\d{2}\/\d{2}\/\d{4}$/.test(body.date) ? body.date : undefined,
          });
          this.log({ event: 'answered', task, ms: this.now() - started });
          if (this.connectivity.state === 'online') await this.assistant.unload();
          return json(200, { result });
        } catch (e) {
          // Reason codes only. Never the text, never the reply.
          const reason = typeof e.reason === 'string' ? e.reason.split(':')[0] : 'failed';
          this.log({ event: 'failed', task, reason, ms: this.now() - started });
          return json(STATUS[reason] || 503, { reason });
        }
      });
      return undefined;
    };
  }

  /** Resolves with the port in use. */
  start() {
    this.server = http.createServer((req, res) => this.handler()(req, res));
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', () => {
        this.port = this.server.address().port;
        this.loop();
        resolve(this.port);
      });
    });
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.assistant.stop();
    this.prober.stop();
    if (this.server) { this.server.closeAllConnections(); await new Promise((r) => { this.server.close(r); }); }
  }
}

module.exports = { Service };
