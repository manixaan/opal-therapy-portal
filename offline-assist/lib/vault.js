'use strict';

/**
 * THE ENCRYPTED COPY of one person's Opal Assist chats, on this Mac.
 *
 *   PIN ─scrypt─┐
 *               ├─► unlocks the private key and the portal secret (meta.json)
 *   Keychain ───┘
 *
 * A short PIN alone could be guessed at leisure from a stolen disk. The random
 * Keychain secret stops that: it is only readable while this Mac user is
 * signed in. Deleting it makes the copy unreadable for good, which is how a
 * wipe works even if the disk keeps old blocks.
 *
 * Everything else is sealed to the PUBLIC key. So after the first unlock the
 * copy can be refreshed, and an answer already being written can be saved,
 * while the chats themselves are locked. Every sealed file is tied to its
 * vault and its name, so files cannot be swapped around.
 *
 * What this does not stop: a program already running as this Mac user while
 * the copy is unlocked. Nothing on the Mac could.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DAY = 86400000;
const KEEP_DAYS = 7;
const MAX_TRIES = 10;
const FREE_TRIES = 5;
const WAITS_MS = [30e3, 60e3, 5 * 60e3, 15 * 60e3, 30 * 60e3]; // after tries 5 to 9
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const fail = (reason, extra) => Object.assign(new Error(reason), { reason, ...extra });

/** null when usable, else why not. */
function pinProblem(pin) {
  if (typeof pin !== 'string' || pin.length < 6 || pin.length > 100) return 'pin_length';
  const step = (d) => [...pin].every((c, i) => i === 0 || c.charCodeAt(0) - pin.charCodeAt(i - 1) === d);
  return new Set(pin).size < 3 || step(1) || step(-1) ? 'pin_easy' : null;
}

/** Whole, flushed, then swapped in: a power cut leaves the old file or the new one. */
function save(file, data) {
  const fd = fs.openSync(`${file}.tmp`, 'w', 0o600);
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(`${file}.tmp`, file);
  const dir = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
}

function encrypt(key, aad, plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function decrypt(key, aad, data) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(aad)).setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]);
}
const hkdf = (ikm, salt, info) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, 32));
const POINT = 44; // an X25519 public key in SPKI form

class Vault {
  constructor({ dir, id, keychain, now = Date.now, scrypt = SCRYPT }) {
    Object.assign(this, { dir, id, keychain, now, scrypt });
    this.priv = null;  // set only while open
    this.sync = null;  // { pub, token } from the first unlock until this program restarts
    this.meta = null;
  }

