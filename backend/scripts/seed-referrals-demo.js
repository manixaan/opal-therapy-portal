#!/usr/bin/env node
'use strict';

/**
 * REFERRALS DEMO — made-up plan managers and waitlist referrers, for trying
 * the Referrals page by hand. Every name and address is invented.
 *
 * Runs ONLY against a local database whose name ends in "_demo".
 *
 *   createdb therapy_scheduler_referrals_demo
 *   DB_NAME=therapy_scheduler_referrals_demo npm run migrate
 *   DB_NAME=therapy_scheduler_referrals_demo node scripts/seed-referrals-demo.js
 *
 * Starts with invented organisations whose suburbs are confirmed, to check, broad only or not known.
 * Press "Find contacts" to bring in the plan managers and waitlist referrers.
 */

const OWNER = { email: 'owner@referrals-demo.test', name: 'Demo Owner', password: 'OpalDemo-2026!' };

const dbName = process.env.DB_NAME || '';
if (!/_demo$/.test(dbName)) { console.error(`Refusing: DB_NAME must end in "_demo" (got "${dbName}").`); process.exit(1); }
if (!/^(localhost|127\.0\.0\.1|::1)$/.test(process.env.DB_HOST || 'localhost')) { console.error('Refusing: demo data is for a local database only.'); process.exit(1); }

const bcrypt = require('bcryptjs');
const { pool } = require('../database');

const PAYERS = [
  ['PLAN_MANAGER', 'Bluegum Plan Services', 'accounts@bluegum.example.test'],
  ['PLAN_MANAGER', 'Tidewater Plan Management', 'invoices@tidewater.example.test'],
  ['PLAN_MANAGER', 'Harbour Budget Partners', null],
  // These two must never reach the referral list.
  ['PARTICIPANT', 'Fictional Client', 'client@example.test'],
  ['NOMINEE', 'Fictional Parent', null],
];
const WAITLIST = [ // client, referrer, company, referrer email
  ['Made Up', 'Robin Sample', 'Redgum Support Coordination', 'robin@redgum.example.test'],
  ['Also Invented', 'Lee Example', 'Example Hospital', null],
  ['Pretend Person', 'Mum', null, null],
];

// Suburb coverage, every kind there is. [name, role, OT, more details, covers, to check, office]
const CONTACTS = [
  ['Banksia Support Coordination', 'support_coordinator', 'reported_none', { coverage_regions: ['north_of_river'] }, ['Joondalup', 'Wanneroo', 'Edgewater', 'Kingsley', 'Greenwood', 'Hillarys'], [], ['Joondalup']],
  ['Saltbush Community Links', 'support_coordinator', 'unknown', {}, ['Broome', 'Cable Beach', 'Djugun', 'Derby', 'Fitzroy Crossing'], ['Kununurra'], ['Broome']],
  ['Wandoo Plan Partners', 'plan_manager', 'reported_none', { coverage_note: 'All of WA' }, [], [], ['West Perth']],
  ['Quokka Recovery Coaching', 'recovery_coach', 'unknown', { blurb: 'Coaches meet people in Fremantle, Cockburn Central and Rockingham' }, [], ['Fremantle', 'Hamilton Hill'], []],
  ['Marri Family Practice', 'gp', 'offered', {}, ['Midland', 'Guildford', 'Bassendean'], [], ['Midland']],
  ['Karri Coordination', 'support_coordinator', 'reported_none', { coverage_regions: ['south_of_river', 'peel'] }, [], [], ['Mandurah']],
  ['Boab Outreach', 'community', 'unknown', {}, ['Kununurra', 'Halls Creek', 'Wyndham'], [], ['Kununurra']],
  ['Example School Network', 'education', 'unknown', {}, [], [], []],
  ['Sandplain Services', 'disability_provider', 'offered', { coverage_regions: ['wheatbelt'] }, ['Northam', 'Merredin'], ['York'], ['Northam']],
  ['Wattle Broad Supports', 'support_coordinator', 'unknown', { coverage_regions: ['north_of_river', 'south_of_river', 'central_perth'] }, [], [], []],
  ['Tuart Regional Supports', 'support_coordinator', 'unknown', { coverage_regions: ['albany', 'north_of_river', 'south_of_river', 'central_perth'], coverage_note: 'Albany and Perth Metro' }, [], [], []],
  ['Hakea Words Only', 'support_coordinator', 'unknown', { coverage_note: 'Regional WA by arrangement' }, [], [], ['Bunbury']],
  ['Zamia Therapy Brokers', 'support_coordinator', 'unknown', { office_regions: ['central_perth'] }, [], [], []],
  ['Riverside Specialists', 'medical_specialist', 'unknown', {}, ['Joondalup', 'Subiaco', 'Nedlands', 'Perth'], [], ['Subiaco', 'Joondalup']],
];

