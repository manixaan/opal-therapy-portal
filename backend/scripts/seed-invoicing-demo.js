#!/usr/bin/env node
'use strict';

/**
 * INVOICING DEMO — three busy weeks of a practice's calendar, for trying the
 * invoicing screens by hand (owner, 4 Dec 2026).
 *
 * Runs ONLY against a local database whose name ends in "_demo" (the
 * `opal-demo-5032` server in .claude/launch.json: Outlook / Splose / Xero
 * writes off and Splose not connected), so nothing here can reach a real
 * calendar or a real client. Fictional practice, people and addresses.
 *
 *   createdb therapy_scheduler_demo
 *   DB_NAME=therapy_scheduler_demo npm run migrate
 *   DB_NAME=therapy_scheduler_demo node scripts/seed-invoicing-demo.js
 *
 * Sign in at http://localhost:5032 with either demo account below
 * (test-only credentials for this demo database).
 *
 * What it makes: the two weeks before this one and this week so far, Mon–Fri,
 * for Ann (owner, practitioner) and Ben (therapist) — sessions at clients'
 * homes and a school, Early Intervention children, telehealth, an MDT meeting,
 * case noting after visits (timed), case management for several clients, FCA
 * and progress reports, lunch, supervision, PD, a charged cancellation, a
 * rural day — plus deliberate mistakes so Needs attention has something to
 * show: a client with no payer, one with no NDIS number, a session with no
 * location, one with no client, an untimed case-noting block, a timer left
 * running, a report not billed, a session with no case noting, a booked
 * travel block not billed, a day mixing metro and rural clients, an Outlook
 * block awaiting review. Drive times between every address are stored, so no
 * Google lookups are needed. Ends with an invoicing run, so the drafts exist.
 */

const DEMO_ACCOUNTS = {
  owner: { email: 'ann.demo@opal-demo.test', name: 'Ann Demo', password: 'OpalDemo-2026!' },
  therapist: { email: 'ben.demo@opal-demo.test', name: 'Ben Demo', password: 'OpalDemo-2026!' },
};

const dbName = process.env.DB_NAME || '';
if (!/_demo$/.test(dbName)) { console.error('Refusing: DB_NAME must end in "_demo" (got "' + dbName + '").'); process.exit(1); }
const host = process.env.DB_HOST || 'localhost';
if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) { console.error('Refusing: demo data is for a local database only.'); process.exit(1); }

const bcrypt = require('bcryptjs');
const { pool } = require('../database');
const DR = require('../billing/day-route');
const RF = require('../billing/route-facts');
const Settings = require('../billing/billing-settings');
const Gen = require('../billing/invoice-generation');

