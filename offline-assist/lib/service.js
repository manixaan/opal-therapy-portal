'use strict';

/**
 * OFFLINE OPA SERVICE — watches the connection, raises the alarm, and serves
 * a page on this Mac that works only while the portal cannot be reached.
 *
 * On the page without a PIN, nothing typed or answered is ever saved or sent.
 * With a PIN, chats are kept encrypted and go back to the portal (chats.js).
 * It is not a fallback for a refusal: if the portal answers at all, this stays
 * closed.
 *
 * The one thing that does travel is a use record (outbox.js). This process
 * holds no portal credential and can open no outside connection, so it hands
 * records to the clinician's own browser, which is signed in.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Connectivity } = require('./connectivity');
const { recent } = require('./assistant');
const { looksLikeSessionNotes } = require('../../backend/assist/session-notes');
const { UUID } = require('./vault');

const PAGE = path.join(__dirname, '..', 'page');
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  // The same page, for a tab Opal Assist moved here. It moves back by itself.
  '/assist': ['index.html', 'text/html; charset=utf-8'],
  // The same file Opal Assist uses, so an answer looks the same here.
  '/assist-format.js': ['../../frontend/current/assist-format.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/chats': ['chats.html', 'text/html; charset=utf-8'],
  '/chats.js': ['chats.js', 'text/javascript; charset=utf-8'],
  '/chats.css': ['chats.css', 'text/css; charset=utf-8'],
  '/sync': ['sync.html', 'text/html; charset=utf-8'],
  '/sync.js': ['sync.js', 'text/javascript; charset=utf-8'],
};
const MAX_BODY = 64 * 1024;
const READY_CHECK_MS = 6 * 3600 * 1000;
const NOT_READY_CHECK_MS = 60 * 1000; // Ollama may only have been slow to wake
const NOT_READY_REMINDER_MS = 24 * 3600 * 1000;
// If records are still waiting after a try (signed out, say), wait this long
// before opening another tab.
const SYNC_RETRY_MS = 4 * 3600 * 1000;
const SYNC_MIN_GAP_MS = 5 * 60 * 1000; // even if the connection keeps dropping
const HURRY_MS = 60 * 1000; // check often for this long after a tab arrives
const HURRY_GAP_MS = 2000;
const VAULT = '/api/vault/';
const POSTS = ['/api/ask', '/api/stop', '/api/sync/batch', '/api/sync/saved'];

// Reasons safe to show. Anything else becomes a general failure.
const STATUS = {
  online: 409, unknown_connection: 409, busy: 429,
  empty_text: 400, text_too_long: 400, unknown_task: 400,
  locked: 401, wrong_pin: 403, wait: 429, too_many: 410, expired: 410, no_copy: 404, not_found: 404,
  pin_length: 400, pin_easy: 400, link_expired: 409, already_here: 409,
};

// Ended on purpose, as opposed to going wrong.
const STOPPED = ['stopped', 'page_closed', 'switched_off_by_practice'];

/** A drafted case note as plain text, for a chat. Its doubts stay with it. */
function noteText(d) {
  const out = ['Identify:', d.identify, '', 'Session details:', d.sessionDetails];
  if (d.plan.length) out.push('', 'Plan:', ...d.plan.map((p) => `- ${p}`));
  if (d.warnings && d.warnings.length) out.push('', 'Points to check:', ...d.warnings.map((w) => `- ${w}`));
  return out.join('\n');
}

/** Time since, even if the Mac's clock has been put back in between. */
const elapsed = (now, then) => Math.abs(now - then);

class Service {
  constructor({ prober, permission, assistant, outbox, chats = null, portalUrl, openTab, notify, port, log = () => {}, now = Date.now, connectivity = new Connectivity() }) {
    Object.assign(this, { prober, permission, assistant, outbox, chats, portalUrl, openTab, notify, port, log, now, connectivity });
    this.syncDue = false;
    this.syncTriedAt = -Infinity;
    this.handedOver = new Map(); // batch code → record ids, until confirmed
    this.setupProblem = 'not_checked';
    this.checkedAt = -Infinity;
    this.remindedAt = -Infinity;
    this.timer = null;
    this.hurryAt = -Infinity;
    this.stopped = false;
  }

