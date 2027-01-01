'use strict';

/**
 * SNAPSHOT HOURS (rebuilt 1 Dec 2026) — the Weekly Snapshot's billable hours
 * ARE the invoice's quantities. There is no second rule set here: the week is
 * planned by invoicing's own prepare() (invoice-generation.previewPlan — a
 * dry run, no Splose, no maps calls, inside a rolled-back transaction) and the
 * lines are built by the same functions runInvoicing uses
 * (sessionPlannedLines / nf2fPlannedLine). This file only sums and labels.
 *
 *   Billable     the planned lines' quantities by component, 4 dp hours:
 *                sessions (incl. telehealth, charged cancellations), case
 *                noting / NF2F, reports (claim NDIA_REPORT), travel labour
 *                (+ km on TRAVEL_KM lines).
 *   Booked       client sessions / blocks in the week that are not over yet.
 *   Not counted  held for block review, reports awaiting a Bill decision, NF2F
 *                timers running / unresolved, travel not computable, sessions
 *                blocked by a billing data issue, cancelled / DNA / not billable.
 *   Travel       what the calendar shows vs what is billed, and why they differ.
 *
 * Week: Monday–Sunday in Australia/Perth (UTC+8, no daylight saving).
 */

const M = require('./money');
const IG = require('./invoice-generation');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERTH_OFFSET_MS = 8 * 3600000;
const DAY_MS = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);

/** PURE — the Perth Monday–Sunday week holding `date` (YYYY-MM-DD), or today in Perth. null if invalid. */
function perthWeek(date, now = new Date()) {
  let d = date;
  if (d == null || d === '') d = iso(now.getTime() + PERTH_OFFSET_MS);
  if (!DATE_RE.test(String(d))) return null;
  const t = Date.parse(d + 'T00:00:00Z');
  if (!Number.isFinite(t) || iso(t) !== d) return null;
  const dow = new Date(t).getUTCDay();
  const mon = t - ((dow + 6) % 7) * DAY_MS;
  return { from: iso(mon), to: iso(mon + 6 * DAY_MS) };
}

const mins = e4 => Math.round(e4 * 60 / 100) / 100;      // qty (4 dp hours) → minutes, 2 dp
const hours = e4 => M.qtyDisplay(e4);
const blockMinutes = b => Math.max(0, Math.round((new Date(b.end_time) - new Date(b.start_time)) / 60000)) || 0;
const r2 = n => Math.round(n * 100) / 100;

// absentMin: the part of cancelledMin the calendar still shows as booked (did not attend,
// or marked cancelled on the billing row only); marks names those sessions, event id →
// reason. chargedCancelledMin: the part of work / held that is a session cancelled on the
// calendar, so not in its booked time; bookedMin leaves such a session out.
// All display only: nothing billed reads them.
const offCalendar = ev => String(ev.status || '').toLowerCase() === 'cancelled';
function emptyDay() {
  return { workMin: 0, travelMin: 0, cancelledMin: 0, absentMin: 0, chargedCancelledMin: 0, cancelledCount: 0, dnaCount: 0, issueCount: 0, heldShares: 0, heldMin: 0, bookedMin: 0, untimedBlocks: 0, unpricedLegs: 0, marks: {} };
}
function bucket() { return { count: 0, minutes: 0, items: [] }; }
function add(b, minutes, item) { b.count++; b.minutes = r2(b.minutes + (minutes || 0)); if (item && b.items.length < 50) b.items.push(item); }

/**
 * PURE — sum a prepared plan into the snapshot for one practitioner.
 * `eventMinutes` maps event id → booked minutes (for held / unresolved items).
 */