// ── People and places (fictional) ──────────────────────────────────────────
const P = {
  annBase: { addr: '15 Kings Park Rd, West Perth WA 6005', lat: -31.955, lng: 115.840 },
  benBase: { addr: '22 Albany Hwy, Victoria Park WA 6100', lat: -31.976, lng: 115.898 },
  hospital: { addr: "Perth Children's Hospital, 15 Hospital Ave, Nedlands WA 6009", lat: -31.968, lng: 115.815 },
  school: { addr: 'Bayswater Primary School, 2 Murray St, Bayswater WA 6053', lat: -31.921, lng: 115.917 },
};
const PM = {
  partners: { name: 'Plan Partners', email: 'invoices@planpartners.example.test' },
  myplan: { name: 'My Plan Manager', email: 'accounts@myplanmanager.example.test' },
  ndsp: { name: 'NDSP', email: 'invoices@ndsp.example.test' },
};
// id, name, address, lat, lng, zone, ndis, payer, EI child?
const C = {
  c1: { name: 'Olivia Brennan', addr: '14 Drake St, Bayswater WA 6053', lat: -31.918, lng: 115.913, zone: 1, ndis: '430111201', payer: PM.partners, ei: true },
  c2: { name: 'Liam Nguyen', addr: '8 Walter Rd W, Morley WA 6062', lat: -31.888, lng: 115.903, zone: 1, ndis: '430111202', payer: PM.myplan, ei: true },
  c3: { name: 'Grace Thompson', addr: '41 Rokeby Rd, Subiaco WA 6008', lat: -31.946, lng: 115.826, zone: 1, ndis: '430111203', payer: PM.ndsp },
  c4: { name: 'Ethan Walker', addr: '77 South Tce, Fremantle WA 6160', lat: -32.058, lng: 115.751, zone: 1, ndis: '430111204', payer: PM.partners },
  c5: { name: 'Mia Robinson', addr: '3 Lakeside Dr, Joondalup WA 6027', lat: -31.745, lng: 115.767, zone: 1, ndis: '430111205', selfManaged: true },
  c6: { name: 'Jack Patel', addr: '19 Great Eastern Hwy, Midland WA 6056', lat: -31.889, lng: 116.010, zone: 1, ndis: null, payer: PM.ndsp },          // mistake: no NDIS number
  c7: { name: 'Chloe Martin', addr: '60 Read St, Rockingham WA 6168', lat: -32.280, lng: 115.735, zone: 1, ndis: '430111207', payer: null },         // mistake: no payer
  c8: { name: 'Noah Kelly', addr: '112 Fitzgerald St, Northam WA 6401', lat: -31.651, lng: 116.667, zone: 4, ndis: '430111208', payer: PM.myplan }, // rural (MMM4)
  c9: { name: 'Zara Hughes', addr: '5 Victoria St, Bunbury WA 6230', lat: -33.327, lng: 115.641, zone: 2, ndis: '430111209', payer: PM.ndsp },        // telehealth
  c10: { name: 'Harper Lee', addr: '27 Ranford Rd, Canning Vale WA 6155', lat: -32.070, lng: 115.920, zone: 1, ndis: '430111210', payer: PM.partners, ei: true },
  c11: { name: 'Oscar Reid', addr: '9 Haynes St, Kalamunda WA 6076', lat: -31.974, lng: 116.058, zone: 1, ndis: '430111211', payer: PM.myplan },
  c12: { name: 'Isla Ward', addr: '50 Riseley St, Applecross WA 6153', lat: -32.020, lng: 115.840, zone: 1, ndis: '430111212', payer: PM.ndsp },
};

// ── Dates (Perth) ───────────────────────────────────────────────────────────
const DAY = 86400000;
function perthYmd(d) { return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10); }
const todayYmd = perthYmd(new Date());
const dow = new Date(todayYmd + 'T00:00:00Z').getUTCDay();
const thisMon = new Date(Date.parse(todayYmd + 'T00:00:00Z') - ((dow + 6) % 7) * DAY).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const utc = (ymd, hm) => new Date(`${ymd}T${hm}:00+08:00`).toISOString();
const plusMin = (iso, m) => new Date(Date.parse(iso) + m * 60000).toISOString();
const days = [];
for (let w = -2; w <= 0; w++) for (let d = 0; d < 5; d++) days.push({ ymd: addDays(thisMon, w * 7 + d), week: w + 2, wd: d });
const isPast = (ymd, hm, mins) => Date.parse(plusMin(utc(ymd, hm), mins)) <= Date.now();

