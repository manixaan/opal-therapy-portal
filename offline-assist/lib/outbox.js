'use strict';

/**
 * USE RECORDS WAITING TO REACH THE PORTAL.
 *
 * One small file per use, so damage to one cannot touch another. A record is
 * an id, a time to the minute, a task and an outcome. There is no field for
 * words, and `begin` takes nothing but the task name.
 *
 *   begin   saved to disk BEFORE the model is asked. If it cannot be saved,
 *           the model is not asked: no unrecorded use.
 *   finish  updates the outcome. If the Mac dies first, the record stays as
 *           'started', which is the truth.
 *   remove  only once the portal has confirmed it is stored.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BATCH = 50; // the portal accepts no more than this at once
const TASKS = ['ask', 'rephrase', 'case_note'];
const OUTCOMES = ['started', 'answered', 'stopped', 'failed'];
const NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const MINUTE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/;

class Outbox {
  constructor(dir, { log = () => {} } = {}) {
    this.dir = dir;
    this.log = log;
    this.active = new Map(); // id → record, for requests still running
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.stuck = 0; // vanished, or damaged and could not be renamed
    this.ids = new Set(fs.readdirSync(dir).map((f) => NAME.exec(f)).filter(Boolean).map((m) => m[1]));
  }

  /** Records ready to send. A running request is not ready. */
  get waiting() { return this.ids.size - this.active.size; }

  /** Set aside, never sent. Counted so that a lost record is not a silent one. */
  get damaged() {
    try { return this.stuck + fs.readdirSync(this.dir).filter((f) => f.endsWith('.json.damaged')).length; } catch { return this.stuck; }
  }

  write(record) {
    const file = path.join(this.dir, `${record.id}.json`);
    const fd = fs.openSync(`${file}.tmp`, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(record));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(`${file}.tmp`, file);
    // Also flush the folder, or a power cut could lose the new file's name.
    const dir = fs.openSync(this.dir, 'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  }

  /** Throws if the record cannot be saved. */
  begin(task, now) {
    if (!TASKS.includes(task)) throw new Error('unknown_task');
    const record = {
      id: crypto.randomUUID(),
      usedAt: new Date(Math.floor(now / 60000) * 60000).toISOString(),
      task,
      outcome: 'started',
    };
    try { this.write(record); } catch (e) {
      // The model will not be asked, so leave nothing that says it was.
      for (const f of ['.json', '.json.tmp']) try { fs.unlinkSync(path.join(this.dir, record.id + f)); } catch { /* not there */ }
      throw e;
    }
    this.ids.add(record.id);
    this.active.set(record.id, record);
    return record.id;
  }

  finish(id, outcome) {
    const record = this.active.get(id);
    try { this.write({ ...record, outcome }); } catch (e) { this.log({ event: 'record_not_updated', reason: e.code || e.name }); }
    this.active.delete(id);
  }

  /** Up to BATCH records. A damaged file is set aside and kept, never sent. */
  next() {
    const records = [];
    for (const id of this.ids) {
      if (records.length === BATCH) break;
      if (this.active.has(id)) continue;
      const file = path.join(this.dir, `${id}.json`);
      let raw;
      try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
        // Unreadable right now is not the same as damaged: leave it to retry.
        this.log({ event: 'record_unreadable', reason: e.code });
        if (e.code === 'ENOENT') { this.ids.delete(id); this.stuck += 1; }
        continue;
      }
      const record = parse(raw, id);
      if (record) { records.push(record); continue; }
      this.log({ event: 'record_damaged' });
      this.ids.delete(id);
      try { fs.renameSync(file, `${file}.damaged`); } catch { this.stuck += 1; }
    }
    return records;
  }

  remove(ids) {
    for (const id of ids) {
      try { fs.unlinkSync(path.join(this.dir, `${id}.json`)); } catch (e) {
        // Still on disk, so it will be sent again. The portal ignores repeats.
        if (e.code !== 'ENOENT') { this.log({ event: 'record_not_removed', reason: e.code }); continue; }
      }
      this.ids.delete(id);
    }
  }
}

/** Rebuilt field by field, so nothing extra in the file can travel. */
function parse(raw, id) {
  try {
    const { usedAt, task, outcome } = JSON.parse(raw);
    if (!MINUTE.test(usedAt) || new Date(usedAt).toISOString() !== usedAt) return null;
    if (!TASKS.includes(task) || !OUTCOMES.includes(outcome)) return null;
    return { id, usedAt, task, outcome };
  } catch { return null; }
}

module.exports = { Outbox, BATCH };