  /** null when offline Opa may answer now, else the reason. */
  blockedBy() {
    const { state } = this.connectivity;
    if (state === 'online') return 'online';
    if (state !== 'offline') return 'unknown_connection';
    return this.permission.problem(this.now()) || this.setupProblem
      // "Offline" is only as good as the last check. If that check reached the
      // portal, could not run, or was a while ago (just woken, or the checks
      // stalled), the portal may be back: wait for a fresh answer.
      || (this.connectivity.latest !== 'down' || this.connectivity.stale(this.now()) ? 'unknown_connection' : null);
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
      recordsWaiting: this.outbox.waiting,
      recordsDamaged: this.outbox.damaged,
      syncUrl: this.syncUrl(),
      assistUrl: this.assistUrl(),
      linkUrl: `${this.portalUrl}/opa-offline-link.html`,
    };
  }

  async tick() {
    const { reading, policy } = await this.prober.check();
    const now = this.now();
    // First, and before anything that can fail: a full disk below must not
    // stop this noticing that the portal is back.
    const changed = this.connectivity.observe(reading, now);
    if (typeof policy === 'boolean') {
      try { this.permission.record(policy, now); } catch (e) { this.log({ event: 'permission_not_saved', reason: e.code || e.name }); }
      if (!policy) this.assistant.stop('switched_off_by_practice');
    }

    if (changed || elapsed(now, this.checkedAt) >= (this.setupProblem ? NOT_READY_CHECK_MS : READY_CHECK_MS)) {
      this.setupProblem = await this.assistant.problem();
      this.checkedAt = now;
    }
    if (changed) await this.onChange(changed);
    this.remind(now);
    if (changed === 'online') this.syncDue = true;
    this.sync(now);
    // Not waited for: a slow send must not delay noticing the next drop.
    if (this.chats) this.chatsDone = this.chats.tick(this.connectivity.state === 'online' && this.connectivity.latest === 'up', this.connectivity.state === 'offline' && this.connectivity.latest === 'down').catch((e) => this.log({ event: 'copy_tick_failed', reason: e.code || e.name }));
    return changed;
  }

  syncUrl() { return `${this.portalUrl}/opa-offline-sync.html`; }

  /** Opal Assist, told that this Mac has the helper. Carries nothing else. */
  assistUrl() { return `${this.portalUrl}/assist#opa-offline=ready`; }

  /**
   * Where the icon should lead: Opal Assist if the portal answers right now,
   * else the page here. Asked fresh, as the last check may predate the drop.
   * The page here still decides for itself whether it may answer.
   */
  async entrance() {
    const { reading } = await this.prober.check();
    return reading === 'up' ? this.assistUrl() : '/assist';
  }

  /** Opal Assist says the portal is gone. Look now, but decide by the same rules. */
  hurry() {
    const now = this.now();
    if (elapsed(now, this.hurryAt) < HURRY_GAP_MS) return;
    this.hurryAt = now;
    // No timer means a check is already running; its next one will be soon.
    if (this.timer) { clearTimeout(this.timer); this.loop(); }
  }

  /**
   * Open the hand-over page, in the background, when records are waiting and
   * the portal is confirmed back. Not tied to permission: switching offline
   * Opa off must not strand records of what was already done.
   */
  sync(now) {
    if (this.connectivity.state !== 'online' || this.connectivity.latest !== 'up' || !this.outbox.waiting) return;
    const gap = elapsed(now, this.syncTriedAt);
    if (gap < SYNC_MIN_GAP_MS || !(this.syncDue || gap >= SYNC_RETRY_MS)) return;
    this.syncDue = false;
    this.syncTriedAt = now;
    this.log({ event: 'sync_opened', waiting: this.outbox.waiting });
    this.openTab(this.syncUrl());
  }

  /** The address that carries the next batch to the portal, or null if none. */
  handOver(state) {
    const records = this.outbox.next();
    if (!records.length) return null;
    const batch = crypto.randomUUID();
    this.handedOver.set(batch, records.map((r) => r.id));
    // Abandoned tabs leave codes behind. Their records are simply sent again.
    if (this.handedOver.size > 20) this.handedOver.delete(this.handedOver.keys().next().value);
    // After '#', so it is never part of a web request or a server's log.
    return `${this.syncUrl()}#${new URLSearchParams({ state, batch, records: JSON.stringify(records) })}`;
  }

  /** Delete what the portal confirmed. Returns a reason if that did not happen. */
  confirm(batch) {
    const ids = this.handedOver.get(batch);
    if (!ids) return 'unknown_batch'; // not issued by this run; they are sent again
    this.handedOver.delete(batch);
    this.outbox.remove(ids);
    this.log({ event: 'records_sent', count: ids.length });
    // Stop here if a copy would not delete, or the two pages would send it
    // back and forth without end.
    return ids.some((id) => this.outbox.ids.has(id)) ? 'not_removed' : null;
  }

  async onChange(state) {
    this.log({ event: 'connection', state });
    // Settled first, whatever the practice's answer: a flag left over here
    // would silence the next outage's alarm.
    const back = state === 'online' && this.wasOffline;
    if (back) this.wasOffline = false;
    // Silent if the practice has not turned this on: no alarms about a
    // feature nobody was given.
    const silent = ['never_authorised', 'switched_off_by_practice'].includes(this.permission.problem(this.now()));
    if (back) {
      if (!silent) this.notify({ title: 'Opal Portal is back', body: 'Use Opa in the portal again. Copy anything you need from Opa offline.' });
      // A reply already being written is allowed to finish. Then free the memory.
      if (!this.assistant.busy) await this.assistant.unload();
    }
    if (silent) return;
    if (state === 'offline') {
      if (this.wasOffline) return; // the same outage, confirmed again after sleep
      this.notify(this.blockedBy() === null
        ? { title: 'Opal Portal can’t be reached', body: `Opa offline is ready at http://127.0.0.1:${this.port}` }
        : { title: 'Opal Portal can’t be reached', body: 'Opa offline isn’t available on this Mac right now.' });
      this.wasOffline = true;
    }
  }

  /** While online, say once a day that the safety net has a hole in it. */
  remind(now) {
    if (this.connectivity.state !== 'online' || !this.setupProblem) return;
    if (this.permission.problem(now) || elapsed(now, this.remindedAt) < NOT_READY_REMINDER_MS) return;
    this.remindedAt = now;
    this.log({ event: 'not_ready', reason: this.setupProblem });
    this.notify({ title: 'Opa offline needs attention', body: 'It would not work if the internet dropped now. Please tell your administrator.' });
  }

  async loop() {
    this.timer = null;
    try { await this.tick(); } catch (e) { this.log({ event: 'tick_failed', reason: e.code || e.name }); }
    if (!this.stopped) this.timer = setTimeout(() => this.loop(), elapsed(this.now(), this.hurryAt) < HURRY_MS ? HURRY_GAP_MS : this.connectivity.nextDelayMs());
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
        const [usual, type] = FILES[req.url];
        // Someone with a copy here is taken to it.
        const file = req.url === '/assist' && this.chats && this.chats.any ? 'chats.html' : usual;
        if (req.url === '/assist') this.hurry();
        return send(200, type, fs.readFileSync(path.join(PAGE, file)));
      }
      // Opened once by the installer, so Opal Assist in this browser knows the helper is here.
      if (req.method === 'GET' && req.url === '/connect') { res.setHeader('location', this.assistUrl()); return send(302, 'text/plain', ''); }
      if (req.method === 'GET' && req.url === '/open') {
        this.entrance().catch(() => '/assist').then((to) => { res.setHeader('location', to); send(302, 'text/plain', ''); });
        return undefined;
      }
      if (req.method === 'GET' && req.url === '/api/state') return json(200, this.status());
      const vault = this.chats && req.url.startsWith(VAULT);
      if (vault && req.method === 'GET' && req.url === `${VAULT}status`) return json(200, { ...this.status(), ...this.chats.status() });
      if (req.method !== 'POST' || !(vault || POSTS.includes(req.url))) return json(404, { reason: 'not_found' });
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
        let recordId = null;
        let counted = false;
        let outcome = 'failed';
        // Hand the memory back if the portal returned while this was running.
        const free = async () => { if (recordId && this.connectivity.state === 'online') await this.assistant.unload(); };
        try {
          if (tooBig) return json(400, { reason: 'text_too_long' });
          let body;
          try { body = JSON.parse(raw); } catch { return json(400, { reason: 'empty_text' }); }
          if (req.url === '/api/sync/batch') {
            if (this.connectivity.state !== 'online') return json(409, { reason: 'not_online' });
            if (!body || typeof body.state !== 'string' || !body.state || body.state.length > 100) return json(400, { reason: 'bad_state' });
            const next = this.handOver(body.state);
            if (!next && this.outbox.waiting) return json(409, { reason: 'records_unreadable' });
            return json(200, { next, damaged: this.outbox.damaged });
          }
          if (req.url === '/api/sync/saved') {
            const problem = this.confirm(body && body.batch);
            if (problem) return json(409, { reason: problem });
            return json(200, { next: this.outbox.waiting ? this.syncUrl() : null, damaged: this.outbox.damaged });
          }
          let open = null; let chat = null; let { history } = body || {};
          if (vault) {
            const name = req.url.slice(VAULT.length);
            if (name !== 'ask') return json(200, await this.vaultCall(name, body || {}, req.headers['x-opa-session']));
            open = this.chats.use(req.headers['x-opa-session']);
            if (!open) return json(401, { reason: 'locked' });
            if (typeof body.chatId !== 'string' || !UUID.test(body.chatId)) return json(404, { reason: 'not_found' });
            chat = this.chats.view(open).chats.find((c) => c.id === body.chatId || c.alias === body.chatId) || null;
            history = body.task === 'ask' && chat ? chat.messages.map((m) => ({ role: m.role, content: m.text })) : [];
          }
          const blocked = this.blockedBy();
          if (blocked) return json(STATUS[blocked] || 503, { reason: blocked });
          if (['ask', 'rephrase', 'case_note'].includes(body && body.task)) task = body.task;
          // Session notes typed under Ask come back as a case note, as they do online.
          const found = task === 'ask' && looksLikeSessionNotes(body.text);
          if (found) task = 'case_note';
          // Nobody is left to read the answer, so stop writing it. Only this
          // request's own: a tab refused as busy must not stop the other one.
          const mine = !this.assistant.busy;
          res.on('close', () => { if (mine && !res.writableFinished) this.assistant.stop('page_closed'); });
          if (open) { this.chats.answering += 1; counted = true; }
          const result = await this.assistant.run({
            task: found ? task : body.task, text: body.text, history,
            date: /^\d{2}\/\d{2}\/\d{4}$/.test(body.date) ? body.date : undefined,
            onModel: () => {
              // Checked again: the set-up checks take time, and the portal may
              // have come back, or the practice said no, since the first look.
              const late = this.blockedBy();
              if (late) throw Object.assign(new Error(late), { reason: late });
              try { recordId = this.outbox.begin(task, this.now()); } catch (e) {
                this.log({ event: 'record_not_saved', reason: e.code || e.name });
                throw Object.assign(new Error('record_not_saved'), { reason: 'record_not_saved' });
              }
            },
          });
          outcome = 'answered';
          this.log({ event: 'answered', task, ms: this.now() - started });
          await free();
          const remembered = task === 'ask' ? recent(history).length / 2 : undefined;
          if (!open) return json(200, { result, remembered, task });
          const answer = task === 'case_note' ? noteText(result) : result;
          // If it can't be saved, still hand it over, and say so.
          let saved = true;
          try { this.chats.add(open, { chat, chatId: body.chatId, task, text: body.text.trim(), answer }); } catch (e) { saved = false; this.log({ event: 'turn_not_saved', reason: e.reason || e.code || e.name }); }
          return json(200, { answer, remembered, saved, task });
        } catch (e) {
          // Reason codes only. Never the text, never the reply.
          const reason = typeof e.reason === 'string' ? e.reason.split(':')[0] : 'failed';
          if (STOPPED.includes(reason)) outcome = 'stopped';
          this.log({ event: 'failed', task, reason, ms: this.now() - started });
          await free();
          return json(STATUS[reason] || 503, { reason, left: e.left, waitMs: e.waitMs });
        } finally {
          if (counted) this.chats.answering -= 1;
          if (recordId) {
            this.outbox.finish(recordId, outcome);
            // The portal came back while this was running: send this one too.
            if (this.connectivity.state === 'online') this.syncDue = true;
          }
        }
      });
      return undefined;
    };
  }

  /** Everything about the encrypted copy except asking the AI. */
  async vaultCall(name, body, session) {
    const { chats } = this;
    const bad = (reason) => Object.assign(new Error(reason), { reason });
    if (name === 'begin') {
      if (this.connectivity.state !== 'online') throw bad('not_online');
      if (typeof body.state !== 'string' || !body.state || body.state.length > 100) throw bad('link_expired');
      return { next: chats.begin(body.state) };
    }
    if (name === 'create') { const s = await chats.create(body.id, body.pin); this.hurry(); return { session: s }; }
    if (name === 'unlock') { const s = await chats.unlock(body.id, body.pin); this.hurry(); return { session: s }; }
    if (name === 'forget') { await chats.forget(body.id); return {}; }
    // Looking for news is not a sign that anyone is there.
    const open = chats.use(session, !(name === 'chats' && body.quiet === true));
    if (!open) throw bad('locked');
    if (name === 'chats') return chats.view(open);
    if (name === 'touch') return {};
    if (name === 'lock') { chats.lock(); return {}; }
    if (name === 'draft') {
      const text = typeof body.text === 'string' ? body.text.slice(0, 20000) : '';
      open.write('draft', text ? { text, task: String(body.task).slice(0, 20), chatId: String(body.chatId).slice(0, 40) } : null);
      return {};
    }
    const list = (v) => (Array.isArray(v) ? v.filter((w) => typeof w === 'string').slice(0, 50) : []);
    if (name === 'decide') { chats.decide(open, { turn: body.turn, hide: list(body.hide), keep: list(body.keep) }); this.hurry(); return {}; }
    if (name === 'discard') { chats.discard(open, body.turn); return {}; }
    throw bad('not_found');
  }

  /** Resolves with the port in use. */
  start() {
    this.server = http.createServer((req, res) => this.handler()(req, res));
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', () => {
        this.port = this.server.address().port;
        this.loop();
        if (this.chats) { this.watcher = setInterval(() => this.chats.watch(), 10000); this.watcher.unref(); }
        resolve(this.port);
      });
    });
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.watcher);
    if (this.chats) this.chats.lock();
    this.assistant.stop();
    this.prober.stop();
    if (this.server) { this.server.closeAllConnections(); await new Promise((r) => { this.server.close(r); }); }
  }
}

module.exports = { Service };