// ── Drive times between every pair of places (no Google lookups) ──────────
function km(a, b) {
  const R = 6371, t = x => x * Math.PI / 180;
  const dLat = t(b.lat - a.lat), dLng = t(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * 1.3;   // roads are not straight
}
function driveMinutes(a, b) { const k = km(a, b); return Math.max(5, Math.round(k * (k > 60 ? 0.85 : 1.45) + 4)); }

async function main() {
  const { rows: [exists] } = await pool.query(`SELECT id FROM organisations WHERE name = 'Opal Demo Practice'`);
  if (exists) { console.error('Already seeded. Recreate the database for a fresh demo: dropdb therapy_scheduler_demo && createdb therapy_scheduler_demo && npm run migrate'); process.exit(1); }

  const { rows: [org] } = await pool.query(`INSERT INTO organisations (name) VALUES ('Opal Demo Practice') RETURNING id`);
  const users = {};
  for (const [role, a] of Object.entries(DEMO_ACCOUNTS)) {
    const { rows: [u] } = await pool.query(
      `INSERT INTO users (email, name, role, password_hash, account_status, email_verified, is_active, organisation_id)
       VALUES ($1,$2,$3,$4,'active',TRUE,TRUE,$5) RETURNING id`, [a.email, a.name, role, await bcrypt.hash(a.password, 10), org.id]);
    // Straight into the app: the first-login profile wizard is already done.
    await pool.query(`UPDATE users SET profile_completed = TRUE, profile_completed_at = NOW(), onboarding_step = 'complete' WHERE id = $1`, [u.id]);
    users[role] = u.id;
    await pool.query(`INSERT INTO therapist_profiles (organisation_id, user_id, display_name, role_title) VALUES ($1,$2,$3,'Occupational Therapist')`, [org.id, u.id, a.name]);
    // Where each works from: home base every weekday of the three weeks.
    const base = role === 'owner' ? P.annBase : P.benBase;
    const schedule = {};
    for (const d of days) { const wk = DR.weekKeyForDate(d.ymd); (schedule[wk] = schedule[wk] || {})[DR.dayKeyForDate(d.ymd)] = 'home-1'; }
    await pool.query(`UPDATE users SET default_work_location = $2, work_location_schedule = $3 WHERE id = $1`,
      [u.id, JSON.stringify({ homes: [{ id: 'home-1', label: 'Home', kind: 'local', addr: base.addr }] }), JSON.stringify(schedule)]);
  }
  const ann = users.owner, ben = users.therapist;

  // Billing: ABN, automatic drafts on, no Splose (it is not connected here).
  await Settings.ensureSettings(pool, org.id);
  await pool.query(`UPDATE billing_settings SET abn = '49 699 791 958', auto_drafts_enabled = TRUE, splose_invoice_check = FALSE WHERE organisation_id = $1`, [org.id]);

  // Clients' billing profiles (three with a deliberate gap). Early intervention is
  // decided by age (owner, 7 Dec 2026): the EI children are six, everyone else an
  // adult, and Oscar Reid (c11) has no date of birth — his invoice is held for it.
  const sixYearsAgo = `${new Date().getFullYear() - 6}-03-15`;
  for (const [id, c] of Object.entries(C)) {
    const dob = id === 'c11' ? null : (c.ei ? sixYearsAgo : '1985-07-20');
    await pool.query(
      `INSERT INTO billing_profiles (organisation_id, client_id, participant_name, ndis_number, management_type, payer_type, payer_name, payer_email,
          service_address, mmm_manual_override, mmm_override_reason, payment_terms_days, date_of_birth, date_of_birth_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Demo data',7,$11::date,CASE WHEN $11::date IS NULL THEN NULL ELSE 'OWNER' END)`,
      [org.id, id, c.name, c.ndis, c.selfManaged ? 'SELF_MANAGED' : 'PLAN_MANAGED', c.selfManaged ? 'PARTICIPANT' : (c.payer ? 'PLAN_MANAGER' : null),
        c.selfManaged ? c.name : (c.payer ? c.payer.name : null), c.selfManaged ? 'mia.robinson@example.test' : (c.payer ? c.payer.email : null), c.addr, c.zone, dob]);
  }

  // Drive times between every pair of places.
  const places = [P.annBase, P.benBase, P.hospital, P.school, ...Object.values(C)];
  for (const a of places) for (const b of places) {
    if (a === b) continue;
    const mins = driveMinutes(a, b), dist = Math.round(km(a, b) * 10) / 10;
    await pool.query(
      `INSERT INTO travel_route_facts (organisation_id, route_key, origin, destination, minutes, km, provider, status, attempts, fetched_at)
       VALUES ($1,$2,$3,$4,$5,$6,'manual','ok',1,NOW()) ON CONFLICT (organisation_id, route_key) DO NOTHING`,
      [org.id, RF.routeKey(a.addr, b.addr), a.addr, b.addr, mins, dist]);
  }

  // ── Events ────────────────────────────────────────────────────────────
  let made = 0;
  const ev = async (user, ymd, hm, mins, o) => {
    const start = utc(ymd, hm), end = plusMin(start, mins);
    const meta = { ...(o.meta || {}) };
    if (o.booking) meta.booking = o.booking;
    const { rows: [r] } = await pool.query(
      `INSERT INTO events (user_id, title, start_time, end_time, location, event_type, status, client_id, client_name, organisation_id, custom_metadata, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'app') RETURNING id`,
      [user, o.title, start, end, o.location ?? null, o.type, o.status || 'confirmed', o.clientId || null, o.clientName || null, org.id, JSON.stringify(meta)]);
    made++;
    return r.id;
  };
  const session = (user, ymd, hm, mins, id, { kind, location, title } = {}) => {
    const c = C[id];
    const k = kind || (c.ei ? 'therapy-ei' : 'therapy');
    const tele = k === 'telehealth';
    return ev(user, ymd, hm, mins, { type: 'therapy', clientId: id, clientName: c.name,
      title: title || `${tele ? 'Telehealth' : 'Client Appointment'} — ${c.name}`,
      location: location !== undefined ? location : (tele ? null : c.addr),
      booking: { kind: k, group: 'direct', clientId: id, clientName: c.name, ...(c.ei && k !== 'mdt' ? { earlyIntervention: true } : {}) } });
  };
  // Case noting after a visit — timed (the timer stopped at the block's length), unless told otherwise.
  const caseNoting = async (user, ymd, hm, mins, ids, { timer = 'stopped', kind = 'case-noting' } = {}) => {
    const clients = ids.map(id => ({ clientId: id, clientName: C[id].name }));
    const label = kind === 'case-management' ? 'Case Management' : 'Case Noting';
    const id = await ev(user, ymd, hm, mins, { type: kind === 'case-management' ? 'report' : 'admin',
      title: `${label} — ${ids.length > 1 ? ids.length + ' clients' : C[ids[0]].name}`, location: null,
      booking: { kind, group: 'nf2f', clientId: ids[0], clientName: C[ids[0]].name, clients } });
    if (timer && isPast(ymd, hm, timer === 'running' ? 0 : mins)) {
      const share = Math.floor(100 / ids.length);
      await pool.query(
        `INSERT INTO event_billing_timers (event_id, organisation_id, user_id, status, accumulated_seconds, limit_seconds, run_started_at, stopped_at, allocation, non_billable_percent)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0)`,
        [id, org.id, user, timer === 'running' ? 'RUNNING' : 'STOPPED', timer === 'running' ? 300 : mins * 60, mins * 60,
          timer === 'running' ? new Date() : null, timer === 'running' ? null : plusMin(utc(ymd, hm), mins),
          JSON.stringify(clients.map((c, i) => ({ ...c, percent: i === 0 ? 100 - share * (ids.length - 1) : share })))]);
    }
    return id;
  };
  const report = async (user, ymd, hm, mins, id, kind, { bill = true } = {}) => {
    const label = { fca: 'FCA Report', 'progress-report': 'Progress Report', 'support-letter': 'Support Letter', 'at-report': 'AT Report' }[kind];
    const e = await ev(user, ymd, hm, mins, { type: 'report', title: `${label} — ${C[id].name}`, location: null, clientId: id, clientName: C[id].name,
      booking: { kind, group: 'report', clientId: id, clientName: C[id].name } });
    if (bill) await pool.query(`INSERT INTO billing_event_decisions (event_id, organisation_id, decision, set_by_user_id) VALUES ($1,$2,'BILL',$3)`, [e, org.id, ann]);
    return e;
  };
  const other = (user, ymd, hm, mins, title, kind, type) => ev(user, ymd, hm, mins, { type, title, location: null, booking: { kind, group: 'other', clientId: null, clientName: null } });
  const lunch = (user, ymd, hm) => other(user, ymd, hm, 30, 'Lunch', 'lunch', 'lunch');

  for (const d of days) {
    const { ymd, week, wd } = d;
    // ── Ann ──
    if (wd === 0) {             // Monday
      await session(ann, ymd, '08:30', 60, 'c3');
      await caseNoting(ann, ymd, '09:40', 15, ['c3']);
      await session(ann, ymd, '10:30', 60, 'c3', { kind: 'mdt', location: P.hospital.addr, title: 'MDT Meeting — Grace Thompson' });
      await lunch(ann, ymd, '12:00');
      await session(ann, ymd, '13:00', 45, 'c1', { location: P.school.addr, title: 'School visit — Olivia Brennan' });
      // Mistake (week 2): the case noting was booked but no time was ever entered.
      await caseNoting(ann, ymd, '14:00', 15, ['c1'], { timer: week === 1 ? null : 'stopped' });
      await ev(ann, ymd, '14:30', 30, { type: 'report', title: 'Emails and admin', location: null, booking: { kind: 'emails', group: 'nf2f', clientId: null, clientName: null } });
      await other(ann, ymd, '15:30', 60, 'Supervision — Ben', 'supervision', 'meeting');
      if (week === 2) {          // Mistake: an Outlook block the calendar's block review has only guessed at.
        const o = await ev(ann, ymd, '16:45', 30, { type: 'outlook', title: 'Catch up re Grace', location: null });
        await pool.query(`INSERT INTO event_block_reviews (event_id, user_id, status, guess) VALUES ($1,$2,'guessed',$3)`,
          [o, ann, JSON.stringify({ kind: 'case-management', clientId: 'c3', clientName: C.c3.name, confidence: 0.55 })]);
      }
    } else if (wd === 1) {      // Tuesday
      await session(ann, ymd, '09:00', 60, 'c4');
      await caseNoting(ann, ymd, '10:10', 15, ['c4']);
      await session(ann, ymd, '11:00', 60, 'c10');
      await lunch(ann, ymd, '12:15');
      if (week === 0) await report(ann, ymd, '13:00', 120, 'c4', 'fca');
      else if (week === 1) await ev(ann, ymd, '13:00', 90, { type: 'report', title: 'Resource Preparation', location: null, booking: { kind: 'resource-prep', group: 'nf2f', clientId: null, clientName: null } });
      else await report(ann, ymd, '13:00', 90, 'c2', 'progress-report', { bill: false });   // mistake: not billed anywhere yet
      await caseNoting(ann, ymd, '15:15', 20, ['c10']);
    } else if (wd === 2) {      // Wednesday
      if (week === 0) {         // Rural day (Northam) with a metro visit after: mixes MMM zones.
        await session(ann, ymd, '08:00', 90, 'c8');
        await caseNoting(ann, ymd, '09:40', 20, ['c8']);
        await lunch(ann, ymd, '11:45');
        await session(ann, ymd, '13:30', 45, 'c2');
        await caseNoting(ann, ymd, '14:25', 15, ['c2']);
      } else {
        await session(ann, ymd, '09:00', 45, 'c2');
        // Mistake (week 2): Jack's visit has no location.
        await session(ann, ymd, '10:15', 60, 'c6', week === 1 ? { location: null } : {});
        await caseNoting(ann, ymd, '11:25', 30, ['c2', 'c6']);
        await lunch(ann, ymd, '12:15');
        await session(ann, ymd, '13:30', 45, 'c9', { kind: 'telehealth' });
        // Mistake (this week): the case-noting timer was left running.
        await caseNoting(ann, ymd, '14:20', 15, ['c9'], { timer: week === 2 ? 'running' : 'stopped' });
      }
    } else if (wd === 3) {      // Thursday
      await session(ann, ymd, '09:00', 60, 'c5');
      await caseNoting(ann, ymd, '10:10', 15, ['c5']);
      await session(ann, ymd, '11:30', 60, 'c7');
      if (week !== 2) await caseNoting(ann, ymd, '12:40', 15, ['c7']);   // mistake (this week): no case noting for Chloe
      await lunch(ann, ymd, '13:15');
      await caseNoting(ann, ymd, '14:00', 45, ['c1', 'c2', 'c10'], { kind: 'case-management' });
      if (week === 0) {         // Mistake: a session booked with no client.
        await ev(ann, ymd, '15:00', 45, { type: 'therapy', title: 'Client Appointment', location: '5 Oxford St, Leederville WA 6007', booking: { kind: 'therapy', group: 'direct', clientId: null, clientName: null } });
      } else await other(ann, ymd, '15:15', 60, 'Professional development', 'pd', 'cpd');
    } else {                    // Friday
      await session(ann, ymd, '09:00', 45, 'c1');
      await session(ann, ymd, '10:15', 60, 'c3');
      await caseNoting(ann, ymd, '11:25', 30, ['c1', 'c3']);
      await lunch(ann, ymd, '12:00');
      if (week === 1) {         // Mistake: a travel block booked for Ethan, not billed yet.
        await ev(ann, ymd, '13:00', 50, { type: 'travel', title: `Travel · 50 min · West Perth → Fremantle (Ethan Walker)`, location: C.c4.addr,
          booking: { kind: 'travel-block', group: 'travel', clientId: 'c4', clientName: C.c4.name, route: { from: { address: P.annBase.addr }, to: { address: C.c4.addr }, minutes: 50 } } });
      }
      if (week === 1) {         // …and the visit to Ethan the block drove to.
        await session(ann, ymd, '14:00', 60, 'c4');
        await caseNoting(ann, ymd, '15:10', 15, ['c4']);
      } else if (week === 0) {  // Charged short-notice cancellation.
        await ev(ann, ymd, '14:00', 60, { type: 'therapy', status: 'cancelled', clientId: 'c10', clientName: C.c10.name, title: `Client Appointment — ${C.c10.name}`, location: C.c10.addr,
          booking: { kind: 'therapy-ei', group: 'direct', clientId: 'c10', clientName: C.c10.name, earlyIntervention: true },
          meta: { cancellation: { charge: true, reason: 'Cancelled with under 48 hours notice', at: utc(ymd, '08:10') } } });
      } else {
        await session(ann, ymd, '14:00', 60, 'c10');
        await caseNoting(ann, ymd, '15:10', 15, ['c10']);
      }
    }
    // ── Ben (Mon, Wed, Fri) ──
    if (wd === 0 || wd === 2 || wd === 4) {
      await session(ben, ymd, '09:30', 60, 'c11');
      await caseNoting(ben, ymd, '10:40', 15, ['c11']);
      await session(ben, ymd, '11:30', 60, 'c12');
      await caseNoting(ben, ymd, '12:40', 15, ['c12']);
      await lunch(ben, ymd, '13:00');
      if (wd === 0) await other(ben, ymd, '15:30', 60, 'Supervision — Ann', 'supervision', 'meeting');
    }
  }

  // Draft every invoice now, as the automatic drafts would.
  const out = await Gen.runInvoicing({ pool, orgId: org.id, userId: ann, from: days[0].ymd, to: todayYmd, kind: 'NORMAL' });
  const { rows: issues } = await pool.query(
    `SELECT issue_type, COUNT(*)::int AS n FROM billing_issues WHERE organisation_id = $1 AND status = 'OPEN' GROUP BY 1 ORDER BY 1`, [org.id]);
  console.log(`Demo practice seeded: ${made} events (${days[0].ymd} – ${days[days.length - 1].ymd}), ${Object.keys(C).length} clients.`);
  console.log(`Invoicing run: ${out.summary.invoicesCreated} drafts, ${out.summary.linesAdded} lines, $${(out.summary.totalCents / 100).toFixed(2)}.`);
  console.log('Needs attention:', issues.map(i => `${i.issue_type} ×${i.n}`).join(', ') || 'none');
  console.log('Sign in at http://localhost:5032 — the demo accounts are listed at the top of scripts/seed-invoicing-demo.js.');
  await pool.end();
}

main().catch(async (e) => { console.error('Seed failed:', e.message); try { await pool.end(); } catch (_) { /* closing */ } process.exit(1); });
