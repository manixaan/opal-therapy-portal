'use strict';

/**
 * ELIGIBILITY + SESSION BILLING + INVOICE CALCULATION — pure functions.
 *
 * BillingEligibility decides whether one calendar event is a billable session.
 * The calendar holds no attendance status (Splose owns it), so completion is
 * a billing setting:
 *   PAST_CONFIRMED (default) — a confirmed therapy event whose end time has
 *     passed is treated as delivered unless the owner marked it otherwise
 *     (Did not attend / Cancelled / Not billable) on the event.
 *   EXPLICIT_ONLY — only events the owner marked Completed are billed.
 *
 * SessionBilling prices a session: quantity = actual minutes / 60 (4 dp, no
 * invented rounding), unit = the rate card's session hourly rate for the
 * client's MMM on the service date, amount = quantity × unit, half-up cents.
 */

const M = require('./money');

const MAX_SESSION_MINUTES = 8 * 60;

/** The booking kind the event was made as ('therapy', 'mdt', 'telehealth-ei', …), or ''. */
function bookedKind(ev) {
  const k = ev && ev.custom_metadata && ev.custom_metadata.booking && ev.custom_metadata.booking.kind;
  return String(k || '');
}

/** An MDT meeting (booking kind 'mdt' / 'mdt-ei'). Never telehealth, even online (owner, 6 Dec 2026; INV-2129). */
function isMdt(ev) {
  return /^mdt(-ei)?$/.test(bookedKind(ev));
}

/**
 * Online: no travel to or from it, and it is not a stop on the day's route
 * (owner, 6 Dec 2026 — "online = no travel, anywhere"). Marked Online in the
 * side panel, a Teams meeting, or booked as a telehealth kind.
 */
function isOnline(ev) {
  const online = !!(ev && ev.custom_metadata && ev.custom_metadata.travel && ev.custom_metadata.travel.online === true);
  return online || !!(ev && ev.is_teams_meeting) || (ev && ev.event_type === 'teams_meeting') || /^telehealth/.test(bookedKind(ev));
}

/**
 * Telehealth as a CLAIM (the _TH suffix and "Telehealth" wording): online
 * work, except an MDT meeting — an MDT bills as a direct service however it
 * is held (owner, 6 Dec 2026). Online MDT still bills no travel (isOnline).
 */
function isTelehealth(ev) {
  return isOnline(ev) && !isMdt(ev);
}

/**
 * What a session line calls the work: the booked type, as the booking panel
 * names it (owner, 6 Dec 2026). An event not booked in the portal (Splose,
 * Outlook) has no kind and keeps the practice-wide wording (fallback).
 */
const SESSION_KIND_LABELS = {
  therapy: 'Therapy Session',
  telehealth: 'Telehealth Therapy Session',
  assessment: 'Assessment Session',
  initial: 'Initial Assessment / Consultation',
  mdt: 'MDT Meeting',
};
function sessionKindLabel(ev, fallback) {
  const k = bookedKind(ev).replace(/-ei$/, '');
  return SESSION_KIND_LABELS[k] || fallback || 'Therapy Session';
}

function durationMinutes(ev) {
  const s = new Date(ev.start_time).getTime();
  const e = new Date(ev.end_time).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.round((e - s) / 60000);
}

/**
 * @returns {{state:'BILLABLE'|'SKIP'|'ISSUE', reason?:string, issues?:string[], minutes?:number, telehealth?:boolean, online?:boolean}}
 */
