'use strict';

/**
 * OFFLINE CHATS — when the encrypted copy (vault.js) is made, opened, added to,
 * sent, refreshed and deleted.
 *
 * Several people can share a Mac: each has their own copy and PIN, and one is
 * open at a time. While locked, a copy can still be refreshed; sending waits
 * until its owner opens it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Vault, pinProblem, UUID } = require('./vault');

const IDLE_MS = 5 * 60 * 1000;
const REFRESH_MS = 5 * 60 * 1000;
const LINK_MS = 10 * 60 * 1000;
const DAY = 86400000;
const TOKEN = /\[([A-Z][A-Z_]*_\d+)\]/g;
const fail = (reason, extra) => Object.assign(new Error(reason), { reason, ...extra });
const putBack = (text, names) => String(text || '').replace(TOKEN, (whole, t) => (Object.prototype.hasOwnProperty.call(names, t) ? names[t] : whole));

class Chats {
  constructor({ root, keychain, call, portalUrl, notify = () => {}, log = () => {}, now = Date.now, scrypt }) {
    Object.assign(this, { root, keychain, call, portalUrl, notify, log, now, scrypt });
    this.vaults = new Map();
    this.open = null;         // { vault, session, usedAt }
    this.link = null;         // { id, token, at } while a Mac is being linked
    this.answers = new Map(); // turn id → what the portal said about it
    this.checkedAt = new Map();
    this.warnedAt = new Map();
    this.busy = false; this.due = false; this.answering = 0; this.online = false; this.offline = false;
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    for (const id of fs.readdirSync(root).filter((f) => UUID.test(f))) {
      const v = Vault.load({ dir: path.join(root, id), id, keychain, now, scrypt });
      if (v) this.vaults.set(id, v); else log({ event: 'copy_unreadable' });
    }
  }

  get any() { return this.vaults.size > 0; }

  // ── Setting up ────────────────────────────────────────────────────────────
  /** The Mac makes its own secret. Only its hash travels through the browser. */
  begin(state) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.link = { id: crypto.randomUUID(), token, at: this.now() };
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const label = os.hostname().replace(/\.(local|lan)$/i, '').replace(/-/g, ' ').slice(0, 60);
    return `${this.portalUrl}/opa-offline-link.html#${new URLSearchParams({ state, id: this.link.id, hash, label })}`;
  }

  async create(id, pin) {
    const { link } = this;
    if (!link || link.id !== id || Math.abs(this.now() - link.at) > LINK_MS) throw fail('link_expired');
    const problem = pinProblem(pin);
    if (problem) throw fail(problem);
    const takenAt = this.now();
    const token = `${link.id}.${link.token}`;
    const r = await this.call('copy', { token });
    if (!r.ok) throw fail('portal_unreachable');
    if (r.json.standing !== 'active') throw fail(r.json.standing === 'paused' ? 'paused' : 'link_expired');
    if (this.link !== link) throw fail('link_expired'); // a second press got here first
    // The same person again: replace the old copy, but never one with work in it.
    const old = [...this.vaults.values()].filter((v) => v.meta.owner === r.json.owner);
    if (old.some((v) => v.turnIds().length)) throw fail('already_here');
    this.link = null;
    const vault = await Vault.create({ root: this.root, id, name: r.json.name, token, pin, keychain: this.keychain, now: this.now, scrypt: this.scrypt });
    vault.meta.owner = r.json.owner; vault.saveMeta();
    this.vaults.set(id, vault);
    this.checkedAt.set(id, this.now());
    for (const v of old) await this.remove(v, null);
    this.apply(vault, r.json, takenAt);
    this.log({ event: 'copy_made' });
    return this.enter(vault);
  }

  // ── Opening and locking ───────────────────────────────────────────────────
  enter(vault) {
    if (this.open && this.open.vault !== vault) this.lock(); // opened again: only the session changes
    this.open = { vault, session: crypto.randomBytes(32).toString('base64url'), usedAt: this.now() };
    this.due = true;
    return this.open.session;
  }

  async unlock(id, pin) {
    const vault = this.vaults.get(id);
    if (!vault) throw fail('no_copy');
    if (vault.expired()) {
      await this.expire(vault);
      if (!this.vaults.has(id)) throw fail('expired');
      if (vault.expired()) throw fail('unknown_connection');
    }
    try { await vault.open(pin); } catch (e) {
      if (e.reason === 'too_many' || e.reason === 'expired') await this.remove(vault, e.reason);
      throw e;
    }
    // Deleted while the PIN was being checked.
    if (this.vaults.get(id) !== vault) { vault.lock(); throw fail('no_copy'); }
    this.log({ event: 'copy_opened' });
    return this.enter(vault);
  }

  lock() {
    if (this.open) { this.open.vault.lock(); this.open = null; }
  }

  /** The open vault for this page's session, or null. */
  use(session, active = true) {
    this.watch();
    if (!this.open || typeof session !== 'string') return null;
    const [a, b] = [session, this.open.session].map((s) => crypto.createHash('sha256').update(s).digest());
    if (!crypto.timingSafeEqual(a, b)) return null;
    if (active) this.open.usedAt = this.now();
    return this.open.vault;
  }

  /** Lock after a quiet spell, sleep included. Not while an answer is being written. */
  watch() {
    if (this.open && !this.answering && Math.abs(this.now() - this.open.usedAt) >= IDLE_MS) { this.lock(); this.log({ event: 'copy_locked' }); }
  }

  /**
   * Seven days without the portal. Deleted only when the Mac really is offline.
   * Online, or not sure yet (lid just opened, clock just corrected), ask first.
   */
  async expire(vault) {
    if (this.online) await this.heard(vault, await this.call('standing', { body: { id: vault.id } }));
    else if (this.offline) await this.remove(vault, 'expired');
  }

  /** `reason` is shown to whoever opens the page next; null says nothing. */
  async remove(vault, reason) {
    if (this.open && this.open.vault === vault) this.lock();
    this.vaults.delete(vault.id);
    const lost = vault.turnIds().length;
    await vault.wipe();
    if (!reason) return;
    this.log({ event: 'copy_deleted', reason, unsent: lost });
    try { fs.writeFileSync(path.join(this.root, 'removed.json'), JSON.stringify({ name: vault.meta.name, reason, unsent: lost, at: this.now() }), { mode: 0o600 }); } catch { /* only a notice */ }
  }
  forget(id) { const v = this.vaults.get(id); return v ? this.remove(v, 'forgotten') : Promise.resolve(); }

  // ── Reading ───────────────────────────────────────────────────────────────
  status() {
    let removed = null;
    try { removed = JSON.parse(fs.readFileSync(path.join(this.root, 'removed.json'), 'utf8')); if (Math.abs(this.now() - removed.at) > 7 * DAY) removed = null; } catch { /* none */ }
    return {
      people: [...this.vaults.values()].map((v) => ({ id: v.id, name: v.meta.name, daysLeft: v.daysLeft(), paused: v.meta.paused, unsent: v.turnIds().length })),
      open: this.open ? this.open.vault.id : null,
      removed,
    };
  }

  /** Finish what a refresh while locked could not: keep the names, drop sent turns now in the copy. */
  tidy(vault) {
    const copy = vault.read('copy', { chats: [], takenAt: 0, clientsAt: 0 });
    let names = vault.read('names', {});
    // Client chats may be from an earlier copy than the rest (see apply).
    const about = (t) => t.clientRef || (copy.chats.find((c) => c.id === t.sent) || {}).clientRef;
    const done = vault.turns().filter((t) => t.sent && t.sentAt <= (about(t) ? copy.clientsAt : copy.takenAt));
    const live = copy.chats.filter((c) => Date.parse(c.expiresAt) > this.now());
    if (done.length) {
      for (const t of done) {
        const was = names[t.sent] || {};
        names[t.sent] = { ...was, ...t.names };
        // The portal could not say what its codes stand for, so keep the words themselves.
        if (t.own) names[t.sent].said = { ...was.said, [t.at]: [t.text, t.answer] };
      }
      vault.write('names', names);
      done.forEach((t) => vault.removeTurn(t.id));
    }
    if (live.length !== copy.chats.length) { copy.chats = live; vault.write('copy', copy); }
    if (Object.keys(names).some((id) => !live.some((c) => c.id === id)) && copy.takenAt && copy.clientsAt === copy.takenAt) {
      names = Object.fromEntries(Object.entries(names).filter(([id]) => live.some((c) => c.id === id)));
      vault.write('names', names);
    }
    return { copy, names };
  }

  view(vault) {
    const { copy, names } = this.tidy(vault);
    const chats = copy.chats.map((c) => {
      const n = { ...c.names, ...names[c.id] };
      return { id: c.id, alias: c.offlineId || null, title: putBack(c.title, n), client: c.client, clientRef: c.clientRef, updatedAt: c.updatedAt,
        messages: c.messages.map((m) => {
          const own = m.offline && n.said && n.said[new Date(m.at).toISOString()];
          return { role: m.role, text: own ? own[m.role === 'user' ? 0 : 1] : putBack(m.text, n), at: m.at, offline: m.offline };
        }) };
    });
    const turns = vault.turns();
    for (const t of turns) {
      let c = chats.find((x) => x.id === t.chatId || x.alias === t.chatId);
      if (!c) { c = { id: t.chatId, alias: null, title: t.text.slice(0, 60), client: t.client || null, clientRef: t.clientRef || null, updatedAt: t.at, messages: [] }; chats.push(c); }
      const state = t.sent ? 'sent' : 'waiting';
      c.messages.push({ role: 'user', text: t.text, at: t.at, offline: true, state }, { role: 'assistant', text: t.answer, at: t.at, offline: true, state, task: t.task });
      if (t.at > c.updatedAt) c.updatedAt = t.at;
    }
    // Stable, so a question stays with its answer.
    chats.forEach((c) => c.messages.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)));
    chats.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const unsent = turns.filter((t) => !t.sent);
    return {
      name: vault.meta.name, copiedAt: copy.takenAt, daysLeft: vault.daysLeft(), chats, waiting: unsent.length,
      attention: unsent.filter((t) => this.answers.has(t.id)).map((t) => ({ turn: t.id, text: t.text, answer: t.answer, ...this.answers.get(t.id) })),
      draft: vault.read('draft', null),
    };
  }

  // ── Writing ───────────────────────────────────────────────────────────────
  /** Saved before the answer is shown. Works even if the copy locked meanwhile. */
  add(vault, { chat, chatId, task, text, answer }) {
    if (this.vaults.get(vault.id) !== vault) throw fail('no_copy');
    vault.addTurn({ id: crypto.randomUUID(), chatId, clientRef: (chat && chat.clientRef) || null, client: (chat && chat.client) || null, at: new Date(this.now()).toISOString(), task, text, answer });
    this.due = true;
  }

  decide(vault, { turn, hide = [], keep = [] }) {
    const t = vault.turns().find((x) => x.id === turn && !x.sent);
    if (!t) throw fail('not_found');
    vault.addTurn({ ...t, decision: { confirmedNames: hide, ignoredWords: keep, reviewed: true } });
    this.answers.delete(turn);
    this.due = true;
  }

  discard(vault, turn) {
    if (!vault.turnIds().includes(turn)) throw fail('not_found');
    vault.removeTurn(turn); this.answers.delete(turn);
  }

  // ── The portal ────────────────────────────────────────────────────────────
  /** Called after every connection check. */
  async tick(online, offline = !online) {
    this.watch();
    const back = online && !this.online;
    this.online = online; this.offline = offline;
    for (const v of [...this.vaults.values()]) if (v.expired()) await this.expire(v);
    if (!online) { this.warn(); return; }
    if (back) {
      this.due = true;
      const n = [...this.vaults.values()].filter((v) => !v.isOpen).reduce((sum, v) => sum + v.turnIds().length, 0);
      if (n) this.notify({ title: 'Offline chats are ready to send', body: 'Open Opal Assist Anywhere and enter your PIN to add them to Opal Assist.' });
    }
    if (this.busy) return;
    this.busy = true;
    const due = this.due; this.due = false;
    try {
      for (const v of [...this.vaults.values()]) {
        if (!due && Math.abs(this.now() - (this.checkedAt.get(v.id) || 0)) < REFRESH_MS) continue;
        this.checkedAt.set(v.id, this.now());
        await this.sync(v);
      }
    } catch (e) { this.log({ event: 'copy_sync_failed', reason: e.reason || e.code || e.name }); } finally { this.busy = false; }
  }

  /** Work that would be lost if the Mac stays away much longer. Once a day. */
  warn() {
    for (const v of this.vaults.values()) {
      if (v.daysLeft() > 2 || !v.turnIds().length || Math.abs(this.now() - (this.warnedAt.get(v.id) || 0)) < DAY) continue;
      this.warnedAt.set(v.id, this.now());
      this.notify({ title: 'Connect to the internet soon', body: 'Offline chats on this Mac are deleted after 7 days without a connection.' });
    }
  }

  /** false when there is nothing more to do with this vault now. */
  async heard(vault, r) {
    if (!r.ok || this.vaults.get(vault.id) !== vault) return false;
    if (r.json.standing === 'ended') { await this.remove(vault, 'ended'); return false; }
    if (r.json.standing === 'paused') {
      if (this.open && this.open.vault === vault) this.lock();
      vault.contact(true); return false;
    }
    if (r.json.standing !== 'active') return false;
    vault.contact(false);
    return true;
  }

  async sync(vault) {
    if (!vault.sync) { await this.heard(vault, await this.call('standing', { body: { id: vault.id } })); return; }
    const { token } = vault.sync;
    if (vault.isOpen) {
      let sent = 0;
      for (const t of vault.turns()) {
        const said = this.answers.get(t.id);
        if (t.sent || (said && said.kind !== 'later')) continue;
        const r = await this.call('additions', { token, body: { id: t.id, chatId: t.chatId, clientRef: t.clientRef, at: t.at, text: t.text, answer: t.answer, ...t.decision } });
        if (r.status === 400) { this.answers.set(t.id, { kind: 'refused' }); continue; }
        // This one failed there; the others may not. It is tried again next time.
        if (!r.ok && r.status) { this.answers.set(t.id, { kind: 'later' }); continue; }
        if (!(await this.heard(vault, r))) return;
        const { result } = r.json;
        if (result === 'saved') {
          this.answers.delete(t.id);
          // Discarded or changed in the meantime: leave that as it is.
          if (vault.turnIds().includes(t.id)) vault.addTurn({ ...t, sent: r.json.chatId || t.chatId, sentAt: this.now(), names: r.json.names || {}, own: Boolean(r.json.repeat) });
          sent += 1;
        } else if (result === 'review') this.answers.set(t.id, { kind: 'review', words: r.json.words, preview: r.json.preview, listMissing: r.json.listMissing, notFound: r.json.notFound, before: t.decision });
        else this.answers.set(t.id, { kind: result === 'later' ? 'later' : 'refused' });
      }
      if (sent) this.log({ event: 'offline_turns_sent', count: sent });
    }
    const takenAt = this.now();
    const r = await this.call('copy', { token });
    if (await this.heard(vault, r)) this.apply(vault, r.json, takenAt);
  }

  apply(vault, { chats, existing, clientsUnavailable }, takenAt) {
    let all = chats; let clientsAt = takenAt;
    if (clientsUnavailable) {
      // The portal could not say which clients are theirs today. Keep the client
      // chats already here, less any since deleted. That means reading them.
      if (!vault.isOpen) return;
      const old = vault.read('copy', { chats: [], clientsAt: 0 });
      clientsAt = old.clientsAt;
      all = chats.concat(old.chats.filter((c) => c.clientRef && existing.includes(c.id)));
    }
    vault.write('copy', { chats: all, takenAt, clientsAt });
    if (vault.isOpen) this.tidy(vault);
  }
}

module.exports = { Chats, IDLE_MS };
