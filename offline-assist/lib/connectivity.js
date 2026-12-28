'use strict';

/**
 * ONLINE OR OFFLINE? A small state machine with no I/O, so every path can be
 * tested. It is slow to change its mind on purpose: Wi-Fi that drops for two
 * seconds must not bounce a clinician between two assistants.
 *
 * Readings:
 *   'up'       the portal answered over HTTPS (any status: the link works)
 *   'down'     no answer
 *   'no_link'  the Mac has no network address at all
 *   'unknown'  the check itself failed to run
 *
 * 'unknown' is a state of its own. Not being able to tell is not the same as
 * being offline, and the offline assistant stays shut in that case.
 */

const DEFAULTS = Object.freeze({ downAfter: 3, upAfter: 3, unknownAfter: 5, sleepGapMs: 60000 });

class Connectivity {
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.state = 'starting';
    this.since = null;
    this.lastAt = null;
    // Just started or just woken. Wi-Fi takes a moment to join, so having no
    // network yet is not an outage until it has lasted.
    this.settling = true;
    this.streak = { kind: null, count: 0 };
  }

  /** The latest reading: 'up', 'down', 'unknown', or null just after waking. */
  get latest() { return this.streak.kind; }

  /** True if the last reading is too old to act on: asleep, or checks stalled. */
  stale(now) { return this.lastAt === null || Math.abs(now - this.lastAt) > this.options.sleepGapMs; }

  /** Record one reading. Returns the new state if it changed, else null. */
  observe(reading, now) {
    if (this.since === null) this.since = now;
    // The lid was closed. Old readings say nothing about this network, so an
    // old "offline" has to be earned again before anything opens.
    if (this.lastAt !== null && this.stale(now)) {
      this.streak = { kind: null, count: 0 };
      this.settling = true;
      if (this.state === 'offline') this.state = 'starting';
    }
    this.lastAt = now;

    const kind = reading === 'no_link' ? 'down' : reading;
    this.streak = this.streak.kind === kind ? { kind, count: this.streak.count + 1 } : { kind, count: 1 };

    const { downAfter, upAfter, unknownAfter } = this.options;
    let next = this.state;
    if (kind === 'down' && ((reading === 'no_link' && !this.settling) || this.streak.count >= downAfter)) next = 'offline';
    if (kind === 'up' && (this.state !== 'offline' || this.streak.count >= upAfter)) next = 'online';
    if (kind === 'unknown' && this.streak.count >= unknownAfter) next = 'unknown';
    if (kind === 'up' || next === 'offline') this.settling = false;
    if (next === this.state) return null;
    this.state = next;
    this.since = now;
    return next;
  }

  /** Check gently while settled, quickly while something is changing. */
  nextDelayMs() {
    return this.state === 'online' && this.streak.kind === 'up' ? 15000 : 3000;
  }
}

module.exports = { Connectivity };
