'use strict';

/**
 * THE PRACTICE'S OFF SWITCH, FOR A LAPTOP IT CANNOT REACH.
 *
 * Opa's normal off switch lives in the portal, which an offline laptop cannot
 * ask. So the helper records the portal's last answer while online, and that
 * answer expires. A laptop that has not checked in for LEASE_DAYS stops
 * offering offline AI until it does. A "no" takes effect at once.
 */

const fs = require('fs');
const path = require('path');

const LEASE_DAYS = 7;

class Permission {
  constructor(file) {
    this.file = file;
    this.value = null;
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (typeof v.allowed === 'boolean' && Number.isFinite(v.confirmedAt)) this.value = v;
    } catch { /* missing or damaged: treated as never granted */ }
  }

  record(allowed, now) {
    // Saved at most hourly unless the answer changed, to spare the disk.
    this.value = { allowed, confirmedAt: now }; // in force even if the save below fails
    if (this.saved === allowed && Math.abs(now - this.savedAt) < 3600000) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.value), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
    this.saved = allowed;
    this.savedAt = now;
  }

  /** null when allowed, else why not. */
  problem(now) {
    if (!this.value) return 'never_authorised';
    if (!this.value.allowed) return 'switched_off_by_practice';
    const age = now - this.value.confirmedAt;
    // More than a few minutes in the future means the clock was moved.
    if (age > LEASE_DAYS * 86400000 || age < -300000) return 'authorisation_expired';
    return null;
  }
}

module.exports = { Permission, LEASE_DAYS };
