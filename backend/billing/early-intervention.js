'use strict';

/**
 * EARLY INTERVENTION BY AGE (owner, 7 Dec 2026) — supersedes the booking
 * panel's Early Intervention switch and "remember EI on the client".
 *
 * A client aged 9 or under ON THE SESSION DATE is billed under the Early
 * Childhood item codes (ndis-item-codes.js, registration group 0118); an
 * older client under the standard codes. Decided per client, so each client
 * on a multi-client block is decided on their own.
 *
 *   1. A per-event, per-client override (custom_metadata.eiOverrides
 *      = { [clientId]: true | false }), set in the calendar event panel for
 *      the cases the age rule gets wrong, always wins. It sits beside the
 *      booking, not in it, so a Swap type keeps it and an event made outside
 *      the portal (no booking) can carry one too.
 *   2. Else the client's date of birth (billing_profiles.date_of_birth —
 *      filled from Splose's patient record, or entered on the billing
 *      profile) decides.
 *   3. Else nothing is decided: `ei` is null. The run flags it
 *      (CLIENT_DOB_MISSING, BLOCKING — it holds the client's drafts) and
 *      never guesses an age. The lines are drafted with the code the event
 *      was booked as (`booked`), marked provisional, so the draft shows the
 *      work; it cannot be finalised or sent until the date of birth (or an
 *      override) decides it.
 *
 * PURE — no database, no clock (the session date is the caller's).
 */

const EI_MAX_AGE = 9;

/** { y, m, d } from 'YYYY-MM-DD…' or a Date (pg DATE → local midnight), else null. */
function parts(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate() };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

/** 'YYYY-MM-DD' for a date of birth value (string or pg Date), or null when it is not a real date. */
function ymdOf(v) {
  const p = parts(v);
  if (!p) return null;
  return `${String(p.y).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Whole years of age on `onDate`, or null when either date is unreadable or the birth is after it. */
function ageOn(dob, onDate) {
  const b = parts(dob), o = parts(onDate);
  if (!b || !o) return null;
  let age = o.y - b.y;
  if (o.m < b.m || (o.m === b.m && o.d < b.d)) age--;
  return age < 0 ? null : age;
}

/** The event's override for one client: true / false, or null when none is set. */
function overrideFor(ev, clientId) {
  const o = ev && ev.custom_metadata && ev.custom_metadata.eiOverrides;
  if (!o || typeof o !== 'object' || clientId == null) return null;
  const v = o[String(clientId)];
  return v === true || v === false ? v : null;
}

/**
 * The decision for one client on one session.
 * @returns {{ ei: boolean|null, source: 'override'|'age'|'unknown_dob', age: number|null }}
 */
function decide({ dob, serviceDate, override = null }) {
  const age = ageOn(dob, serviceDate);
  if (override === true || override === false) return { ei: override, source: 'override', age };
  if (age == null) return { ei: null, source: 'unknown_dob', age: null };
  return { ei: age <= EI_MAX_AGE, source: 'age', age };
}

/**
 * What the invoice line's calculation records about the code (shown in the
 * line's Calculation): which rule decided it.
 */
function basisFor(decision, { booked = false } = {}) {
  if (!decision) return null;
  const out = { source: decision.source, age: decision.age };
  if (decision.source === 'unknown_dob') { out.provisional = true; out.booked = !!booked; }
  return out;
}

/** PURE — a date of birth an owner may enter: a real date, not in the future, not before 1900. */
function validDob(v, today) {
  const ymd = ymdOf(v);
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim())) return null;
  if (ymd < '1900-01-01') return null;
  if (today && ymd > today) return null;
  return ymd;
}

module.exports = { EI_MAX_AGE, ageOn, overrideFor, decide, basisFor, ymdOf, validDob };