function summarisePlan(plan, { userId, from, to, eventMinutes = new Map() }) {
  const mine = id => String(id) === String(userId);
  const days = {};
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += DAY_MS) days[iso(t)] = emptyDay();
  const dayOf = date => days[date] || (days[date] = emptyDay());

  const e4 = { sessions: 0, nf2f: 0, reports: 0, travel: 0 };
  const counts = { sessions: 0, telehealth: 0, chargedCancellations: 0, nf2fShares: 0, reports: 0, travelLines: 0, kmLines: 0 };
  let travelLineMinutes = 0, km = 0;

  // 1. Billable — exactly the lines a run would plan.
  for (const s of plan.sessions) {
    if (!mine(s.ev.user_id)) continue;
    // A billed no-show is worked time, still named as one (owner, 31 Dec 2026).
    if (s.res.noShow) { const d = dayOf(s.ev.local_date); d.dnaCount++; d.marks[s.ev.id] = 'no_show_charged'; }
    if (s.blocked) continue;
    for (const line of IG.sessionPlannedLines(s, plan.settings)) {
      const d = dayOf(line.serviceDate);
      if (line.component === 'SESSION') {
        e4.sessions += line.quantityE4; counts.sessions++;
        if (s.res.telehealth) counts.telehealth++;
        if (s.res.cancellation) counts.chargedCancellations++;
        d.workMin = r2(d.workMin + mins(line.quantityE4));
        if (offCalendar(s.ev)) d.chargedCancelledMin = r2(d.chargedCancelledMin + mins(line.quantityE4));
      } else if (line.component === 'TRAVEL_LABOUR') {
        e4.travel += line.quantityE4; counts.travelLines++;
        travelLineMinutes += Number(line.durationMinutes) || 0;
        d.travelMin = r2(d.travelMin + mins(line.quantityE4));
      } else if (line.component === 'TRAVEL_KM') {
        counts.kmLines++;
        km += Number(s.travel.allocation.allocatedKm) || 0;
      }
    }
  }
  for (const n of plan.nf2f) {
    if (!mine(n.block.user_id) || n.blocked) continue;
    const line = IG.nf2fPlannedLine(n);
    if (n.claimType === 'NDIA_REPORT') { e4.reports += line.quantityE4; counts.reports++; }
    else { e4.nf2f += line.quantityE4; counts.nf2fShares++; }
    const d = dayOf(line.serviceDate);
    d.workMin = r2(d.workMin + mins(line.quantityE4));
  }
  const totalE4 = e4.sessions + e4.nf2f + e4.reports + e4.travel;
  const billable = {
    sessions: { hours: hours(e4.sessions), minutes: mins(e4.sessions), count: counts.sessions, telehealth: counts.telehealth, chargedCancellations: counts.chargedCancellations },
    nf2f: { hours: hours(e4.nf2f), minutes: mins(e4.nf2f), count: counts.nf2fShares },
    reports: { hours: hours(e4.reports), minutes: mins(e4.reports), count: counts.reports },
    travel: { hours: hours(e4.travel), minutes: mins(e4.travel), lines: counts.travelLines, km: Math.round(km * 100) / 100, kmLines: counts.kmLines },
    total: { hours: hours(totalE4), minutes: mins(totalE4) },
    quantityE4: { ...e4, total: totalE4 },
  };

  // 2. Booked — not over yet.
  const booked = { sessions: bucket(), blocks: bucket() };
  // 3. Not counted yet.
  const notCounted = {
    heldForReview: bucket(), reportsAwaitingDecision: bucket(), nf2fUnresolved: bucket(), nf2fTimerRunning: bucket(),
    travelNotComputable: { days: 0, legs: 0, notLookedUpLegs: 0, deferredDays: 0 },
    billingIssue: bucket(), awaitingCompletion: bucket(), cancelled: bucket(), didNotAttend: bucket(), notBillable: bucket(),
  };
  for (const { ev, reason } of plan.skippedEvents || []) {
    if (!mine(ev.user_id)) continue;
    const m = blockMinutes(ev);
    const item = { eventId: ev.id, date: ev.local_date, title: ev.title || null, clientName: ev.client_name || null, minutes: m };
    if (reason === 'not_yet_delivered') { add(booked.sessions, m, item); const d = dayOf(ev.local_date); if (!offCalendar(ev)) d.bookedMin = r2(d.bookedMin + m); }
    else if (reason === 'awaiting_completion') add(notCounted.awaitingCompletion, m, item);
    else if (reason === 'did_not_attend') { add(notCounted.didNotAttend, m, item); const d = dayOf(ev.local_date); d.cancelledMin += m; d.cancelledCount++; d.dnaCount++; if (!offCalendar(ev)) { d.absentMin += m; d.marks[ev.id] = reason; } }
    else if (reason === 'cancelled') { add(notCounted.cancelled, m, item); const d = dayOf(ev.local_date); d.cancelledMin += m; d.cancelledCount++; if (!offCalendar(ev)) { d.absentMin += m; d.marks[ev.id] = reason; } }
    // Held for the review: counted once, from its own item below.
    else if (reason !== 'deleted' && reason !== 'awaiting_block_review') add(notCounted.notBillable, m, { ...item, reason });
  }
  for (const { block, group } of plan.notYet || []) {
    if (!mine(block.user_id)) continue;
    add(booked.blocks, blockMinutes(block), { eventId: block.id, date: block.local_date, title: block.title || null, group, minutes: blockMinutes(block) });
    const bd = dayOf(block.local_date); bd.bookedMin = r2(bd.bookedMin + blockMinutes(block));
  }
  for (const { block, group, reason } of plan.skippedBlocks || []) {
    if (!mine(block.user_id)) continue;
    add(notCounted.notBillable, blockMinutes(block), { eventId: block.id, date: block.local_date, title: block.title || null, group, reason, minutes: blockMinutes(block) });
  }
  const seen = new Set();
  const issueTypesByEvent = new Map();
  for (const it of plan.issues.list()) {
    if (it.practitionerId && !mine(it.practitionerId)) continue;
    if (it.eventId) { if (!issueTypesByEvent.has(it.eventId)) issueTypesByEvent.set(it.eventId, new Set()); issueTypesByEvent.get(it.eventId).add(it.type); }
    if (!it.practitionerId) continue;
    const once = k => { if (seen.has(k)) return false; seen.add(k); return true; };
    const item = { eventId: it.eventId || null, date: it.serviceDate || null, minutes: eventMinutes.get(it.eventId) || 0 };
    if (['BLOCK_AWAITING_REVIEW', 'LIKELY_DUPLICATE'].includes(it.type) && once('h' + it.eventId)) add(notCounted.heldForReview, item.minutes, item);
    else if (it.type === 'REPORT_NOT_BILLED' && once('r' + it.eventId)) add(notCounted.reportsAwaitingDecision, (it.fixTarget && it.fixTarget.minutes) || item.minutes, { ...item, minutes: (it.fixTarget && it.fixTarget.minutes) || item.minutes, label: it.fixTarget && it.fixTarget.label });
    else if (it.type === 'NF2F_UNTIMED' && once('u' + it.eventId)) { add(notCounted.nf2fUnresolved, item.minutes, item); if (it.serviceDate) dayOf(it.serviceDate).untimedBlocks++; }
    else if (it.type === 'NF2F_TIMER_RUNNING' && once('t' + it.eventId)) add(notCounted.nf2fTimerRunning, item.minutes, item);
  }
  // Sessions / shares a billing data issue holds (zone, rate, location…): planned, but no line yet.
  for (const s of plan.sessions) {
    if (!mine(s.ev.user_id) || !s.blocked) continue;
    add(notCounted.billingIssue, s.res.minutes || blockMinutes(s.ev), { eventId: s.ev.id, date: s.ev.local_date, clientName: s.ev.client_name || null,
      minutes: s.res.minutes || blockMinutes(s.ev), reasons: [...(issueTypesByEvent.get(s.ev.id) || [])] });
    const d = dayOf(s.ev.local_date); d.issueCount++; d.heldMin = r2(d.heldMin + (s.res.minutes || blockMinutes(s.ev)));
    if (offCalendar(s.ev)) d.chargedCancelledMin = r2(d.chargedCancelledMin + (s.res.minutes || blockMinutes(s.ev)));
  }
  for (const n of plan.nf2f) {
    if (!mine(n.block.user_id) || !n.blocked) continue;
    add(notCounted.billingIssue, r2(n.part.seconds / 60), { eventId: n.block.id, date: n.block.local_date, clientName: n.part.clientName || null, minutes: r2(n.part.seconds / 60), reasons: ['RATE_UNAVAILABLE'] });
    const d = dayOf(n.block.local_date); d.heldShares++; d.heldMin = r2(d.heldMin + n.part.seconds / 60);
  }

  // 4. Travel: the calendar's legs vs the billed lines.
  let calendarMinutes = 0, consideredMinutes = 0, legsNotOnCalendar = 0;
  for (const d of plan.dayPlans || []) {
    if (!mine(d.userId)) continue;
    if (d.failed) {
      notCounted.travelNotComputable.days++;
      notCounted.travelNotComputable.legs += d.failedLegs || 0;
      notCounted.travelNotComputable.notLookedUpLegs += d.notLookedUpLegs || 0;
      dayOf(d.date).unpricedLegs += (d.failedLegs || 0) + (d.notLookedUpLegs || 0);
      continue;
    }
    calendarMinutes += d.calendarMinutes || 0;
    legsNotOnCalendar += d.legsNotOnCalendar || 0;
    consideredMinutes += d.allocation ? Number(d.allocation.report.totalMinutes) || 0 : 0;
  }
  for (const k of plan.deferredDays || []) if (mine(k.split('|')[0])) notCounted.travelNotComputable.deferredDays++;
  const billedTravel = r2(travelLineMinutes);
  const travel = {
    calendarMinutes: r2(calendarMinutes),          // leg minutes the calendar shows (days whose travel was worked out)
    consideredMinutes: r2(consideredMinutes),      // the rule book's day total T (via home billed as the lesser drive, legs not client travel left out)
    billedMinutes: billedTravel,                   // the TRAVEL_LABOUR lines
    legsNotOnCalendar,                             // priced from the route lookup (the calendar had not recorded them)
    difference: r2(calendarMinutes - billedTravel),
    explained: {
      routeRules: r2(calendarMinutes - consideredMinutes),   // via-home lesser drive, not-driving / non-client legs, lookup-priced legs
      capsAndShares: r2(consideredMinutes - billedTravel),   // caps each way, return-trip share, commute comparison, no travel rate
    },
  };

  for (const d of Object.values(days)) { d.workMin = r2(d.workMin); d.travelMin = r2(d.travelMin); }
  return { billable, booked, notCounted, travel, days };
}

/**
 * The practitioner's own week, from invoicing's own plan. Pure (nothing persists).
 */
async function snapshotWeek(q, { userId, orgId, date, now = new Date() }) {
  const wk = perthWeek(date, now);
  if (!wk) return null;
  const plan = await IG.previewPlan(orgId, { from: wk.from, to: wk.to, practitionerIds: [userId], now }, q);
  const ids = [...new Set(plan.issues.list().filter(i => i.eventId).map(i => i.eventId))];
  const eventMinutes = new Map();
  if (ids.length) {
    const { rows } = await q.query('SELECT id, start_time, end_time FROM events WHERE id = ANY($1::uuid[]) AND user_id = $2', [ids, userId]);
    for (const r of rows) eventMinutes.set(r.id, blockMinutes(r));
  }
  return { from: wk.from, to: wk.to, timezone: 'Australia/Perth', asOf: now.toISOString(), method: 'invoicing-plan',
    ...summarisePlan(plan, { userId, from: wk.from, to: wk.to, eventMinutes }) };
}

module.exports = { snapshotWeek, summarisePlan, perthWeek };
