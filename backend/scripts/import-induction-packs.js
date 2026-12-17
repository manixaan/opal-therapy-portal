#!/usr/bin/env node
'use strict';

/**
 * IMPORT INDUCTION PACKS — place every backend/induction-packs/*.json in an
 * organisation's Assign Learning as a draft, without opening the portal.
 *
 *   npm run inductions:import                        # the first owner's organisation
 *   npm run inductions:import -- --email owner@x     # a named owner's organisation
 *   npm run inductions:import -- --refresh           # also refresh revised packs
 *
 * --refresh brings a revised pack into a database that already holds it, for
 * as long as it is safe to: a workflow that has never been assigned
 * (current_version 0, so no learner has a pinned copy) has its draft replaced,
 * matched on the pack title ignoring case; and each pack walkthrough whose
 * steps differ from its published version gets a new published version, the
 * way the workshop's Publish does — learners mid-way restart that module on
 * their next visit, which is the engine's normal rule for an update. A
 * workflow that HAS been assigned is left alone and reported.
 *
 * Runs exactly what "Import existing" runs for packs (importInductionPacks in
 * learning-routes.js): idempotent by title, so a pack already present — and
 * any edits the Owner has made to it — is left alone. The commands above are
 * for local databases; the script reads backend/.env like the server does.
 *
 * On a hosted site (its SSH console, where the app settings are the
 * environment), use the form that protects what people did in the portal:
 *
 *   node scripts/import-induction-packs.js --refresh --keep-edited --dry-run
 *   node scripts/import-induction-packs.js --refresh --keep-edited
 *
 * --keep-edited covers every organisation, leaves alone any induction or
 * walkthrough changed since it was placed, and adds nothing (a pack an Owner
 * removed stays removed). --dry-run reports the same changes and saves none.
 * Each organisation is refreshed in one transaction: all of it or none.
 * The server runs this form itself at start-up (refreshHosted in server.js),
 * so a revised pack goes live with the deploy that carries it.
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { pool } = require('../database');
const { importInductionPacks } = require('../learning-routes');
const lc = require('../learning-content');
const { loadPacks } = require('../induction-packs');

async function resolveOwner(email) {
  let { rows } = email
    ? await pool.query(
      `SELECT id, organisation_id FROM users WHERE lower(email) = lower($1) AND role = 'owner'`, [email])
    : await pool.query(
      `SELECT id, organisation_id FROM users WHERE role = 'owner' AND organisation_id IS NOT NULL ORDER BY created_at LIMIT 1`);
  if (!rows.length || !rows[0].organisation_id) {
    throw new Error(email ? `No owner login with an organisation for ${email}` : 'No owner login with an organisation found');
  }
  return rows[0];
}

async function refreshPacks(org, { keepEdited = false, dryRun = false } = {}) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await refreshIn(db, org, keepEdited);
    await db.query(dryRun ? 'ROLLBACK' : 'COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

async function refreshIn(db, org, keepEdited) {
  // "Edited" means updated since it was placed. A hosted refresh places it
  // afresh, so the two dates match again and the next revision goes in too.
  const stamp = keepEdited ? 'created_at = NOW(), updated_at = NOW()' : 'updated_at = NOW()';
  const { packs } = loadPacks();
  for (const p of packs) {
    const content = { sections: p.sections };
    if (p.sequential) content.sequential = true;
    const { rows: wfs } = await db.query(
      `SELECT id, title, current_version, draft_content, updated_at > created_at AS edited FROM learning_workflows
        WHERE organisation_id IS NOT DISTINCT FROM $1 AND lower(trim(title)) = lower(trim($2))`, [org, p.title]);
    for (const w of wfs) {
      if (Number(w.current_version) > 0) { console.log(`· kept    ${w.title} — already assigned, edit it in the portal`); continue; }
      if (keepEdited && lc.equalContent(w.draft_content, content)) { console.log(`= current ${w.title}`); continue; }
      if (keepEdited && w.edited) { console.log(`· kept    ${w.title} — edited in the portal`); continue; }
      await db.query(
        `UPDATE learning_workflows SET title = $2, description = $3, category = $4, draft_content = $5, ${stamp}
          WHERE id = $1`, [w.id, p.title, p.description, p.category, JSON.stringify(content)]);
      console.log(`↻ refreshed ${p.title} (draft)`);
    }
    for (const m of p.walkthroughs) {
      const { rows } = await db.query(
        `SELECT m.id, m.current_version, m.updated_at > m.created_at AS edited, v.steps, v.title, v.description FROM walkthrough_modules m
           LEFT JOIN walkthrough_module_versions v ON v.module_id = m.id AND v.version = m.current_version
          WHERE m.organisation_id IS NOT DISTINCT FROM $1 AND m.key = $2`, [org, m.key]);
      const row = rows[0];
      if (!row) continue;
      // Step keys are generated when absent, so compare without them.
      const strip = (steps) => (steps || []).map((s) => Object.assign({}, s, { key: undefined }));
      const same = lc.equalContent(strip(row.steps), strip(m.steps)) && row.title === m.title && (row.description || '') === m.description;
      if (same) continue;
      if (keepEdited && row.edited) { console.log(`· kept    walkthrough ${m.key} — edited in the portal`); continue; }
      const v = Number(row.current_version) + 1;
      await db.query(
        `UPDATE walkthrough_modules SET title = $2, description = $3, minutes = $4, thumb = $5,
                start_context = $6::jsonb, draft_steps = $7::jsonb, current_version = $8, ${stamp}
          WHERE id = $1`,
        [row.id, m.title, m.description, m.minutes, m.thumb || null, JSON.stringify(m.start_context), JSON.stringify(m.steps), v]);
      await db.query(
        `INSERT INTO walkthrough_module_versions (module_id, version, title, description, minutes, roles, thumb, start_context, steps)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9::jsonb)`,
        [row.id, v, m.title, m.description, m.minutes, JSON.stringify(m.roles), m.thumb || null,
          JSON.stringify(m.start_context), JSON.stringify(m.steps)]);
      console.log(`↻ republished walkthrough ${m.key} → v${v}`);
    }
  }
}

async function refreshHosted(dryRun) {
  const { rows } = await pool.query(
    `SELECT DISTINCT organisation_id AS org FROM users WHERE role = 'owner' AND organisation_id IS NOT NULL ORDER BY 1`);
  for (const { org } of rows) {
    console.log(`Organisation ${org}`);
    await refreshPacks(org, { keepEdited: true, dryRun });
  }
  console.log(dryRun ? 'Preview only — nothing was saved.' : 'Done.');
}

async function main() {
  const has = (flag) => process.argv.includes(flag);
  if (has('--dry-run') && !has('--keep-edited')) throw new Error('--dry-run goes with --refresh --keep-edited');
  if (has('--keep-edited')) {
    if (!has('--refresh')) throw new Error('--keep-edited goes with --refresh');
    return refreshHosted(has('--dry-run'));
  }
  const i = process.argv.indexOf('--email');
  const owner = await resolveOwner(i > -1 ? process.argv[i + 1] : null);
  if (process.argv.includes('--refresh')) await refreshPacks(owner.organisation_id);
  const { created, skipped } = await importInductionPacks(owner.organisation_id, owner.id);
  created.forEach((c) => console.log(`✓ added   ${c.title} (${c.items} items, draft)`));
  skipped.forEach((s) => console.log(`· skipped ${s.title} — ${s.reason.replace(/_/g, ' ')}`));
  if (!created.length && !skipped.length) console.log('No induction packs found.');
}

if (require.main === module) {
  main()
    .catch((e) => { console.error(`✗ ${e.message}`); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { refreshPacks, refreshHosted };
