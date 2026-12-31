'use strict';

/**
 * READING IN THE BACKGROUND.
 *
 * Reading a scan takes many seconds, so an upload only stores the file and
 * answers; this queue reads what was stored. One document at a time across the
 * whole portal (recognising a scan is heavy work and the server is small),
 * taking turns between records.
 *
 * The queue lives in memory, the truth lives in the database: a document that
 * has not been read says so on its own row (onboarding-returns-db isUnread), so
 * after a restart the work is picked up again when the record is next looked at.
 */

const log = require('./logger').createLogger('onboarding-returns-queue');

/**
 * @param {(assignmentId: string, ctx: object) => Promise<boolean>} work  reads ONE document; true while more remain
 */
function createQueue(work) {
  const jobs = new Map(); // assignmentId → ctx
  let current = null;
  let running = null;

  async function run() {
    while (jobs.size) {
      const [id, ctx] = jobs.entries().next().value;
      jobs.delete(id);
      current = id;
      let more = false;
      try { more = await work(id, ctx); } catch (err) { log.error('background reading failed', { error: err && err.message, assignmentId: id }); }
      // To the back of the line, so one large folder does not hold up another record.
      if (more && !jobs.has(id)) jobs.set(id, ctx);
      current = null;
    }
    running = null;
  }

  return {
    add(assignmentId, ctx) {
      jobs.set(assignmentId, ctx);
      if (!running) running = Promise.resolve().then(run);
    },
    has: (assignmentId) => current === assignmentId || jobs.has(assignmentId),
    /** Resolves when nothing is left to read (tests). */
    idle: async () => { while (running) await running; },
  };
}

/** One settle at a time per record: two answers arriving together must not undo each other. */
function createLocks() {
  const tails = new Map();
  return function withLock(key, fn) {
    const next = (tails.get(key) || Promise.resolve()).then(fn);
    const tail = next.catch(() => {});
    tails.set(key, tail);
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return next;
  };
}

module.exports = { createQueue, createLocks };