async function addContacts(org, user) {
  const { SUBURBS } = require('../referral-suburbs');
  const code = (n) => [...SUBURBS.values()].find((s) => s.name === n).code;
  for (const [name, role, ot, more, covers, check, office] of CONTACTS) {
    const { rows: [p] } = await pool.query(
      `INSERT INTO referral_profiles (organisation_id, kind, views, name, role_type, coverage_regions, office_regions, coverage_note, blurb, ot_status, ot_evidence, ot_checked_on)
       VALUES ($1,'organisation','{prospect}',$2,$3,$4,$9,$5,$6,$7::varchar,$8,CASE WHEN $7::varchar = 'unknown' THEN NULL ELSE CURRENT_DATE - 1 END) RETURNING id`,
      [org, name, role, more.coverage_regions || [], more.coverage_note || null, more.blurb || null, ot, ot === 'unknown' ? null : 'Invented for the demo', more.office_regions || []]);
    for (const [kind, state, list] of [['coverage', 'confirmed', covers], ['coverage', 'to_check', check], ['office', 'confirmed', office]]) {
      for (const n of list) {
        await pool.query(
          `INSERT INTO referral_profile_suburbs (profile_id, kind, suburb_code, state, how_known, confirmed_by, confirmed_at)
           VALUES ($1,$2,$3,$4::varchar, CASE WHEN $4::varchar = 'confirmed' THEN 'Invented for the demo' END, CASE WHEN $4::varchar = 'confirmed' THEN $5::uuid END, CASE WHEN $4::varchar = 'confirmed' THEN NOW() END)`,
          [p.id, kind, code(n), state, user]);
      }
    }
  }
}

(async () => {
  if ((await pool.query('SELECT 1 FROM users WHERE email = $1', [OWNER.email])).rows[0]) { console.log('Already seeded. Nothing was changed.'); return; }
  let { rows: [org] } = await pool.query('SELECT id FROM organisations LIMIT 1');
  if (!org) ({ rows: [org] } = await pool.query("INSERT INTO organisations (name) VALUES ('Demo practice') RETURNING id"));
  const { rows: [user] } = await pool.query(
    `INSERT INTO users (email, name, password_hash, role, organisation_id, is_active, profile_completed)
     VALUES ($1,$2,$3,'owner',$4,TRUE,TRUE) RETURNING id`, [OWNER.email, OWNER.name, await bcrypt.hash(OWNER.password, 10), org.id]);
  for (const [type, name, email] of PAYERS) {
    await pool.query('INSERT INTO billing_payers (organisation_id, payer_type, name, name_key, email) VALUES ($1,$2,$3,$4,$5)',
      [org.id, type, name, name.toLowerCase(), email]);
  }
  for (const [client, name, company, email] of WAITLIST) {
    await pool.query(
      `INSERT INTO waitlist_entries (organisation_id, contact_name, area, date_added, referrer_name, referrer_company, referrer_email)
       VALUES ($1,$2,'Broome','2026-11-02',$3,$4,$5)`, [org.id, client, name, company, email]);
  }
  await addContacts(org.id, user.id);
  console.log(`Seeded ${dbName}. Sign in as ${OWNER.email}.`);
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => pool.end());
