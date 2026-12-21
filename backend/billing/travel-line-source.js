'use strict';

/**
 * Where a provider-travel line's driving actually happened (owner, 5 Dec 2026).
 *
 * A travel line's `calendar_event_id` is the client session that CARRIES the
 * travel — the claim/dedupe key the engine reads back every run — so it must not
 * change. Shown as the line's "source" it read as if the travel happened at the
 * session's time. This resolves the line's own driving instead: each leg of the
 * day (from `calculation.legs`, ids `start:<to>`, `between:<from>:<to>`,
 * `return:<from>`) is joined to its calendar events, timed, and marked `mine`
 * when one end is this client's event. Display only; nothing is stored.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isEngineTravelLine(line) {
  const c = (line && line.calculation) || {};
  return !!line && (line.component === 'TRAVEL_LABOUR' || line.component === 'TRAVEL_KM')
    && c.method !== 'travel_block' && Array.isArray(c.legs);
}

/** The calendar events at either end of a leg, from its id. */
function legEnds(legId) {
  const p = String(legId || '').split(':');
  const ok = v => (v && UUID.test(v) ? v : null);
  if (p[0] === 'start') return { fromId: null, toId: ok(p[1]) };
  if (p[0] === 'between') return { fromId: ok(p[1]), toId: ok(p[2]) };
  if (p[0] === 'return') return { fromId: ok(p[1]), toId: null };
  return { fromId: null, toId: null };
}

/** Every event id the travel lines' legs refer to. */
function legEventIds(lines) {
  const ids = new Set();
  for (const l of lines || []) {
    if (!isEngineTravelLine(l)) continue;
    for (const g of l.calculation.legs) {
      const { fromId, toId } = legEnds(g.id);
      if (fromId) ids.add(fromId);
      if (toId) ids.add(toId);
    }
  }
  return [...ids];
}

const iso = v => (v == null ? null : new Date(v).toISOString());
const plusMin = (t, m) => (t == null || !Number.isFinite(m) ? null : new Date(new Date(t).getTime() + m * 60000).toISOString());

/**
 * The line's day of driving, each leg timed. An outbound drive arrives at its
 * session's start (and left `minutes` earlier); any other drive leaves when the
 * session before it ends. Returns null for lines that are not engine travel.
 */
function travelSource(line, eventsById) {
  if (!isEngineTravelLine(line)) return null;
  const ev = id => (id && eventsById.get(String(id))) || null;
  const legs = line.calculation.legs.map(g => {
    const { fromId, toId } = legEnds(g.id);
    const from = ev(fromId), to = ev(toId);
    const minutes = Number(g.minutes);
    const m = Number.isFinite(minutes) ? minutes : null;
    let departAt = null, arriveAt = null;
    if (g.kind === 'OUTBOUND' && to) { arriveAt = iso(to.start_time); departAt = plusMin(arriveAt, m == null ? null : -m); }
    else if (from) { departAt = iso(from.end_time); arriveAt = plusMin(departAt, m); }
    const mine = line.client_id != null && [from, to].some(e => e && e.client_id != null && String(e.client_id) === String(line.client_id));
    return {
      legId: g.id, kind: g.kind, included: !!g.included, minutes: m, departAt, arriveAt, mine,
      fromEventId: from ? String(from.id) : null, fromTitle: from ? from.title : null, fromDeleted: !!(from && from.is_deleted),
      toEventId: to ? String(to.id) : null, toTitle: to ? to.title : null, toDeleted: !!(to && to.is_deleted),
    };
  }).sort((a, b) => String(a.departAt || a.arriveAt || '').localeCompare(String(b.departAt || b.arriveAt || '')));
  return { legs, own: legs.filter(g => g.mine && g.included) };
}

/** Attach `travel_source` to each engine travel line (one events read for all of them). */
async function attachTravelSources(q, lines) {
  const ids = legEventIds(lines);
  if (!ids.length) return lines;
  const users = [...new Set(lines.filter(isEngineTravelLine).map(l => l.practitioner_user_id).filter(Boolean).map(String))];
  if (!users.length) return lines;
  const { rows } = await q.query(
    `SELECT id::text AS id, title, start_time, end_time, client_id, is_deleted
       FROM events WHERE id = ANY($1::uuid[]) AND user_id::text = ANY($2::text[])`, [ids, users]);
  const byId = new Map(rows.map(r => [String(r.id), r]));
  for (const l of lines) {
    const s = travelSource(l, byId);
    if (s) l.travel_source = s;
  }
  return lines;
}

module.exports = { legEnds, legEventIds, travelSource, attachTravelSources, isEngineTravelLine };
