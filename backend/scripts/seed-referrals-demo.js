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
 * The list starts empty on purpose: press "Find contacts" to fill it.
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

(async () => {
  if ((await pool.query('SELECT 1 FROM users WHERE email = $1', [OWNER.email])).rows[0]) { console.log('Already seeded. Nothing was changed.'); return; }
  let { rows: [org] } = await pool.query('SELECT id FROM organisations LIMIT 1');
  if (!org) ({ rows: [org] } = await pool.query("INSERT INTO organisations (name) VALUES ('Demo practice') RETURNING id"));
  await pool.query(
    `INSERT INTO users (email, name, password_hash, role, organisation_id, is_active, profile_completed)
     VALUES ($1,$2,$3,'owner',$4,TRUE,TRUE)`, [OWNER.email, OWNER.name, await bcrypt.hash(OWNER.password, 10), org.id]);
  for (const [type, name, email] of PAYERS) {
    await pool.query('INSERT INTO billing_payers (organisation_id, payer_type, name, name_key, email) VALUES ($1,$2,$3,$4,$5)',
      [org.id, type, name, name.toLowerCase(), email]);
  }
  for (const [client, name, company, email] of WAITLIST) {
    await pool.query(
      `INSERT INTO waitlist_entries (organisation_id, contact_name, area, date_added, referrer_name, referrer_company, referrer_email)
       VALUES ($1,$2,'Broome','2026-11-02',$3,$4,$5)`, [org.id, client, name, company, email]);
  }
  console.log(`Seeded ${dbName}. Sign in as ${OWNER.email}.`);
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => pool.end());