  static async create({ root, id, name, token, pin, keychain, now = Date.now, scrypt = SCRYPT }) {
    const problem = pinProblem(pin);
    if (problem) throw fail(problem);
    if (!UUID.test(id)) throw fail('bad_id');
    const v = new Vault({ dir: path.join(root, id), id, keychain, now, scrypt });
    const salt = crypto.randomBytes(32);
    const secret = crypto.randomBytes(32);
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
    const pub = publicKey.export({ type: 'spki', format: 'der' });
    await keychain.set(id, secret.toString('hex'));
    try {
      const kek = await v.kek(pin, salt, secret);
      const inside = JSON.stringify({ token, pub: pub.toString('base64'), priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') });
      fs.mkdirSync(path.join(v.dir, 'turns'), { recursive: true, mode: 0o700 });
      v.meta = { v: 1, id, name: String(name).slice(0, 80), salt: salt.toString('base64'), keys: encrypt(kek, `${id}:keys`, inside).toString('base64'), tries: 0, waitUntil: 0, contactAt: now(), paused: false };
      v.saveMeta();
    } catch (e) { await v.wipe(); throw e; }
    v.sync = { pub, token };
    v.priv = privateKey;
    return v;
  }

  /** The vault in a folder, or null if there is not a readable one. */
  static load(options) {
    const v = new Vault(options);
    try { v.meta = JSON.parse(fs.readFileSync(path.join(v.dir, 'meta.json'), 'utf8')); } catch { return null; }
    return v.meta && v.meta.v === 1 && v.meta.id === v.id ? v : null;
  }

  async kek(pin, salt, secret) {
    const slow = await new Promise((resolve, reject) => {
      crypto.scrypt(pin.normalize('NFKC'), salt, 32, this.scrypt, (e, k) => (e ? reject(e) : resolve(k)));
    });
    return hkdf(slow, secret, `opal-offline-chats:${this.id}`);
  }

  saveMeta() { save(path.join(this.dir, 'meta.json'), JSON.stringify(this.meta)); }

  get isOpen() { return this.priv !== null; }

  /** Days left before the copy is deleted for not having reached the portal. */
  daysLeft() { return Math.ceil((this.meta.contactAt + KEEP_DAYS * DAY - this.now()) / DAY); }
  expired() { return this.now() - this.meta.contactAt > KEEP_DAYS * DAY; }

  /** The portal confirmed this Mac may keep the copy. */
  contact(paused) {
    const now = this.now();
    const same = this.meta.paused === paused && Math.abs(now - this.meta.contactAt) < 3600000;
    if (paused && !this.meta.paused) this.lock();
    this.meta.paused = paused;
    if (same) return;
    this.meta.contactAt = now; // paused is still in touch: the 7 days are about not being
    this.saveMeta();
  }

  async open(pin) {
    const now = this.now();
    if (this.expired()) throw fail('expired');
    if (this.meta.contactAt > now + 3600000) throw fail('clock_changed');
    if (this.meta.paused) throw fail('paused');
    if (typeof pin !== 'string' || !pin || pin.length > 100) throw fail('wrong_pin', { left: MAX_TRIES - this.meta.tries });
    // Not a wrong PIN, so not counted as one.
    const secret = await this.keychain.get(this.id).catch(() => null);
    if (!secret) throw fail('keychain_unavailable');
    if (this.meta.waitUntil > now) throw fail('wait', { waitMs: this.meta.waitUntil - now });
    // Counted and saved BEFORE it is tried, so pulling the plug, or trying many
    // at once, gains nothing.
    this.meta.tries += 1;
    if (this.meta.tries > MAX_TRIES) throw fail('too_many');
    const wait = this.meta.tries >= FREE_TRIES ? WAITS_MS[this.meta.tries - FREE_TRIES] || 0 : 0;
    this.meta.waitUntil = wait ? now + wait : 0;
    this.saveMeta();
    const tried = this.meta.tries;
    const kek = await this.kek(pin, Buffer.from(this.meta.salt, 'base64'), Buffer.from(secret, 'hex'));
    let inside;
    try { inside = JSON.parse(decrypt(kek, `${this.id}:keys`, Buffer.from(this.meta.keys, 'base64'))); } catch {
      if (tried >= MAX_TRIES) throw fail('too_many');
      throw fail('wrong_pin', { left: MAX_TRIES - tried, waitMs: wait });
    }
    this.meta.tries = 0; this.meta.waitUntil = 0;
    this.saveMeta();
    if (this.meta.paused) throw fail('paused'); // while the PIN was being checked
    this.priv = crypto.createPrivateKey({ key: Buffer.from(inside.priv, 'base64'), format: 'der', type: 'pkcs8' });
    this.sync = { pub: Buffer.from(inside.pub, 'base64'), token: inside.token };
  }

  lock() { this.priv = null; }

  async wipe() {
    this.priv = null; this.sync = null;
    await this.keychain.remove(this.id).catch(() => {});
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  // ── Sealed files ──────────────────────────────────────────────────────────
  write(name, value) {
    if (!this.sync) throw fail('locked');
    const one = crypto.generateKeyPairSync('x25519');
    const point = one.publicKey.export({ type: 'spki', format: 'der' });
    const shared = crypto.diffieHellman({ privateKey: one.privateKey, publicKey: crypto.createPublicKey({ key: this.sync.pub, format: 'der', type: 'spki' }) });
    const aad = `${this.id}:${name}`;
    save(path.join(this.dir, name), Buffer.concat([point, encrypt(hkdf(shared, Buffer.concat([point, this.sync.pub]), aad), aad, JSON.stringify(value))]));
  }

  /** The value, or `missing` if there is no such file. Damage throws. */
  read(name, missing) {
    if (!this.priv) throw fail('locked');
    let data;
    try { data = fs.readFileSync(path.join(this.dir, name)); } catch (e) { if (e.code === 'ENOENT') return missing; throw e; }
    try {
      const point = data.subarray(0, POINT);
      const shared = crypto.diffieHellman({ privateKey: this.priv, publicKey: crypto.createPublicKey({ key: point, format: 'der', type: 'spki' }) });
      const aad = `${this.id}:${name}`;
      return JSON.parse(decrypt(hkdf(shared, Buffer.concat([point, this.sync.pub]), aad), aad, data.subarray(POINT)));
    } catch { throw fail('copy_damaged'); }
  }

  // What was written offline: one file each, so damage to one can't touch another.
  turnIds() { try { return fs.readdirSync(path.join(this.dir, 'turns')).filter((f) => UUID.test(f)); } catch { return []; } }
  addTurn(turn) { this.write(path.join('turns', turn.id), turn); }
  removeTurn(id) { if (UUID.test(id)) fs.rmSync(path.join(this.dir, 'turns', id), { force: true }); }
  turns() {
    const out = [];
    for (const id of this.turnIds()) { try { const t = this.read(path.join('turns', id)); if (t) out.push(t); } catch (e) { if (e.reason === 'locked') throw e; } }
    return out.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  }
}

module.exports = { Vault, pinProblem, KEEP_DAYS, MAX_TRIES, UUID };