function evaluateEvent(ev, { now = new Date(), completionRule = 'PAST_CONFIRMED', hasLocation } = {}) {
  if (ev.is_deleted) return { state: 'SKIP', reason: 'deleted' };
  // Cancelled in the portal (29 Nov 2026): billed only when the cancellation
  // says to charge it (Cancellation Policy: under 48 hours' notice CAN be
  // charged, session time at the normal rate — the therapist confirms it).
  const cancellation = String(ev.status || '').toLowerCase() === 'cancelled';
  const charged = cancellation && !!(ev.custom_metadata && ev.custom_metadata.cancellation && ev.custom_metadata.cancellation.charge === true);
  if (cancellation && !charged) return { state: 'SKIP', reason: 'cancelled' };
  const mark = ev.attendance || null;
  // A no-show is billed (owner, 31 Dec 2026): the practitioner went, so the session and
  // the day's travel are charged, claimed as a cancellation (_CA). billing/owner-approval.js
  // flags it, and holds another practitioner's until an owner approves it.
  const noShow = mark === 'DID_NOT_ATTEND' && !cancellation;
  if (mark === 'CANCELLED') return { state: 'SKIP', reason: 'cancelled' };
  if (mark === 'NOT_BILLABLE') return { state: 'SKIP', reason: 'not_billable' };
  if (new Date(ev.end_time).getTime() > now.getTime()) return { state: 'SKIP', reason: 'not_yet_delivered' };
  if (completionRule === 'EXPLICIT_ONLY' && mark !== 'COMPLETED' && !noShow) return { state: 'SKIP', reason: 'awaiting_completion' };

  const issues = [];
  if (!ev.client_id) issues.push('EVENT_NO_CLIENT');
  if (ev.event_type !== 'therapy') issues.push('EVENT_NO_SERVICE_TYPE');
  const minutes = durationMinutes(ev);
  // No length (or an implausible one) is simply not billed — no Needs attention item (owner, 3 Dec 2026).
  if (!(minutes > 0) || minutes > MAX_SESSION_MINUTES) return { state: 'SKIP', reason: 'invalid_duration' };
  // online: not a stop, no travel. telehealth: the _TH claim (never an MDT).
  const online = isOnline(ev);
  const telehealth = online && !isMdt(ev);
  const located = hasLocation != null ? hasLocation : !!(ev.location || (ev.manual_location && ev.manual_location.address));
  if (!online && !located) issues.push('EVENT_NO_LOCATION');
  const how = { ...(charged ? { cancellation: true } : {}), ...(noShow ? { noShow: true } : {}) };
  if (issues.length) return { state: 'ISSUE', issues, minutes, telehealth, online, ...how };
  return { state: 'BILLABLE', minutes, telehealth, online, ...how };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function displayDate(ymd) {
  if (!ymd) return '';
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function gstFor(amountCents, taxTreatment) {
  if (taxTreatment === 'GST_10_EXCLUSIVE') return { rate: '0.1000', cents: Number(M.divRound(BigInt(amountCents), 10n)) };
  return { rate: '0.0000', cents: 0 };
}

/**
 * @param {object} p
 * @param {string} p.serviceDate   YYYY-MM-DD local
 * @param {number} p.minutes
 * @param {object} p.rate          resolveRule() result
 * @param {number} p.mmm
 * @param {string} p.sessionLabel  e.g. 'Therapy Session'
 */
/**
 * NDIS claim-type suffixes on the OT support item, as the owner's price list
 * and Splose print them (1 Dec 2026): direct service has none; _CA
 * cancellation, _NF non-face-to-face, _PT provider travel, _RR NDIA-requested
 * report, _TH telehealth. A code that already carries a suffix is kept.
 */
const CLAIM_SUFFIX = { CANCELLATION: 'CA', NON_FACE_TO_FACE: 'NF', PROVIDER_TRAVEL: 'PT', NDIA_REPORT: 'RR', TELEHEALTH: 'TH' };
function claimCode(base, claimType) {
  if (!base) return null;
  const sfx = CLAIM_SUFFIX[claimType];
  if (!sfx || /_[A-Z]{2}$/.test(base)) return base;
  return `${base}_${sfx}`;
}

/** Every OT line names the discipline once: "Therapy Session" → "Therapy Session (Occupational Therapy)". */
function withDiscipline(label) {
  const l = String(label || 'Therapy Session').trim();
  return /\(Occupational Therapy\)$/i.test(l) ? l : `${l} (Occupational Therapy)`;
}

function buildSessionLine({ serviceDate, minutes, rate, mmm, sessionLabel = 'Therapy Session', telehealth = false, mmmSnapshot = null, cancellation = false, noShow = false }) {
  const qtyE4 = M.minutesToHoursQty(minutes, 1);
  const unitCents = rate.sessionRateCents;
  const amountCents = M.timeAmount(minutes, 1, unitCents);   // exact minutes (owner, 4 Dec 2026)
  return {
    component: 'SESSION',
    itemCode: claimCode(rate.rule.sessionItemCode, cancellation || noShow ? 'CANCELLATION' : telehealth ? 'TELEHEALTH' : null),
    description: noShow
      ? `${displayDate(serviceDate)}, ${minutes} minutes, Cancellation: client did not attend (Occupational Therapy)`
      : cancellation
      ? `${displayDate(serviceDate)}, ${minutes} minutes, Cancellation (Occupational Therapy)`
      : telehealth
        ? `${displayDate(serviceDate)}, ${minutes} minutes, Telehealth (Occupational Therapy)`
        : `${displayDate(serviceDate)}, ${minutes} minutes, ${withDiscipline(sessionLabel)}`,
    serviceDate,
    durationMinutes: minutes,
    quantityE4: qtyE4,
    unitCents,
    amountCents,
    mmm,
    rateCardId: rate.card.id,
    rateCardVersion: rate.card.version,
    calculation: {
      method: 'actual_minutes_div_60',
      serviceDate,
      durationMinutes: minutes,
      quantityHours: M.qtyToString(qtyE4),
      mmm,
      mmmSource: mmmSnapshot,
      rateCard: rate.card,
      zone: rate.rule.zoneLabel,
      sessionHourlyRate: M.fromCents(unitCents),
      amount: M.fromCents(amountCents),
      telehealth,
      ...(cancellation ? { cancellation: true } : {}),
      ...(noShow ? { noShow: true } : {}),
    },
  };
}

/**
 * A Splose support activity (report writing, non-face-to-face work logged in
 * Splose). Priced like a session — the rate card's session hourly rate for
 * the client's zone — with quantity = minutes ÷ 60 (4 dp). The item code is
 * Splose's own (e.g. 15_617_0128_1_3_RR); the caller has checked that its
 * base is this rate rule's session item.
 */
function buildSploseActivityLine({ serviceDate, minutes, rate, mmm, itemCode, serviceTitle, sploseActivityId, splosePricing = null, mmmSnapshot = null }) {
  const qtyE4 = M.minutesToHoursQty(minutes, 1);
  const unitCents = rate.sessionRateCents;
  const amountCents = M.timeAmount(minutes, 1, unitCents);
  return {
    component: 'SPLOSE_ACTIVITY',
    itemCode: itemCode || rate.rule.sessionItemCode || null,
    description: `${displayDate(serviceDate)}, ${serviceTitle || 'Non-Face-to-Face Support'}`,
    serviceDate,
    durationMinutes: minutes,
    quantityE4: qtyE4,
    unitCents,
    amountCents,
    mmm,
    rateCardId: rate.card.id,
    rateCardVersion: rate.card.version,
    calculation: {
      method: 'splose_activity_minutes_div_60',
      serviceDate,
      sploseActivityId: String(sploseActivityId),
      serviceTitle: serviceTitle || null,
      durationMinutes: minutes,
      quantityHours: M.qtyToString(qtyE4),
      mmm,
      mmmSource: mmmSnapshot,
      rateCard: rate.card,
      zone: rate.rule.zoneLabel,
      hourlyRate: M.fromCents(unitCents),
      splosePricing,
      amount: M.fromCents(amountCents),
    },
  };
}

/**
 * A client's share of a non-face-to-face block's timed work (billing/nf2f-timer.js).
 * Priced like a session — the rate card's session hourly rate for the
 * client's MMM zone, same support item, NDIS non-face-to-face claim — with
 * quantity = the client's seconds ÷ 3600 (4 dp) so the face reconciles.
 */
/** "15 minutes" / "1 minute" — the time on an NF2F or report line's wording. */
function minutesText(minutes) {
  const m = Math.round(Number(minutes) || 0);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

function buildNf2fLine({ serviceDate, seconds, rate, mmm, activity, sharePercent, timedSeconds, clientsOnBlock, nonBillablePercent, mmmSnapshot = null, claimType = 'NON_FACE_TO_FACE' }) {
  const ndia = claimType === 'NDIA_REPORT';
  const qtyE4 = M.minutesToHoursQty(seconds, 60);
  const unitCents = rate.sessionRateCents;
  const amountCents = M.timeAmount(seconds, 60, unitCents);   // exact seconds
  const minutes = Math.round(seconds / 60);
  return {
    component: 'NF2F',
    itemCode: claimCode(rate.rule.sessionItemCode, ndia ? 'NDIA_REPORT' : 'NON_FACE_TO_FACE'),
    description: `${displayDate(serviceDate)}, ${minutesText(minutes)}, ${activity || 'Non-Face-to-Face Support'} (Occupational Therapy)`,
    serviceDate,
    durationMinutes: minutes,
    quantityE4: qtyE4,
    unitCents,
    amountCents,
    mmm,
    rateCardId: rate.card.id,
    rateCardVersion: rate.card.version,
    calculation: {
      method: 'timed_nf2f_share',
      serviceDate,
      timedSeconds,
      clientsOnBlock,
      sharePercent,
      nonBillablePercent,
      clientSeconds: seconds,
      quantityHours: M.qtyToString(qtyE4),
      mmm,
      mmmSource: mmmSnapshot,
      rateCard: rate.card,
      zone: rate.rule.zoneLabel,
      hourlyRate: M.fromCents(unitCents),
      amount: M.fromCents(amountCents),
      claimType: ndia ? 'NDIA_REPORT' : 'NON_FACE_TO_FACE',
    },
  };
}

function buildTravelLines({ serviceDate, allocation, rate, practitionerName, legs }) {
  const lines = [];
  const snapshot = {
    serviceDate,
    practitioner: practitionerName || null,
    mmm: allocation.mmm,
    rateCard: rate.card,
    zone: rate.rule.zoneLabel,
    dayTotalMinutes: allocation.dayTotalMinutes,
    dayTotalKm: allocation.dayTotalKm,
    billableSessions: allocation.sessionsInDay,
    directions: allocation.directions,
    allocatedMinutesBeforeCap: allocation.allocatedMinutesBeforeCap,
    capMinutesEachWay: rate.travelCapMinutesEachWay,
    capMinutes: allocation.capMinutes,
    capApplied: allocation.capApplied,
    claimableMinutes: allocation.claimableMinutes,
    cappedMinutes: allocation.cappedMinutes ?? null,
    returnMinutes: allocation.returnMinutes ?? null,
    clientsInDay: allocation.clientsInDay ?? null,
    rule: allocation.rule || null,
    // Adjust travel (4 Dec 2026): the owner's split for the day, and what the rule book would give.
    manualSplit: !!allocation.manualSplit,
    ruleBookMinutes: allocation.ruleBookMinutes ?? null,
    maxMinutes: allocation.maxMinutes ?? null,
    dayReport: allocation.dayReport || null,
    reviewNotes: allocation.reviewNotes || [],      // for the reviewer only: never printed, never sent to Xero
    legs: (legs || []).map(l => ({ id: l.id, kind: l.kind, included: l.included, reason: l.reason,
      minutes: l.minutes, km: l.km, provider: l.provider || null, minutesSource: l.minutesSource || null,
      directMinutes: l.directMinutes ?? null, detourMinutes: l.detourMinutes ?? null, billedAs: l.billedAs || null })),
    method: allocation.method || 'ndis_rule_book_2026_11',
  };
  if (allocation.labourCents > 0) {
    lines.push({
      component: 'TRAVEL_LABOUR',
      itemCode: rate.rule.travelItemCode || null,
      description: `${displayDate(serviceDate)}, Provider Travel`,
      serviceDate,
      durationMinutes: allocation.claimableMinutes,
      quantityE4: allocation.hoursQtyE4,
      unitCents: allocation.travelRateCents,
      amountCents: allocation.labourCents,
      mmm: allocation.mmm,
      rateCardId: rate.card.id,
      rateCardVersion: rate.card.version,
      calculation: { ...snapshot, travelHourlyRate: M.fromCents(allocation.travelRateCents),
        quantityHours: M.qtyToString(allocation.hoursQtyE4), amount: M.fromCents(allocation.labourCents) },
    });
  }
  if (allocation.vehicleCents > 0) {
    lines.push({
      component: 'TRAVEL_KM',
      itemCode: rate.rule.vehicleItemCode || null,
      description: `${displayDate(serviceDate)}, Provider Travel - Non-Labour Costs (${allocation.allocatedKm.toFixed(2)} km @ $${M.fromCents(allocation.vehicleRateCents)}/km)`,
      serviceDate,
      durationMinutes: null,
      quantityE4: 10000,
      unitCents: allocation.vehicleCents,
      amountCents: allocation.vehicleCents,
      mmm: allocation.mmm,
      rateCardId: rate.card.id,
      rateCardVersion: rate.card.version,
      calculation: { ...snapshot, vehicleRatePerKm: M.fromCents(allocation.vehicleRateCents),
        amount: M.fromCents(allocation.vehicleCents) },
    });
  }
  return lines;
}

/** Totals over ACTIVE lines only. */
function invoiceTotals(lines) {
  let subtotal = 0, gst = 0;
  for (const l of lines) {
    if (l.line_status && l.line_status !== 'ACTIVE') continue;
    subtotal += M.toCents(l.amount);
    gst += M.toCents(l.gst_amount || 0);
  }
  return { subtotalCents: subtotal, gstCents: gst, totalCents: subtotal + gst };
}

/**
 * The order of an invoice's lines everywhere they are read — the page, the PDF,
 * the Xero copy (owner, 7 Dec 2026): earliest service date first; within a day
 * by sort_order, which is the session's start time with its components in
 * order (session → its case noting → its travel; sortKey in
 * invoice-generation.js), then hand-added and trip lines. Applied when lines
 * are read, so invoices made before this (sent ones included) read the same
 * way without being rewritten. `a` is the invoice_lines alias ('' for none).
 */
const LINE_ORDER_SQL = (a = 'l') => {
  const p = a ? `${a}.` : '';
  return `${p}service_date NULLS LAST, ${p}sort_order, ${p}created_at, ${p}id`;
};

function addDays(ymd, days) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + days * 86400000);
  return t.toISOString().slice(0, 10);
}

function todayInTz(tz, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Australia/Perth', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  const get = t => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Display status: OVERDUE is derived (sent/part-paid, past due, money owing). */
/** A real calendar day as YYYY-MM-DD (2026-02-30 and 2026-13-01 are not — audit A4/E8). */
function isYmd(v) {
  const s = String(v == null ? '' : v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function displayStatus(inv, today) {
  const outstanding = M.toCents(inv.total) - M.toCents(inv.amount_paid);
  if (['SENT', 'PART_PAID', 'READY'].includes(inv.status) && inv.due_date && outstanding > 0) {
    const due = typeof inv.due_date === 'string' ? inv.due_date.slice(0, 10) : new Date(inv.due_date).toISOString().slice(0, 10);
    if (due < today && inv.status !== 'READY') return 'OVERDUE';
  }
  return inv.status;
}

module.exports = {
  MAX_SESSION_MINUTES, isTelehealth, isOnline, isMdt, bookedKind, sessionKindLabel, SESSION_KIND_LABELS, durationMinutes, evaluateEvent, displayDate, gstFor,
  LINE_ORDER_SQL, CLAIM_SUFFIX, claimCode, minutesText, buildSessionLine, buildNf2fLine, buildSploseActivityLine, buildTravelLines, invoiceTotals, addDays, todayInTz, displayStatus, isYmd,
};
