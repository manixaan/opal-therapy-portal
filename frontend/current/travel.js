/* ═══════════════════════════════════════════════════════════════════════════
   TRAVEL — portal module

   Lifted out of mockup_v3.html unchanged (2026-08-23). This is the travel
   domain: the routing engine that turns two addresses into minutes, the
   segment store every consumer reads instead of re-walking the day, the
   calendar overlay renderer, and the travel details panel behind a leg.

   WHAT IS HERE
     Routing engine  ROUTE_CACHE / ROUTE_INFLIGHT / PLACES_CACHE, canonAddr,
                     routeKey, isFresh, fetchRoute (Google Routes via the
                     backend proxy), the SUBURB_TRAVEL_FALLBACK matrix and
                     estimateTravelMinFromTable, the travelDurationMinSync /
                     travelMinutes sync facade, invalidateRouteCacheFor,
                     fetchPlacesNear, suburbRegion and the mapsLink /
                     mapsSearchLink deep-link helpers
     Session→place   sessionsForDay, sploseLocationForSession, sessionLocation,
                     stripSuburb, addrSuburb, locTravelKey, dayAnchorBase
     Segment store   DAY_SEGMENTS, isTravelBlock and computeDayTravelSegments —
                     the one place the day is walked into start/between/end
                     travel legs and gap windows
     Overlays        clearDayOverlays / refreshDayOverlays / renderSegmentOverlay
                     / renderTravelOverlay / refreshAllOverlays / previewAllTravel
     Details panel   TASK #118 — openTravelPanel / closeTravelPanel /
                     _renderTravelPanel / _tpFmtTime, _travelPanelOpen and the
                     Escape handler

   NOT A MODULE PATTERN, DELIBERATELY
   No IIFE and no namespace object, and not strict-mode — the same reasoning as
   profile.js and reports.js. Every name below is reached by bare identifier
   from the shell's inline script, from an onclick= attribute in its markup, or
   from another module, so all of it stays global exactly as it was. Nothing is
   renamed and nothing is wrapped.

   LOAD ORDER
   Loaded with defer, ahead of profile.js and reports.js, so it executes after
   every inline <script> in the shell has parsed and before the two modules that
   depend on it. It reaches the shell's globals at call time: SESSIONS,
   sessionStartMin()/sessionEndMin(), WORK_S/WORK_E, HOUR_PX, tToY(),
   HOME_BASED_TYPES, WORK_BASES/getBase(), wlThisWeek(), regionDistance(),
   PLACES_NEAR, showToast() and switchTab().

   WHAT reports.js CONSUMES
   computeDayTravelSegments() for the daily travel total, its legs and the idle
   gaps, and mapsLink() for the report's directions link. Both are plain function
   declarations here, so they are window properties by the time reports.js runs,
   and reports.js already calls them behind `typeof … === 'function'` guards.

   WHAT STAYED IN THE SHELL
   Three things, on purpose. WORK_BASES and its editors (setOfficeBase,
   addHomeBase, renderHomeBases, getBase …) are read at parse time by the shell's
   own rebuildLocationCatalogue() and seedWorkLocations() and by profile.js, so
   they are work-location state that travel borrows rather than travel state.
   The idle-gap recommender (PLACES_NEAR, placesForContext, the venue scorer)
   is a neighbouring domain that calls in here. And the #travel-panel markup and
   every .travel-overlay / .tp-* style rule stay put: moving markup needs a
   templating step this repository does not have, and moving the CSS would change
   cascade order for no gain.

   THE ONE PARSE-TIME CALL
   The shell used to finish its work-location section with a top-level
   `refreshAllOverlays()` — the first paint of the travel legs, once SESSIONS is
   populated. A deferred file cannot be called from parse-time code, so that call
   moved to the foot of this file. It still runs before DOMContentLoaded, still
   after SESSIONS is built, and nothing between the old call site and the end of
   the document reads .travel-overlay: applyUserSettings() does, but at boot it
   is reached only through _applySettingsAtBoot(), which finds APP_SETTINGS empty
   and returns without touching anything.
   ═══════════════════════════════════════════════════════════════════════════ */

/* ---------- Dynamic travel module — Google Routes API + local cache ---------- */
/* Architecture:
   1. travelMinutes(fromSuburb, toSuburb)  — public, SYNCHRONOUS sync facade.
      Every consumer (overlay renderer, impact evaluator, gap-option scorer)
      calls this and gets a usable number back immediately.
   2. travelDurationMinSync(from, to, mode) — looks up ROUTE_CACHE. If the
      route is cached returns its `durationMin`. If not, it (a) returns a
      sensible fallback (suburb table → region distance) AND (b) fires off
      an async fetchRoute() that warms the cache so the NEXT render is real.
   3. fetchRoute(origin, destination, mode) — wraps Google Routes API
      `directions/v2:computeRoutes` with `TRAFFIC_AWARE` routing preference.
      When no API key is configured (the mockup default) it falls back to
      the suburb table so the UI still renders. The function is also the
      single entry point that writes into ROUTE_CACHE.
   4. ROUTE_CACHE key = `${canonAddr(origin)}|${canonAddr(destination)}|${mode}`.
      Canonicalising here means "Willetton", "Willetton WA", and
      "Willetton 6155" all hit the same cache entry.
   5. Cache entries age out after CACHE_TTL_MS; invalidateRouteCacheFor(base)
      purges any entry involving that address (called from base edits).
*/

// ---- Fallback matrix kept as a fast sync estimate when the cache is cold ----
// Minutes one-way in typical mid-morning Perth metro traffic.
const SUBURB_TRAVEL_FALLBACK = {
  'Willetton-Canning Vale':   8, 'Willetton-Riverton':       7,
  'Willetton-Bateman':       10, 'Willetton-Rossmoyne':      9,
  'Willetton-Parkwood':       6, 'Willetton-Leeming':        9,
  'Willetton-Shelley':        8, 'Willetton-Bull Creek':    11,
  'Willetton-Thornlie':      12, 'Willetton-Gosnells':      18,
  'Willetton-Maddington':    17, 'Willetton-Kelmscott':     22,
  'Willetton-Armadale':      26, 'Willetton-Atwell':        20,
  'Willetton-Success':       22, 'Willetton-Cockburn':      18,
  'Willetton-Jandakot':      14, 'Willetton-Melville':      15,
  'Willetton-Applecross':    18, 'Willetton-Palmyra':       22,
  'Willetton-Bicton':        20, 'Willetton-Perth':         22,
  'Willetton-Victoria Park': 16, 'Thornlie-Canning Vale':    8,
  'Gosnells-Thornlie':       10, 'Canning Vale-Atwell':     14,
  'Applecross-Melville':      6, 'Rossmoyne-Riverton':       4
};

// ---- Runtime caches ----
const ROUTE_CACHE  = new Map(); // key → { durationMin, distanceMeters, fetchedAt, source }
const PLACES_CACHE = new Map(); // key → { fetchedAt, places:[{ name, type, suburb, rating, reviews, lat, lng, placeId }] }
const ROUTE_INFLIGHT = new Map(); // dedupe concurrent fetches per key
const ROUTE_FAILS = new Map();    // key → consecutive failed lookups (back-off, T-10)
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 min — route conditions change throughout the day

// API key removed from frontend — Maps calls are proxied through /api/maps/*.
// This variable is kept as a feature-flag: truthy = live API, falsy = fallback estimates.
// The backend proxy injects the real key server-side.
let GOOGLE_MAPS_API_KEY = true; // presence flag only — key is never in browser code

/* Canonicalise any address-like input so "Willetton", "Willetton WA",
   and "100 Burrendah Blvd, Willetton WA 6155" collapse into a stable
   lower-case cache key. */
function canonAddr(input) {
  if (input == null) return '';
  return String(input)
    .toLowerCase()
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/\b(wa|western australia|australia)\b/g, '')
    .replace(/\s*\d{4}\b/g, '')        // strip postcodes
    .replace(/[^\w ,\-]/g, '')
    // Splose writes "7 Mock St, Thornlie, WA, 6108" and Google appends
    // ", Australia": once state, postcode and country are gone, drop the empty
    // segments they leave, so every spelling of one place is one key (T-02).
    // The server twin (backend/billing/route-facts.js) is kept identical by
    // travel-address-suburb.test.js.
    .replace(/\s*,(\s*,)+/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function routeKey(origin, destination, mode) {
  return `${canonAddr(origin)}|${canonAddr(destination)}|${mode || 'driving'}`;
}

function isFresh(entry) {
  return entry && (Date.now() - entry.fetchedAt) < (entry.ttlMs || CACHE_TTL_MS);
}
/* A drive more than a day ahead is priced on Google's predicted traffic,
   which barely moves: keep it 6 hours instead of re-asking every 10 minutes. */
const FAR_ROUTE_TTL_MS = 6 * 3600 * 1000;

/* Async route fetch. Writes into ROUTE_CACHE. Dedupes in-flight requests.
   Falls back gracefully to the suburb table when no API key is configured.
   opts (Smart Booking, 2 Oct 2026):
     departureTime  ISO string — routes the leg at the time it will be driven.
                    Cached under its own 15-minute bucket, and the answer also
                    warms the plain key so the calendar's legs show the same
                    number instead of an estimate.
     fresh          true — ignore a cached ESTIMATE (a Retry after a failure).
   result.source is 'routes-api' for a real answer and 'estimate' when the
   Routes call failed: Smart Booking treats an estimate as "not calculated". */
function _departureBucket(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  return String(Math.floor(t / (15 * 60 * 1000)));
}
async function fetchRoute(origin, destination, mode, opts) {
  const o = opts || {};
  const bucket = _departureBucket(o.departureTime);
  const plainKey = routeKey(origin, destination, mode);
  const key = bucket ? plainKey + '|t' + bucket : plainKey;
  const cached = ROUTE_CACHE.get(key);
  if (isFresh(cached) && !(o.fresh && cached.source !== 'routes-api')) return cached;
  if (o.fresh && cached && cached.source !== 'routes-api') ROUTE_CACHE.delete(key);
  if (ROUTE_INFLIGHT.has(key)) return ROUTE_INFLIGHT.get(key);

  const work = (async () => {
    let result;
    if (GOOGLE_MAPS_API_KEY) {
      try {
        const body = { origin, destination, mode: mode || 'driving' };
        if (bucket) body.departureTime = new Date(Date.parse(o.departureTime)).toISOString();
        const resp = await fetch('/api/maps/routes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(body)
        });
        const json = await resp.json();
        const r0 = json.routes && json.routes[0];
        if (r0 && r0.duration) {
          const seconds = parseInt(String(r0.duration).replace(/s$/, ''), 10) || 0;
          result = { durationMin: Math.round(seconds / 60), distanceMeters: r0.distanceMeters || 0, source: 'routes-api' };
        }
      } catch (e) { /* fall through to estimate */ }
    }
    if (!result) {
      // Synchronous fallback via suburb table → caller still gets something useful.
      // Held for a minute after the first failure (a half-typed base address,
      // a network blip must not pin a leg for 10 minutes), then twice as long
      // after each further failure, up to the normal 10 minutes: a routing
      // service that is down is not asked again on every reload (21 Nov 2026
      // audit T-10). Retry (fresh:true) still asks at once.
      const fails = (ROUTE_FAILS.get(key) || 0) + 1;
      ROUTE_FAILS.set(key, fails);
      const holdMs = Math.min(CACHE_TTL_MS, 60 * 1000 * Math.pow(2, fails - 1));
      const estMin = estimateTravelMinFromTable(origin, destination);
      result = { durationMin: estMin, distanceMeters: estMin * 850, source: 'estimate',
                 fetchedAt: Date.now(), ttlMs: holdMs };
      ROUTE_CACHE.set(key, result);
      return result;
    }
    ROUTE_FAILS.delete(key);
    result.fetchedAt = Date.now();
    if (bucket && Date.parse(o.departureTime) - Date.now() > 24 * 3600 * 1000) result.ttlMs = FAR_ROUTE_TTL_MS;
    ROUTE_CACHE.set(key, result);
    if (key !== plainKey) {
      const plain = ROUTE_CACHE.get(plainKey);
      if (!isFresh(plain) || plain.source !== 'routes-api') ROUTE_CACHE.set(plainKey, Object.assign({}, result));
    }
    return result;
  })();

  ROUTE_INFLIGHT.set(key, work);
  try { return await work; } finally { ROUTE_INFLIGHT.delete(key); }
}

/* Pure sync fallback — the suburb-pair table plus region distance.
   Used when ROUTE_CACHE is cold AND (or until) fetchRoute resolves. */
function estimateTravelMinFromTable(fromAddr, toAddr) {
  const f = stripSuburb(addrSuburb(fromAddr));
  const t = stripSuburb(addrSuburb(toAddr));
  if (!f || !t) return 0;
  if (f === t) return 0;
  const k1 = `${f}-${t}`, k2 = `${t}-${f}`;
  if (SUBURB_TRAVEL_FALLBACK[k1] != null) return SUBURB_TRAVEL_FALLBACK[k1];
  if (SUBURB_TRAVEL_FALLBACK[k2] != null) return SUBURB_TRAVEL_FALLBACK[k2];
  // Two different suburbs in the same region are still a drive. Without this
  // floor a cold cache estimated 0, no leg was drawn, and a failed Routes call
  // left it that way.
  return Math.max(15, regionDistance(suburbRegion(f), suburbRegion(t)) || 0);
}

/* Best-effort suburb extractor — handles "100 Burrendah Blvd, Willetton WA 6155"
   and bare "Willetton" strings alike. */
function addrSuburb(addr) {
  if (!addr) return '';
  // Google formats addresses as "4 Jarrah Ln, Mount Claremont WA 6010, Australia":
  // drop the trailing country first, or "Australia" is read as the suburb
  // (7 Sep 2026 — every estimate for such an address came out as 0).
  let a = String(addr).trim().replace(/,\s*(Australia|AU)\s*$/i, '').trim();
  // Splose's "7 Mock St, Thornlie, WA, 6108" puts state and postcode in
  // segments of their own: drop them too, or the suburb reads as "" and the
  // street becomes the label (21 Nov 2026 audit T-02).
  a = a.replace(/,\s*\d{4}\s*$/, '').replace(/,\s*(WA|Western Australia)(\s+\d{4})?\s*$/i, '').trim();
  // If it looks like a bare suburb, return it.
  if (!/,/.test(a) && a.split(/\s+/).length <= 3) return a.replace(/\s+(WA|Western Australia)\s*\d{0,4}$/i, '').trim();
  const m = a.match(/,\s*([A-Za-z' ]+?)\s+(?:WA|Western Australia)?\s*\d{0,4}\s*$/i);
  return m ? m[1].trim() : a.split(',').pop().replace(/\bWA\b.*$/i, '').replace(/\d{4}\s*$/, '').trim();
}

/* Synchronous facade used by UI renderers. Returns cached minutes when warm,
   else the fallback estimate — and fires off fetchRoute() in the background
   so the next paint has the real number. */
function travelDurationMinSync(from, to, mode) {
  const modeKey = mode || 'driving';
  const key = routeKey(from, to, modeKey);
  const entry = ROUTE_CACHE.get(key);
  if (isFresh(entry)) return entry.durationMin;
  if (_quietRouting) return estimateTravelMinFromTable(from, to);   // quietTravelMin: ask nothing
  // Warm the cache in the background — don't await. Not while a session is
  // being dragged: each snapped position would ask for new pairs; the drop
  // routes what it lands on (T-09).
  if (!TRAVEL_DRAG.active) fetchRoute(from, to, modeKey).then(scheduleOverlayRefresh).catch(() => {});
  return estimateTravelMinFromTable(from, to);
}

/* ONE repaint for a burst of route answers, not one per answer.
   A cold page load asks the Routes API for every leg of the week — thirty or
   so requests that resolve within a second of each other — and each answer
   used to call refreshAllOverlays() directly: drop every session's cached
   location, recompute every day's segments, redraw all seven columns. Thirty
   full repaints back to back is the "page freezes for ten seconds after a
   refresh" report (17 Sep 2026). Now the answers are coalesced: the repaint
   runs once, shortly after the last answer lands. Direct callers (a base
   edit, a booking) still call refreshAllOverlays() immediately. */
let _overlayRefreshTimer = null;
function scheduleOverlayRefresh() {
  if (typeof refreshAllOverlays !== 'function') return;
  clearTimeout(_overlayRefreshTimer);
  _overlayRefreshTimer = setTimeout(() => {
    _overlayRefreshTimer = null;
    // Mid-drag the legs show the dragged position; a route answer waits
    // for the drag to end (endTravelPreview runs it once).
    // The dragged day's preview is redrawn from the answers that landed, so
    // the legs under the pointer are the ones the drop will show (T-14).
    if (TRAVEL_DRAG.active || TRAVEL_DRAG.leg) {
      TRAVEL_DRAG.pendingRefresh = true;
      if (TRAVEL_DRAG.moves) previewTravelForMoves(TRAVEL_DRAG.moves);
      return;
    }
    refreshAllOverlays();
  }, 250);
}

/* ---------- Travel follows a dragged session (6 Oct 2026) ----------
   While a session is dragged or resized, the day's legs are redrawn as if
   it were already at the snapped position — its own legs travel with it and
   the neighbours' legs change the way they will on drop. Drawing only: the
   session's real times are put straight back, nothing is saved, nothing is
   mirrored to Outlook. Drop commits as before (commitMove redraws for real);
   a cancelled or unchanged drag puts the real legs back (endTravelPreview). */
const TRAVEL_DRAG = { active: false, days: new Set(), pendingRefresh: false, leg: null };
function _drawDayLegsOnly(day) {
  const col = document.getElementById('day-' + day);
  if (!col || !travelCalculationEnabled()) return;
  _renderDayLegs(col, computeDayTravelSegments(day));
  col.querySelectorAll('.travel-overlay').forEach(el => el.classList.add('drag-preview'));
}
function previewTravelForMove(id, day, startMin, durationMin) {
  previewTravelForMoves([{ id, day, startMin, dur: durationMin }]);
}
/* Several sessions at once — a multi-selection moving together. */
function previewTravelForMoves(moves) {
  const S = window.SESSIONS || {};
  const real = [];
  TRAVEL_DRAG.active = true;
  TRAVEL_DRAG.moves = moves;
  try {
    (moves || []).forEach(m => {
      const s = S[m.id];
      if (!s) return;
      real.push([s, { day: s.day, startH: s.startH, startM: s.startM, endH: s.endH, endM: s.endM }]);
      TRAVEL_DRAG.days.add(s.day); TRAVEL_DRAG.days.add(m.day);
      const endMin = m.startMin + m.dur;
      Object.assign(s, { day: m.day, startH: Math.floor(m.startMin / 60), startM: m.startMin % 60, endH: Math.floor(endMin / 60), endM: endMin % 60 });
    });
    TRAVEL_DRAG.days.forEach(_drawDayLegsOnly);   // a day it left goes back to its real legs too
  } finally {
    real.forEach(([s, r]) => Object.assign(s, r));
  }
}
/* PURE-ish — the travel legs touching a session that would not fit if it
   moved to (day, startMin, durationMin): each { ttl, sub }. Same engine the
   calendar draws with, so "via home", a saved place and moved legs count.
   The session's real times are put straight back. */
function travelConflictsForMove(id, day, startMin, durationMin) {
  const s = window.SESSIONS && window.SESSIONS[id];
  if (!s) return [];
  const real = { day: s.day, startH: s.startH, startM: s.startM, endH: s.endH, endM: s.endM };
  const endMin = startMin + durationMin;
  let segs;
  try {
    Object.assign(s, { day, startH: Math.floor(startMin / 60), startM: startMin % 60, endH: Math.floor(endMin / 60), endM: endMin % 60 });
    segs = computeDayTravelSegments(day);
  } finally {
    Object.assign(s, real);
    computeDayTravelSegments(day);           // the store holds the real day again
    if (real.day !== day) computeDayTravelSegments(real.day);
  }
  const fmt = (m) => _tpFmtTime(Math.floor(m / 60), m % 60);
  return segs.filter(x => x.kind !== 'gap' && x.tight &&
      [x.ownerSessionId, x.fromSessionId, x.toSessionId, x.gapFromSessionId, x.gapToSessionId].indexOf(id) >= 0)
    .map(x => {
      const from = x.fromLoc.label || x.fromLoc.suburb || 'the previous stop', to = x.toLoc.label || x.toLoc.suburb || 'the next stop';
      const viaHome = x.via === 'home-return' || x.via === 'home-out';
      return {
        ttl: 'Not enough time for travel: ' + x.travelMin + ' min ' + from + ' → ' + to,
        sub: (viaHome ? 'This gap goes home in between, which does not fit any more. Switch the gap to Direct ⇄ on the calendar, or ' : 'The drive does not fit — ') +
             'move the session so the leg (' + fmt(x.startMin) + '–' + fmt(x.endMin) + ') clears the appointments either side.',
      };
    });
}
function endTravelPreview(redraw) {
  const days = Array.from(TRAVEL_DRAG.days);
  TRAVEL_DRAG.active = false; TRAVEL_DRAG.days.clear(); TRAVEL_DRAG.moves = null;
  if (redraw) days.forEach(d => refreshDayOverlays(d));
  if (TRAVEL_DRAG.pendingRefresh) { TRAVEL_DRAG.pendingRefresh = false; scheduleOverlayRefresh(); }
}

/* Public facade — every caller (impact evaluator, gap-option scorer,
   overlay renderer) uses this. The signature is unchanged from the old
   static version so nothing downstream needs editing. */
function travelMinutes(fromSuburb, toSuburb) {
  if (!fromSuburb || !toSuburb) return 0;
  if (fromSuburb === toSuburb) return 0;
  return travelDurationMinSync(fromSuburb, toSuburb, 'driving');
}
/* Drive minutes from the route cache, else the suburb table — never a new
   Routes call (T-09). Answers "would a trip home fit in this gap?" for every
   gap of the week without pricing trips nobody takes (26 Nov 2026). */
var _quietRouting = false;
function quietTravelMin(from, to) {
  _quietRouting = true;
  try { return travelMinutes(from, to); } finally { _quietRouting = false; }
}

/* Drive minutes for a leg leaving at `departMin` on `day` (29 Oct 2026).
   The calendar used to price every leg on traffic RIGHT NOW — Thursday's
   10:30 drive showed whatever the roads were like when the page was opened.
   A future departure is asked for at its own time (Google's traffic-aware
   prediction, near-live on the day); the plain number stands in until the
   answer lands. Past or imminent departures keep the plain (live) number.
   Returns { min, real } — real: the number came from the Routes API. */
function _legDepartureIso(day, departMin) {
  const date = (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES[day] : null;
  if (!date || !Number.isFinite(departMin)) return null;
  const iso = _perthStamp(date, departMin);
  const t = Date.parse(iso), now = Date.now();
  if (!(t > now + 60 * 1000) || t > now + 89 * 86400000) return null;
  return iso;
}
/* ---------- Travel frozen once its day has passed (owner, 6 Dec 2026) ----------
   On the day (and after) legs follow live traffic. Once a day has ended its
   minutes are fixed on the server (calendar_travel_legs, migration 116) — what
   the calendar recorded, or what invoicing first priced — and that is what is
   invoiced. A past day is drawn with those minutes, never re-priced from
   Google, so the calendar and the invoice show the same travel. */
const FROZEN_TRAVEL = { byDate: {}, loaded: {}, inflight: null };
function _frozenMinutes(day, from, to) {
  const date = (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES[day] : null;
  if (!date || !from || !to || !travelDayHasFrozen(day)) return null;
  const m = FROZEN_TRAVEL.byDate[date];
  if (!m) return null;
  const v = m.get(canonAddr(from) + '|' + canonAddr(to));
  return Number.isInteger(v) && v > 0 ? v : null;
}
/* A past day's frozen legs can change after the calendar first read them —
   invoicing freezes a leg the calendar never recorded (fix12 G2-2) — so a
   day's copy is read again once it is older than FROZEN_TTL_MS when the day is
   shown, at once when invoicing reports an update (refreshFrozenTravel), and
   the server's own legs are adopted whenever it keeps them (PUT → kept). */
const FROZEN_TTL_MS = 60 * 1000;
/** Take a day's frozen legs; true when they differ from what was drawn. */
function _adoptFrozen(dt, legs) {
  const m = new Map();
  (legs || []).forEach(l => m.set(canonAddr(l.origin) + '|' + canonAddr(l.destination), Number(l.minutes)));
  const old = FROZEN_TRAVEL.byDate[dt];
  const sig = mm => (mm ? [...mm.entries()].map(e => e.join('=')).sort().join(';') : '');
  FROZEN_TRAVEL.loaded[dt] = Date.now();
  FROZEN_TRAVEL.byDate[dt] = m;
  return sig(old) !== sig(m);
}
function ensureFrozenTravel() {
  if (typeof fetch !== 'function' || FROZEN_TRAVEL.inflight) return;
  const nowMs = Date.now();
  const dates = Object.keys((typeof DAY_DATES !== 'undefined' && DAY_DATES) || {})
    .filter(d => travelDayHasFrozen(d)).map(d => DAY_DATES[d])
    .filter(dt => dt && !(FROZEN_TRAVEL.loaded[dt] && nowMs - FROZEN_TRAVEL.loaded[dt] < FROZEN_TTL_MS)).sort();
  if (!dates.length) return;
  const from = dates[0], to = dates[dates.length - 1];
  FROZEN_TRAVEL.inflight = fetch('/api/travel/calendar-minutes?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to), { credentials: 'include' })
    .then(r => (r.ok ? r.json() : null))
    .then(j => {
      if (!j || !j.days) return;
      let changed = false;
      dates.forEach(dt => { if (_adoptFrozen(dt, j.days[dt])) changed = true; });
      if (changed && typeof scheduleOverlayRefresh === 'function') scheduleOverlayRefresh();
    })
    .catch(() => {})
    .finally(() => { FROZEN_TRAVEL.inflight = null; });
}
/** Invoicing updated (it may have frozen a past day's legs): read the shown past days again. */
function refreshFrozenTravel() {
  FROZEN_TRAVEL.loaded = {};
  if (FROZEN_TRAVEL.inflight) { FROZEN_TRAVEL.inflight.then(() => ensureFrozenTravel()); return; }
  ensureFrozenTravel();
}
window.refreshFrozenTravel = refreshFrozenTravel;
window.ensureFrozenTravel = ensureFrozenTravel;
function travelAt(from, to, day, departMin) {
  // A past day: the frozen minutes, never live traffic.
  const frozen = _frozenMinutes(day, from, to);
  if (frozen != null) return { min: frozen, real: true, frozen: true };
  const plain = travelMinutes(from, to);
  const plainEntry = from && to ? ROUTE_CACHE.get(routeKey(from, to, 'driving')) : null;
  const plainReal = !!(plainEntry && isFresh(plainEntry) && plainEntry.source === 'routes-api');
  if (!(plain > 0)) return { min: plain, real: plainReal };
  const iso = _legDepartureIso(day, departMin);
  if (!iso) return { min: plain, real: plainReal };
  const entry = ROUTE_CACHE.get(routeKey(from, to, 'driving') + '|t' + _departureBucket(iso));
  if (isFresh(entry)) return { min: entry.durationMin, real: entry.source === 'routes-api' };
  // The departure is worked out from the plain minutes; while those are still
  // the suburb-table estimate, a timed request would price the wrong 15-min
  // bucket and be asked again once the real plain answer moves the leg (T-09).
  // Wait for it — and ask nothing mid-drag.
  if (plainReal && !TRAVEL_DRAG.active) fetchRoute(from, to, 'driving', { departureTime: iso }).then(scheduleOverlayRefresh).catch(() => {});
  return { min: plain, real: false };
}
function travelMinutesAt(from, to, day, departMin) { return travelAt(from, to, day, departMin).min; }

/* Pick the richest address string a given location object can offer for
   routing. Prefers full street address (when the session was booked with
   one) and falls back to suburb — the travel module's canonAddr() collapses
   both forms onto the same cache key, but the real Routes API call in
   production wants the fully-qualified string so it can resolve to the
   precise building rather than the suburb centroid. */
function locTravelKey(loc) {
  if (!loc) return null;
  return loc.address || loc.suburb || null;
}

/* Invalidate any ROUTE_CACHE entry involving a given address/suburb.
   Called from base-edit handlers so stale routes disappear immediately. */
function invalidateRouteCacheFor(addressOrSuburb) {
  if (!addressOrSuburb) { ROUTE_CACHE.clear(); DAY_SEGMENTS.clear(); return; }
  const needle = canonAddr(addressOrSuburb);
  if (!needle) return;
  for (const key of Array.from(ROUTE_CACHE.keys())) {
    if (key.includes(needle)) ROUTE_CACHE.delete(key);
  }
  DAY_SEGMENTS.clear();
}

/* Places API — used by the smart-gap recommender. Cached per anchor suburb.
   Falls back to the PLACES_NEAR mock when no API key is configured. */
async function fetchPlacesNear(anchorSuburb, types) {
  const key = `${canonAddr(anchorSuburb)}|${(types || []).join(',')}`;
  const cached = PLACES_CACHE.get(key);
  if (isFresh(cached)) return cached.places;
  let places;
  if (GOOGLE_MAPS_API_KEY) {
    try {
      const query = `${(types||['cafe']).join(' or ')} near ${anchorSuburb} WA`;
      const resp = await fetch('/api/maps/places', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ query, maxResultCount: 8 })
      });
      const json = await resp.json();
      places = (json.places || []).map(p => ({
        name: p.displayName && p.displayName.text || 'Unnamed',
        type: (p.primaryType || 'cafe').replace(/_/g, ' '),
        suburb: (p.formattedAddress || '').split(',').slice(-3, -2)[0] || anchorSuburb,
        rating: p.rating || 0,
        reviews: p.userRatingCount || 0,
        placeId: p.id,
        lat: p.location && p.location.latitude,
        lng: p.location && p.location.longitude
      }));
    } catch (e) { /* fall through to mock */ }
  }
  if (!places) places = (PLACES_NEAR[suburbRegion(anchorSuburb)] || []).map(p => ({ ...p }));
  PLACES_CACHE.set(key, { fetchedAt: Date.now(), places });
  return places;
}

function suburbRegion(suburb) {
  const m = {
    'Willetton':'central','Riverton':'south','Parkwood':'central','Leeming':'central',
    'Bateman':'central','Rossmoyne':'central','Shelley':'central','Bull Creek':'central','Canning Vale':'central',
    'Thornlie':'east','Gosnells':'east','Maddington':'east','Kelmscott':'east','Armadale':'east',
    'Atwell':'south','Success':'south','Cockburn':'south','Jandakot':'south',
    'Melville':'west','Applecross':'west','Palmyra':'west','Bicton':'west',
    'Perth':'central','Victoria Park':'central'
  };
  return m[suburb] || 'central';
}

/* ---------- Google Maps deep-link helper ---------- */
function mapsLink(origin, destination, mode) {
  // Uses the Maps "Directions" URL scheme — opens Maps app on phone, web on desktop
  const o = encodeURIComponent(origin || '');
  const d = encodeURIComponent(destination || '');
  const m = encodeURIComponent(mode || 'driving');
  return `https://www.google.com/maps/dir/?api=1&origin=${o}&destination=${d}&travelmode=${m}`;
}
function mapsSearchLink(query) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || '')}`;
}

/* ---------- Session helpers used by travel / gap engine ---------- */
function sessionsForDay(day) {
  // All-day items (holidays, leave, conferences) are not stops: as 00:00–23:59
  // they pushed the start leg to midnight and blocked every gap (21 Nov 2026
  // audit T-01). The server already leaves them out of a day's travel.
  return Object.values(SESSIONS)
    .filter(s => s.day === day && !s.cancelled && !s.allDay)
    .sort((a, b) => sessionStartMin(a) - sessionStartMin(b));
}

/* Where a session puts the therapist — LAST KNOWN PHYSICAL LOCATION model
   (4 Oct 2026). The calendar is a chronological record of the day:

     an event WITH an address   → the therapist is now at that address
     an event WITHOUT one       → the therapist has NOT moved

   so a location comes only from the event's own data — its address, or the
   suburb of a home visit Splose recorded — never from its type. Telehealth
   is not "at home", an MDT is not "online", admin is not "at the office":
   with no address each simply leaves the therapist where they were, and
   travel is routed between the physical stops either side
   (computeDayTravelSegments). kind 'none' / 'unknown' / 'remote' are the
   no-move kinds; isPhysicalLocation() is the test. */
const CLIENT_ROUTE_TYPES = new Set(['therapy', 'initial', 'assessment', 'mdt']);
/* An address string that names a call, not a place ("Microsoft Teams
   Meeting", "Zoom", "Phone call"). Outlook copies the meeting link's label
   into location, which used to be routed as if it were a street. */
const NON_PLACE_ADDRESS = /^\s*(microsoft\s+teams(\s+meeting)?|teams(\s+meeting|\s+call)?|zoom(\s+meeting)?|google\s+meet|webex|skype|online|virtual|remote|telehealth|phone(\s+call)?|by\s+phone|n\/?a|none|tbc|tbd)\b/i;
function isPlaceAddress(addr) {
  const a = String(addr || '').trim();
  if (!a || NON_PLACE_ADDRESS.test(a) || /^https?:\/\//i.test(a)) return false;
  return true;
}
/* ---------- Online = no travel, anywhere (owner, 6 Dec 2026) ----------
   Anything online is a stop-less block: no legs to or from it, and the day's
   route runs straight from the in-person stop before to the one after (or
   home) — on the calendar and in the invoice's travel alike (the server's
   twin: backend/billing/session-billing.js isOnline + day-route.js
   isStopless). Recognised by itself, not only by the Make online toggle:
     • marked Online (travel.online), a Teams meeting, a telehealth booking;
     • non-face-to-face work and reports booked in the portal (case noting,
       case management, resource preparation, emails, phone calls, FCA…).
   The address stays on the event, unused. Desk work the therapist chose to do
   "at home" still goes home (deskWorkPlan) — a drive they chose to make. */
const STOPLESS_BOOKING_GROUPS = new Set(['nf2f', 'report']);
function isOnlineSession(s) {
  if (!s) return false;
  if (s.travel && s.travel.online === true) return true;
  if (s.isTeams === true || s.type === 'teams_meeting') return true;
  const k = s.booking && s.booking.kind;
  if (k && /^telehealth/.test(String(k))) return true;
  return !!(s.booking && STOPLESS_BOOKING_GROUPS.has(s.booking.group));
}
window.isOnlineSession = isOnlineSession;
function sploseLocationForSession(s) {
  // 0) Online / stop-less: the therapist stays where they are (desk work chosen
  //    "at home" excepted — step 4 below).
  if (isOnlineSession(s) && !(isDeskWork(s) && deskWorkPlan(s).mode === 'home')) {
    return { source: 'online', address: null, suburb: null, label: 'Online — you stay where you are', region: 'remote', kind: 'remote' };
  }
  if (isOnlineSession(s)) {
    const b = deskWorkPlan(s).base;
    return {
      source: 'desk-home', address: b.addr || null, suburb: b.suburb || null,
      label: b.label || 'Home', region: b.region || (b.suburb ? suburbRegion(b.suburb) : 'central'),
      kind: 'desk'
    };
  }
  // 1) The event's own address: the therapist is there.
  if (s.address && isPlaceAddress(s.address)) {
    const sub = s.suburb ? stripSuburb(s.suburb) : addrSuburb(s.address);
    return {
      source: 'session.address',
      address: s.address,
      suburb: sub || null,
      label:  s.patient ? `${s.patient} · ${s.address}` : s.address,
      region: s.region || (sub ? suburbRegion(sub) : 'central'),
      kind:   s.patient ? 'visit' : 'session'
    };
  }
  // 2) Remote by the event's own data (Quick Add online mode, a Teams link).
  const isRemote = /^(teams|webinar|online)/i.test(s.suburb || '') || (s.address && !isPlaceAddress(s.address));
  if (isRemote) {
    return { source: 'remote', address: null, suburb: null, label: 'Remote / online', region: 'remote', kind: 'remote' };
  }
  // 3) A home visit Splose recorded by suburb only (no street yet).
  if (s.patient && s.suburb && !s.locationUnknown) {
    return {
      source: 'splose:/patients/' + (s.patientId || '?'),
      address: null,
      suburb: stripSuburb(s.suburb),
      label:  `${s.patient} (${stripSuburb(s.suburb)})`,
      region: s.region || suburbRegion(stripSuburb(s.suburb)),
      kind:   'visit'
    };
  }
  // 4) Desk work with no address of its own happens at the day's base (home)
  //    when there is time to get there, or when the therapist said so.
  if (isDeskWork(s)) {
    const plan = deskWorkPlan(s);
    if (plan.mode === 'home') {
      const b = plan.base;
      return {
        source: 'desk-home', address: b.addr || null, suburb: b.suburb || null,
        label: b.label || 'Home', region: b.region || (b.suburb ? suburbRegion(b.suburb) : 'central'),
        kind: 'desk'
      };
    }
  }
  // 5) No address: the therapist stays where they were. 'unknown' marks a
  //    client session whose place may be set later; 'none' is everything else.
  const clientish = s.locationUnknown || CLIENT_ROUTE_TYPES.has(s.type);
  return {
    source: 'no-address', address: null, suburb: null,
    label: clientish ? (s.patient ? s.patient + ' (no address)' : 'No address') : 'No address — location unchanged',
    region: s.region || 'central', kind: clientish ? 'unknown' : 'none'
  };
}
/* Does this location move the therapist? */
function isPhysicalLocation(loc) {
  return !!(loc && loc.kind !== 'none' && loc.kind !== 'unknown' && loc.kind !== 'remote' && locTravelKey(loc));
}
/* A session that is a stop on the day's route: a real appointment (not a
   travel block) with a physical location. */
function isPhysicalStop(s) {
  return !!s && !isTravelBlock(s) && isPhysicalLocation(sessionLocation(s));
}

/* An address saved on an event (detail panel, travel panel, undo) carries
   its own suburb: the suburb a booking was made with (the client's) used to
   stay behind, so the legs kept naming the old place until a reload
   (25 Nov 2026). Re-derive suburb / region from the new address. */
function refreshSessionPlace(s) {
  if (!s) return;
  const sub = s.address && isPlaceAddress(s.address) ? stripSuburb(addrSuburb(s.address) || '') : '';
  s.suburb = sub || null;
  if (sub) s.region = suburbRegion(sub) || s.region;
  if (s.address) s.locationUnknown = false;
  delete s.__loc;
}

function sessionLocation(s) {
  // Desk work is not cached: where it happens follows the day (its base, and
  // whether there is time to get there from the stop before). Nor is an
  // online block: Make online / Face to face flips it without a reload.
  if ((isDeskWork(s) && !(s.address && isPlaceAddress(s.address))) || isOnlineSession(s)) { delete s.__loc; return sploseLocationForSession(s); }
  // Cached per session so overlays don't re-compute each scroll.
  if (!s.__loc) s.__loc = sploseLocationForSession(s);
  return s.__loc;
}

/* ---------- Desk work (28 Oct 2026, Antony's rule) ----------
   A non-face-to-face block — resource preparation, case noting, a report,
   emails, admin — with no address of its own. It happens at the day's base
   (home) when there is time to get there from the stop before, so the drive
   home ends at it and the next client is reached from home. The therapist
   can say otherwise on the block (travel.desk):
     'home'  do it at home, whatever the time
     'here'  do it where I already am (no drive)
     null    automatic: home when the drive fits in the gap before it
   No base for the day → where they already are (nothing to drive to).
   Lunch and CPD are not desk work: lunch is eaten where you are, and a
   course is wherever it is held. */
const DESK_TYPES = new Set(['admin', 'casenote', 'report']);
function isDeskWork(s) {
  if (!s || isTravelBlock(s) || isDirectService(s)) return false;
  if (s.booking && (s.booking.group === 'nf2f' || s.booking.group === 'report')) return true;
  return DESK_TYPES.has(s.type);
}
/* Where a desk block happens: { mode: 'home'|'here', auto, base, homeAvailable,
   reason: 'chosen'|'default'|'nobase' }. Home only when chosen (19 Nov 2026). */
function deskWorkPlan(s) {
  const choice = s && s.travel && (s.travel.desk === 'home' || s.travel.desk === 'here') ? s.travel.desk : null;
  const base = s && s.day ? dayAnchorBase(s.day) : null;
  const baseKey = base && !base.unset && !base.remote ? (base.addr || base.suburb) : null;
  if (!baseKey) return { mode: 'here', auto: !choice, base: null, homeAvailable: false, reason: 'nobase' };
  if (choice) return { mode: choice, auto: false, base, homeAvailable: true, reason: 'chosen' };
  // Nothing chosen → where the therapist already is (19 Nov 2026, owner's
  // call): the portal no longer sends desk work home on its own — an
  // "Unsure" report grew a drive home and back. "Do it at home" is a choice.
  return { mode: 'here', auto: true, base, homeAvailable: true, reason: 'default' };
}
/* ---------- Not driving this (29 Oct 2026) ----------
   A travel leg is worked out from the day, not saved, so "delete" means
   something that can be kept: the therapist is not driving this one (a lift,
   already there). It is stored on the appointment the leg belongs to, on its
   side — travel.noDriveBefore / noDriveAfter — so a via-home gap can drop
   one of its two drives. */
function _noDriveField(side) { return side === 'before' ? 'noDriveBefore' : side === 'after' ? 'noDriveAfter' : null; }
function legIsNotDriven(seg) {
  if (!seg || seg.kind === 'gap' || !seg.ownerSessionId || !window.SESSIONS) return false;
  const owner = window.SESSIONS[seg.ownerSessionId], f = _noDriveField(seg.ownerSide);
  return !!(owner && f && owner.travel && owner.travel[f] === true);
}
async function setLegNotDriven(seg, notDriven) {
  const s = seg && window.SESSIONS && window.SESSIONS[seg.ownerSessionId];
  const f = seg && _noDriveField(seg.ownerSide);
  if (!s || !s.dbId || !f) { showToast('Not saved', 'This drive has no saved appointment behind it yet.', 'warn'); return false; }
  const prev = Object.assign({}, s.travel || {});
  const next = Object.assign({}, prev);
  if (notDriven) next[f] = true; else delete next[f];
  s.travel = next;
  if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
  try {
    const body = {}; body[f] = notDriven ? true : null;
    const r = await fetch('/api/events/' + encodeURIComponent(s.dbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || ('HTTP ' + r.status));
    registerTravelUndo(s, prev, notDriven ? 'Not driving this' : 'Drive this after all');
    return true;
  } catch (e) {
    s.travel = prev;
    if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
    showToast('Could not change this drive', e.message, 'warn');
    return false;
  }
}
/* Right-click on a travel leg: the calendar's own context menu, travel items. */
/* Invoicing split screen (9 Dec 2026): the client sessions a drive is billed
   with, for right-click → Open invoice. The day's travel is billed per client on
   that client's invoice (billing/travel-billing.js), and a drive counts for a
   client when one end is their session — so the drive into a client (start /
   between) opens theirs first, then the client it left (between / end). One
   entry per client; travel blocks, cancelled and non-client blocks never bill
   a drive. Pure: SESSIONS is passed in. */
function _legInvoiceTargets(seg, sessions) {
  if (!seg || !sessions) return [];
  const isClient = s => !!s && !!s.dbId && !!(s.patientId || s.clientId) && !s.cancelled && !isTravelBlock(s);
  const out = [], seen = new Set();
  [seg.toSessionId, seg.fromSessionId].forEach(id => {
    const s = id != null ? sessions[id] : null;
    if (!isClient(s)) return;
    const key = String(s.patientId || s.clientId);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ sessionId: id, name: _legClientName(s.patientName || s.clientName || s.title) || 'client' });
  });
  return out;
}

function showTravelLegMenu(x, y, seg) {
  if (typeof closeCalContextMenu === 'function') closeCalContextMenu();
  const owner = seg.ownerSessionId && window.SESSIONS ? window.SESSIONS[seg.ownerSessionId] : null;
  const menu = document.createElement('div');
  menu.className = 'cal-ctx-menu';
  menu.id = 'cal-ctx-menu-active';
  const item = (label, fn, danger) => {
    const it = document.createElement('div');
    it.className = 'cal-ctx-menu-item';
    if (danger) it.style.color = 'var(--danger,#c2412e)';
    it.textContent = label;
    it.addEventListener('click', (e) => { e.stopPropagation(); menu.remove(); fn(); });
    menu.appendChild(it);
  };
  item('Travel details', () => openTravelPanel(seg));
  // Split screen only: the invoice this drive is billed on. A left click keeps
  // opening the travel details (owner, 9 Dec 2026).
  if (window.InvoicingSplit && window.InvoicingSplit.active()) {
    const targets = _legInvoiceTargets(seg, window.SESSIONS);
    if (!targets.length) item('Open invoice', () => showToast('Not on an invoice', 'This drive does not join a client session, so it is not billed.', 'warn'));
    targets.forEach(t => item(targets.length > 1 ? 'Open invoice — ' + t.name : 'Open invoice',
      () => window.InvoicingSplit.onEventClick(t.sessionId, { travel: true })));
  }
  if (owner && owner.dbId) {
    if (seg.skipped) item('Drive this after all', () => setLegNotDriven(seg, false));
    else item('Not driving this — remove the drive', () => setLegNotDriven(seg, true), true);
  }
  document.body.appendChild(menu);
  menu.style.left = x + 'px'; menu.style.top = y + 'px';
  const r = menu.getBoundingClientRect ? menu.getBoundingClientRect() : null;
  if (r && r.right > window.innerWidth) menu.style.left = (x - r.width) + 'px';
  if (r && r.bottom > window.innerHeight) menu.style.top = (y - r.height) + 'px';
  setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }), 0);
}

/* Save where a desk block happens. mode: 'home' | 'here' | null (automatic). */
async function setDeskWorkPlace(sessionId, mode) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s || !s.dbId) { showToast('Not saved', 'This block has no saved appointment behind it yet.', 'warn'); return false; }
  const prev = Object.assign({}, s.travel || {});
  const next = Object.assign({}, prev);
  if (mode) next.desk = mode; else delete next.desk;
  s.travel = next;
  if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
  try {
    const r = await fetch('/api/events/' + encodeURIComponent(s.dbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ desk: mode || null }),
    });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || ('HTTP ' + r.status));
    registerTravelUndo(s, prev, mode === 'home' ? 'Do it at home' : mode === 'here' ? 'Do it here' : 'Where desk work happens');
    return true;
  } catch (e) {
    s.travel = prev;
    if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
    showToast('Could not change where this happens', e.message, 'warn');
    return false;
  }
}
function stripSuburb(s) {
  // "Willetton 6155" → "Willetton"; keeps bare names untouched.
  return (s || '').replace(/\s*\d{4}$/, '').trim();
}

/* The day-anchor base is the location the therapist starts/ends the day at —
   determined by the Mon–Fri work-location dropdown in My Profile. */
/* The work-location object for the week the CALENDAR is showing. The profile
   editor keeps its own cursor (WL_CURRENT_MONDAY); reading that from the
   calendar meant a base edit or a day change showed up on the wrong week, or
   not at all, until the two cursors happened to agree (7 Sep 2026). */
function calendarWeekLocations() {
  const key = calendarWeekKey();
  if (key && typeof WORK_LOCATION !== 'undefined') return WORK_LOCATION[key] || (WORK_LOCATION[key] = {});
  return {};
}
/* The WORK_LOCATION key of that week; the profile editor's week when the
   calendar has not set one yet (wlThisWeek's key). */
function calendarWeekKey() {
  try {
    const mon = window.__currentWeekMonday;
    if (mon && typeof weekKeyFor === 'function') {
      return weekKeyFor(new Date(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate()));
    }
  } catch (e) { /* fall through */ }
  return (typeof wlCurrentKey === 'function') ? wlCurrentKey() : null;
}
function dayAnchorBase(day) {
  const weekObj = calendarWeekLocations();
  const locKey = weekObj && weekObj[day];
  // Only a base the therapist actually chose for this day anchors travel. The
  // office is "coming soon" (no real office yet) and never counts. With no
  // base there is no start/end leg — no guessing from another base
  // (27 Sep 2026: "Start 19 min · Como" came from an unset week).
  const base = (locKey && locKey !== 'leave' && locKey !== 'unset' && locKey !== 'office') ? getBase(locKey) : null;
  if (base && (base.addr || base.suburb || base.kind === 'remote')) {
    return {
      suburb: base.suburb || null,
      label:  base.label  || 'Base',
      addr:   base.addr   || null,
      region: base.region || suburbRegion(base.suburb) || 'central',
      remote: base.kind === 'remote'
    };
  }
  return { suburb: null, label: 'Work location not set', addr: null, region: 'central', remote: false, unset: true };
}

/* Is this day ready to book? 'set' | 'unset' | 'leave' — the booking gate. */
function dayWorkLocationStatus(day) {
  const locKey = (calendarWeekLocations() || {})[day];
  if (locKey === 'leave') return 'leave';
  return dayAnchorBase(day).unset ? 'unset' : 'set';
}

/* ---------- Normalized travel-segment store ----------
   Every consumer that wants to reason about travel on a day (overlays,
   totals, future route optimiser) reads DAY_SEGMENTS[day] instead of
   duplicating the pair-walking logic. A segment is self-describing:

   TravelSegment = {
     day: 'mon'|'tue'|...,
     kind: 'start' | 'between' | 'end' | 'gap',
     fromLoc: { suburb, label, region },
     toLoc:   { suburb, label, region },
     startMin, endMin,                       // minutes from midnight
     travelMin,                              // route duration (cached or estimate)
     freeMin,                                // minutes of slack inside the window (gap/between only)
     fromSessionId, toSessionId,             // nullable at edges
     anchorBaseId,                           // set on 'start' and 'end'
     cacheKey                                // route cache key for debugging
   }
*/
const DAY_SEGMENTS = new Map();

/* ─── isTravelBlock ────────────────────────────────────────────────────────
   Returns true if a session object represents an Outlook or app-created
   travel block rather than a client appointment.                           */
function isTravelBlock(s) {
  if (!s) return false;
  if (s.type === 'travel') return true;
  var title = (s.title || '').toLowerCase();
  var TRAVEL_KW = ['travel to', 'travel from', 'drive to', 'drive from', 'driving to',
                   'driving from', 'transit', 'commute', 'journey'];
  if (TRAVEL_KW.some(function(kw) { return title.includes(kw); })) return true;
  // Outlook category-based detection
  if (s.categories && Array.isArray(s.categories)) {
    var cats = s.categories.map(function(c) { return (c || '').toLowerCase(); });
    if (cats.some(function(c) { return c.includes('travel') || c.includes('drive'); })) return true;
  }
  return false;
}

/* ---------- Per-session travel answers (before / after) ----------
   A client session can say where the therapist is coming from and where they
   go next. The answers live on the event (custom_metadata.travel) and travel
   with it; absent means "the day's base". Between-session legs always chain
   in time order, so only the first session's `before` and the last session's
   `after` are read — a stop added after a session simply becomes the next
   session, and the old `after` passes to it (see applyTravelChainAfterBooking).
   Shape: { kind: 'base', id } | { kind: 'address', address, suburb, label }. */
function sessionTravelOverride(s, side) {
  const t = s && s.travel;
  const v = t && t[side];
  return (v && typeof v === 'object' && v.kind) ? v : null;
}
/* An answer that may be handed on to another session (chain inheritance):
   a before/after answered in "Blocks to review" belongs to that block alone —
   between two stops it means a trip home / a stop, so passing it on would
   change another gap (19 Nov 2026). */
function inheritableAfter(s) {
  const v = sessionTravelOverride(s, 'after');
  return v && v.source !== 'block_review' ? v : null;
}
function resolveTravelPoint(spec, day) {
  if (!spec) return null;
  // "Return Home" (purpose 'home') means the day's home, whichever it is now:
  // changing the day's base in the header moves the drive home with it — it
  // used to keep driving to the base picked when the answer was saved
  // (11 Oct 2026). Only with no base for the day does the saved one stand.
  if (spec.purpose === 'home' && day && typeof dayAnchorBase === 'function') {
    const b = dayAnchorBase(day);
    if (b && !b.unset && (b.addr || b.suburb || b.remote)) {
      return { suburb: b.suburb || null, label: b.label || 'Home', addr: b.addr || null,
               region: b.region || suburbRegion(b.suburb) || 'central', remote: !!b.remote, baseId: (calendarWeekLocations() || {})[day] || null };
    }
  }
  if (spec.kind === 'base') {
    const b = (typeof getBase === 'function') ? getBase(spec.id) : null;
    if (!b) return null;
    return { suburb: b.suburb || null, label: b.label || 'Base', addr: b.addr || null,
             region: b.region || suburbRegion(b.suburb) || 'central', remote: b.kind === 'remote', baseId: spec.id };
  }
  if (spec.kind === 'address') {
    const addr = String(spec.address || '').trim();
    if (!addr) return null;
    const suburb = spec.suburb || (typeof addrSuburb === 'function' ? addrSuburb(addr) : null) || addr;
    return { suburb, label: spec.label || suburb, addr, region: suburbRegion(suburb) || 'central', remote: false, baseId: null };
  }
  return null;
}
function describeTravelPoint(spec, day) {
  const p = resolveTravelPoint(spec, day);
  if (p) return p.label + (p.suburb && p.suburb !== p.label ? ' · ' + p.suburb : '');
  const b = dayAnchorBase(day);
  return (b.label || 'Base') + (b.suburb && b.suburb !== b.label ? ' · ' + b.suburb : '') + ' (day default)';
}
/* Persist an answer on the event and redraw. side: 'before' | 'after'. spec null = back to default. */
async function setTravelOverride(sessionId, side, spec) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s || !s.dbId) { showToast('Not saved', 'This block has no saved appointment behind it yet.', 'warn'); return false; }
  const prev = Object.assign({}, s.travel || {});
  const next = Object.assign({}, prev);
  if (spec) next[side] = spec; else delete next[side];
  try {
    const r = await fetch('/api/events/' + encodeURIComponent(s.dbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ before: next.before || null, after: next.after || null }),
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); showToast('Could not save travel plan', j.error || ('HTTP ' + r.status), 'warn'); return false; }
  } catch (e) { showToast('Could not save travel plan', e.message, 'warn'); return false; }
  s.travel = next;
  if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
  registerTravelUndo(s, prev, side === 'before' ? 'Where travel starts' : 'Where travel ends');
  return true;
}

/* ---------- Cmd+Z for travel (6 Oct 2026) ----------
   Every travel click — a leg dragged or nudged, a where-from / where-to
   answer, go direct / go home — is one undo step (OpalUndo merges whatever
   the same click also changed). The inverse writes the event's whole
   previous travel plan back in one PATCH: the route replaces exactly the
   fields it is sent, so it does not matter which one the click moved. */
function registerTravelUndo(s, prev, label) {
  if (!window.OpalUndo || !s || !s.dbId) return;
  const dbId = s.dbId, id = s.id;
  const was = Object.assign({}, prev || {});
  window.OpalUndo.register({ group: 'calendar', label: label, undo: async () => {
    const r = await fetch('/api/events/' + encodeURIComponent(dbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        before: was.before || null, after: was.after || null, next: was.next || null,
        beforeOffsetMin: was.beforeOffsetMin == null ? null : was.beforeOffsetMin,
        afterOffsetMin:  was.afterOffsetMin  == null ? null : was.afterOffsetMin,
        // Every answer the travel PATCH stores, or an undo leaves it behind.
        desk: was.desk || null,
        noDriveBefore: was.noDriveBefore === true ? true : null,
        noDriveAfter:  was.noDriveAfter  === true ? true : null,
        online: was.online === true ? true : null,
      }),
    });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || ('HTTP ' + r.status));
    // A calendar reload re-keys tiles, so find the block by its saved id.
    const cur = _sessionByDbId(dbId) || (window.SESSIONS && window.SESSIONS[id]);
    if (cur) { cur.travel = was; if (typeof refreshDayOverlays === 'function') refreshDayOverlays(cur.day); }
  } });
}

/* An address save's undo puts the previous address back the same way it was
   saved. A block that had no address cannot be blanked from here (the
   location route needs one), so that undo says so instead of skipping. */
function captureSessionAddress(s) {
  if (!s) return null;
  return { id: s.id, dbId: s.dbId || null, sploseId: s.sploseId || null, address: s.address || '',
           lat: s.lat || null, lng: s.lng || null, location: s.location, addressSource: s.addressSource,
           locationObj: s.locationObj, suburb: s.suburb || null, region: s.region || null,
           locationUnknown: !!s.locationUnknown };
}
function registerSessionAddressUndo(s, was) {
  if (!window.OpalUndo || !s || !was) return;
  window.OpalUndo.register({ group: 'calendar', label: 'Location change — ' + (s.patient || s.title || 'session'), undo: async () => {
    if (!was.address) throw new Error('it had no address before');
    const cur = (was.dbId && _sessionByDbId(was.dbId)) || (window.SESSIONS && window.SESSIONS[was.id]);
    if (!cur) throw new Error('that block is no longer on the calendar');
    if (cur.dbId) {
      const r = await fetch('/api/outlook/events/' + encodeURIComponent(cur.dbId) + '/location', {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location: was.address, lat: was.lat, lng: was.lng }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || ('HTTP ' + r.status));
    }
    const replaced = cur.address;
    cur.address = was.address; cur.lat = was.lat; cur.lng = was.lng;
    cur.location = was.location; cur.addressSource = was.addressSource; cur.locationObj = was.locationObj;
    cur.suburb = was.suburb; cur.region = was.region; cur.locationUnknown = was.locationUnknown;
    delete cur.__loc;
    invalidateRouteCacheFor(replaced); invalidateRouteCacheFor(was.address);
    try {
      const key = cur.sploseId ? 'manual_addr_splose_' + cur.sploseId : (cur.dbId ? 'manual_addr_db_' + cur.dbId : null);
      if (key) localStorage.setItem(key, JSON.stringify({ formattedAddress: was.address, lat: was.lat, lng: was.lng, savedAt: new Date().toISOString() }));
    } catch (e) { /* storage unavailable */ }
    if (cur.element) {
      const ok = (typeof isValidRoutingLocation === 'function' ? isValidRoutingLocation(was.address) : true) || !!(was.lat && was.lng);
      cur.element.classList.toggle('has-addr', ok);
      cur.element.classList.toggle('missing-addr', !ok && (typeof sessionNeedsFullAddress === 'function' ? sessionNeedsFullAddress(cur) : false));
    }
    if (typeof refreshDayOverlays === 'function') refreshDayOverlays(cur.day);
  } });
}

/* Ask once for the day's base when a booking lands on a day that has none
   (owner's call, 7 Sep 2026: ask, don't silently assume the office). */
/* The booking gate: resolves the day's base key once one is set, or null —
   and a null means do NOT book. A day with no real base (blank, or the
   "coming soon" office) must be given one first, here or in My Profile. */
function ensureDayBase(day, afterLoad) {
  // "Not set" is only true once the saved week has arrived (6 Oct 2026).
  if (!afterLoad && typeof window.workScheduleReady === 'function' &&
      !(window.workScheduleLoaded && window.workScheduleLoaded())) {
    return window.workScheduleReady().then(() => ensureDayBase(day, true));
  }
  try {
    const wk = calendarWeekLocations();
    if (!wk) return Promise.resolve(null);
    const status = dayWorkLocationStatus(day);
    if (status !== 'unset') return Promise.resolve(wk[day]);
    if (typeof rebuildLocationCatalogue === 'function') rebuildLocationCatalogue();
    const opts = Object.keys(typeof LOCATIONS !== 'undefined' ? LOCATIONS : {})
      .filter(k => k !== 'leave' && k !== 'unset' && !LOCATIONS[k].comingSoon)
      .filter(k => { const b = getBase(k); return b && (b.addr || b.suburb || b.kind === 'remote'); })
      .map(k => ({ key: k, label: LOCATIONS[k].label || k }));
    opts.push({ key: '__setup', label: 'Set up work locations for this week →' });
    const dayName = ({ mon:'Monday', tue:'Tuesday', wed:'Wednesday', thu:'Thursday', fri:'Friday', sat:'Saturday', sun:'Sunday' })[day] || day;
    return travelChooser('Where are you working on ' + dayName + '?',
      'Set this before booking — travel to the first session and back from the last one is worked out from it.', opts)
      .then(key => {
        if (key === '__setup') { openWorkLocationsForCalendarWeek(); return null; }
        if (key) {
          // Write to the calendar's week (not the profile editor's cursor) and save.
          wk[day] = key;
          if (typeof renderWorkLocationEditor === 'function') renderWorkLocationEditor();
          if (typeof debouncedSaveWorkSchedule === 'function') debouncedSaveWorkSchedule();
          refreshAllOverlays();
        }
        return key;
      });
  } catch (e) { return Promise.resolve(null); }
}

/* My Profile › Work locations, on the week the calendar is showing. */
function openWorkLocationsForCalendarWeek() {
  const mon = window.__currentWeekMonday;
  if (typeof closeBookingPanel === 'function') closeBookingPanel(false);
  // Closing the panel rewrites the hash; switch tab after the router has run.
  setTimeout(() => {
    if (typeof switchTab === 'function') switchTab('profile');
    if (mon && typeof WL_CURRENT_MONDAY !== 'undefined') {
      WL_CURRENT_MONDAY = new Date(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate());
    }
    if (typeof renderWorkLocationEditor === 'function') renderWorkLocationEditor();
    if (typeof pfOpenArea === 'function') pfOpenArea('pf-location');
  }, 40);
}

/* A small themed chooser (dialog.css look) — resolves the chosen key or null. */
function travelChooser(title, message, options) {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'pd-backdrop';
    const esc = (v) => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
    el.innerHTML = '<section class="pd-dialog" role="dialog" aria-modal="true" aria-labelledby="tc-title">' +
      '<div class="pd-head"><h2 class="pd-title" id="tc-title">' + esc(title) + '</h2></div>' +
      '<div class="pd-body"><p>' + esc(message) + '</p><div class="tc-opts">' +
        options.map(o => '<button type="button" class="pd-btn tc-opt" data-key="' + esc(o.key) + '" style="display:block;width:100%;text-align:left;margin:6px 0;">' + esc(o.label) + '</button>').join('') +
      '</div></div>' +
      '<div class="pd-foot"><button type="button" class="pd-btn" data-key="">Not now</button></div></section>';
    document.body.appendChild(el); document.body.classList.add('pd-open');
    let done = false;
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } };
    const finish = (k) => {
      if (done) return; done = true;
      document.removeEventListener('keydown', onKey, true);
      el.remove(); document.body.classList.remove('pd-open'); resolve(k || null);
    };
    el.querySelectorAll('[data-key]').forEach(b => b.addEventListener('click', () => finish(b.getAttribute('data-key'))));
    el.addEventListener('mousedown', e => { if (e.target === el) finish(null); });
    document.addEventListener('keydown', onKey, true);
    const first = el.querySelector('.tc-opt'); if (first) first.focus();
  });
}

/* ---------- After a delete: re-plan the travel either side (6 Oct 2026) ----------
   Deleting a stop joins the stops either side into one new gap. What the
   earlier one had chosen for its way onward (Direct / Home, a moved return
   leg) belonged to the gap to the deleted stop, so it is cleared — it once
   left "direct" pointing at a same-address session later that day, which drew
   no travel at all. Then one small popup puts the plan back in place:
     both neighbours → Direct or Via home (or the earlier one's saved place)
     only the earlier → it now ends the day: keep the drive, or change it
     only the later  → it now starts the day: keep the drive, or change it
   The clearing joins the delete's own Cmd+Z step; the choice is its own. */
function travelNeighboursOf(id) {
  const s = window.SESSIONS && window.SESSIONS[id];
  if (!s || isTravelBlock(s) || !isPhysicalStop(s)) return null;
  const stops = sessionsForDay(s.day).filter(x => x !== s && !isTravelBlock(x) && isPhysicalStop(x));
  const start = sessionStartMin(s);
  const before = stops.filter(x => sessionStartMin(x) < start);
  const after = stops.filter(x => sessionStartMin(x) >= start);
  return { day: s.day, label: _stopName(s) || s.title || 'the deleted session',
           prevId: before.length ? before[before.length - 1].id : null, nextId: after.length ? after[0].id : null };
}
async function travelReplanAfterDelete(ctx) {
  if (!ctx || !window.SESSIONS) return null;
  const prev = ctx.prevId ? window.SESSIONS[ctx.prevId] : null;
  const next = ctx.nextId ? window.SESSIONS[ctx.nextId] : null;
  if (!prev && !next) return null;
  // 1. Forget what belonged to the old gaps.
  if (prev && prev.dbId && prev.travel && (prev.travel.next || prev.travel.afterOffsetMin != null)) await setBetweenTravel(prev.id, null);
  if (next && next.dbId && next.travel && next.travel.beforeOffsetMin != null) await setTravelTiming(next.id, 'before', null);
  // 2. Ask for the new plan.
  const at = (x) => _stopName(x) + ' ' + _tpFmtTime(x.startH, x.startM || 0);
  const dayName = ({ mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' })[ctx.day] || ctx.day;
  const title = 'Travel after removing ' + ctx.label;
  if (prev && next && prev.dbId) {
    const plan = betweenTravelPlan(prev, next, dayAnchorBase(ctx.day));
    const fromKey = locTravelKey(sessionLocation(prev)), toKey = locTravelKey(sessionLocation(next));
    const direct = fromKey && toKey && canonAddr(fromKey) !== canonAddr(toKey) ? travelMinutes(fromKey, toKey) : 0;
    const base = dayAnchorBase(ctx.day), baseKey = base && !base.unset && !base.remote ? (base.addr || base.suburb) : null;
    const tag = (mode) => plan.mode === mode ? ' (suggested)' : '';
    const opts = [{ key: 'direct', label: 'Go direct to ' + _stopName(next) + (direct ? ' · ' + direct + ' min' : ' · same place, no drive') + tag('direct') }];
    if (plan.homeAvailable && baseKey) opts.push({ key: 'home', label: 'Go home in between · ' + travelMinutes(fromKey, baseKey) + ' min home, ' + travelMinutes(baseKey, toKey) + ' min out' + tag('home') });
    if (plan.placeAvailable) opts.push({ key: 'place', label: 'Go to ' + (plan.placeLabel || 'the saved place') + ' in between' + tag('elsewhere') });
    const key = await travelChooser(title, at(prev) + ' and ' + at(next) + ' are now back to back. How do you travel between them?', opts);
    if (key === 'direct' || key === 'home') await setBetweenTravel(prev.id, key);
    return key;
  }
  const lone = prev || next, side = prev ? 'end' : 'start';
  const seg = computeDayTravelSegments(ctx.day).find(x => x.kind === side && (side === 'end' ? x.fromSessionId === lone.id : x.toSessionId === lone.id));
  if (!seg) return null;   // no drive to keep or change (no base, or the same place)
  const where = side === 'end' ? (seg.toLoc.label || seg.toLoc.suburb || 'home') : (seg.fromLoc.label || seg.fromLoc.suburb || 'home');
  const key = await travelChooser(title,
    side === 'end' ? at(lone) + ' is now the last stop on ' + dayName + '. The day ends with the drive to ' + where + ' (' + seg.travelMin + ' min).'
                   : at(lone) + ' is now the first stop on ' + dayName + '. The day starts with the drive from ' + where + ' (' + seg.travelMin + ' min).',
    [{ key: 'keep', label: 'Keep that' }, { key: 'change', label: side === 'end' ? 'Change where the day ends →' : 'Change where the day starts →' }]);
  if (key === 'change') {
    // The delete re-rendered the calendar while the question was open, and
    // tiles come back under new ids: find the stop again by its saved event,
    // or the panel opens without the session (no "After this session, go
    // to", nothing to amend — 11 Oct 2026).
    const now = (lone.dbId && _sessionByDbId(lone.dbId)) || (window.SESSIONS && window.SESSIONS[lone.id]) || lone;
    const fresh = computeDayTravelSegments(now.day).find(x => x.kind === side && (side === 'end' ? x.fromSessionId === now.id : x.toSessionId === now.id));
    openTravelPanel(fresh || seg);
  }
  return key;
}

/* "Add a stop": open Smart Booking for a client straight after a session, at
   the earliest start the travel allows, carrying the travelling-from context. */
function addStopAfterSession(sessionId, patientId) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  const p = (window.PATIENTS || []).find(x => String(x.id) === String(patientId));
  if (!s || !p) return;
  const fromLoc = sessionLocation(s);
  const fromKey = locTravelKey(fromLoc);
  const toKey   = p.address || p.suburb;
  const travel  = (fromKey && toKey && fromKey !== toKey) ? travelMinutes(fromKey, toKey) : 0;
  const endMin  = sessionEndMin(s);
  const earliest = endMin + travel;   // exact minute, no 15-minute rounding (19 Nov 2026)
  const dur = 60, finish = earliest + dur;
  const ctx = { sessionId: s.id, dbId: s.dbId || null, label: (s.patient || s.title || 'the previous session'), suburb: fromLoc.suburb || '', travelMin: travel, patientId: p.id };
  if (typeof closeTravelPanel === 'function') closeTravelPanel();
  if (typeof openBookingPanel !== 'function') return;
  openBookingPanel({ day: s.day, date: (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES[s.day] : null,
                     startH: Math.floor(earliest / 60), startM: earliest % 60, endH: Math.floor(finish / 60), endM: finish % 60, travelFrom: ctx });
  // openBookingPanel resets the wizard; select the client and stamp the context afterwards.
  setTimeout(() => {
    if (typeof BOOKING_STATE !== 'undefined') BOOKING_STATE.travelFrom = ctx;
    // The client is the one just picked; the booking type is the therapist's
    // choice — none is pre-selected. Show the client list with them chosen.
    if (typeof selectBookingCat === 'function') selectBookingCat('client');
    const card = document.querySelector('.patient-card[data-patient-id="' + String(p.id).replace(/"/g, '') + '"]');
    if (card) card.click();
    const strip = document.getElementById('bsp-prefill-strip'), text = document.getElementById('bsp-prefill-text');
    if (strip && text) {
      strip.style.display = '';
      text.textContent += ' · travelling from ' + ctx.label + (ctx.suburb ? ', ' + ctx.suburb : '') + (travel ? ' · ' + travel + ' min' : '');
    }
  }, 60);
}

/* ---------- Chain maintenance (concept §4) ----------
   Insert: a session that becomes the LAST of its day inherits the previous
   last session's `after` (where the day was going to end), unless it has one.
   Delete: when the last session goes, its `after` passes back to the session
   that is now last (if that one has none of its own).
   Move: a session dragged to the end of a day inherits the same way. */

/* Before a booking is saved: what the new session should inherit, if its slot
   lands after everything else on that day. Returns a spec or null. */
function travelInheritSpecFor(day, startMin) {
  const sessions = sessionsForDay(day);
  if (!sessions.length) return null;
  const last = sessions[sessions.length - 1];
  if (startMin < sessionEndMin(last)) return null;      // not going to be the last
  return inheritableAfter(last);
}

/* After a booking is saved: write the inherited `after` onto the new event. */
async function travelChainInherit(newDbId, spec) {
  if (!newDbId || !spec) return;
  try {
    await fetch('/api/events/' + encodeURIComponent(newDbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ before: null, after: spec }),
    });
  } catch (e) { /* best effort — the default is the same base most days */ }
}

/* Before a delete: if the doomed session is last on its day and carries an
   `after`, hand it to the session that becomes last (only if that one has no
   answer of its own). Returns { sessionId, spec } to apply, or null. */
function travelGapClosingFor(sessionId) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s) return null;
  const spec = inheritableAfter(s);
  if (!spec) return null;
  const sessions = sessionsForDay(s.day);
  const idx = sessions.findIndex(x => x.id === sessionId);
  if (idx !== sessions.length - 1 || idx < 1) return null;
  const pred = sessions[idx - 1];
  if (!pred.dbId || sessionTravelOverride(pred, 'after')) return null;
  return { sessionId: pred.id, spec };
}

/* After a move: if the moved session is now last on its day with no `after`
   of its own, take over the one the previous last session held. */
function travelChainAfterMove(sessionId) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s || !s.dbId || sessionTravelOverride(s, 'after')) return;
  const sessions = sessionsForDay(s.day);
  if (!sessions.length || sessions[sessions.length - 1].id !== sessionId || sessions.length < 2) return;
  const prevLast = sessions[sessions.length - 2];
  const spec = inheritableAfter(prevLast);
  if (spec) setTravelOverride(sessionId, 'after', spec);
}

/* ---------- Route-aware Smart Booking (2 Oct 2026) ----------
   The next appointment and the drive into it are ONE unit: given where the
   clinician finishes the previous stop, the system works out the earliest
   realistic start and keeps the proposed appointment there as the client,
   location, day, duration or previous stop change. The clinician can still
   move it LATER; earlier than the drive allows is clamped with a warning.

   Three numbers, kept apart on purpose:
     route minutes   what Google says the drive takes (never invented — a
                     failed lookup is an error state, not an estimate)
     buffer minutes  an operational allowance, SMART_ROUTE_CONFIG / settings
     booking grid    appointment starts snap UP to the next 15-minute slot;
                     the travel block itself shows the real duration.

   Nothing here writes a record: the proposed travel and appointment are
   previews until Create appointment. */
// slotMin 1 (19 Nov 2026): no booking grid — the earliest start is the exact
// minute the previous stop ends plus the drive (4:50 + no drive = 4:50, not 5:00).
var SMART_ROUTE_CONFIG = { slotMin: 1, defaultBufferMin: 0, maxBufferMin: 60, debounceMs: 300 };

/* Operational buffer added to every routed leg. APP_SETTINGS.travelBufferMin
   overrides the default when it is a whole number of minutes in range. */
function routeBufferMin() {
  const s = (typeof window !== 'undefined' && window.APP_SETTINGS) || {};
  const v = Number(s.travelBufferMin);
  if (s.travelBufferMin != null && s.travelBufferMin !== '' && Number.isFinite(v) && v >= 0 && v <= SMART_ROUTE_CONFIG.maxBufferMin) return Math.round(v);
  return SMART_ROUTE_CONFIG.defaultBufferMin;
}
function ceilToSlot(min, slot) { const g = slot || SMART_ROUTE_CONFIG.slotMin; return Math.ceil(min / g) * g; }
function snapToSlot(min, slot) { const g = slot || SMART_ROUTE_CONFIG.slotMin; return Math.round(min / g) * g; }

/* PURE — where can the next appointment start?
   in:  prevEndMin, travelMin, bufferMin, durationMin, desiredStartMin (null =
        "earliest"), busy [{ id, startMin, endMin, label }] (confirmed blocks,
        the previous stop excluded), dayEndMin, slotMin
   out: { earliestStartMin, startMin, endMin, travelStartMin, travelEndMin,
          clampedFromMin, movedForConflicts: [busy…], conflicts: [busy…] (at a
          manual start), fits } — duration is never changed. */
function planNextStop(input) {
  const i = input || {};
  const slot = i.slotMin || SMART_ROUTE_CONFIG.slotMin;
  const prevEnd = Number(i.prevEndMin) || 0;
  const travel = Math.max(0, Math.round(Number(i.travelMin) || 0));
  const buffer = Math.max(0, Math.round(Number(i.bufferMin) || 0));
  const dur = Math.max(slot, Math.round(Number(i.durationMin) || 60));
  const dayEnd = i.dayEndMin != null ? i.dayEndMin : 24 * 60;
  const busy = (i.busy || []).filter(b => b && b.endMin > prevEnd).slice().sort((a, b) => a.startMin - b.startMin);
  const earliest = ceilToSlot(prevEnd + travel + buffer, slot);
  const overlapping = (s) => busy.filter(b => b.startMin < s + dur && b.endMin > s);
  const out = {
    earliestStartMin: earliest, travelStartMin: prevEnd, travelEndMin: prevEnd + travel,
    travelMin: travel, bufferMin: buffer, durationMin: dur,
    clampedFromMin: null, movedForConflicts: [], conflicts: [], fits: true,
  };
  let start;
  if (i.desiredStartMin != null && Number.isFinite(Number(i.desiredStartMin))) {
    const want = snapToSlot(Number(i.desiredStartMin), slot);
    if (want < earliest) { out.clampedFromMin = want; start = earliest; }
    else start = want;
    // A start the clinician chose is kept; a collision there is reported, not moved.
    if (out.clampedFromMin == null) {
      out.conflicts = overlapping(start);
      out.startMin = start; out.endMin = start + dur; out.fits = start + dur <= dayEnd;
      placeProposalTravel(out, prevEnd, busy);
      return out;
    }
  } else {
    start = earliest;
  }
  // Earliest (or clamped) start: walk past confirmed blocks to the next slot
  // where the whole appointment fits. No whole-day optimisation.
  for (let guard = 0; guard < 96; guard++) {
    const hit = overlapping(start);
    if (!hit.length) break;
    hit.forEach(h => { if (out.movedForConflicts.indexOf(h) < 0) out.movedForConflicts.push(h); });
    start = ceilToSlot(Math.max.apply(null, hit.map(h => h.endMin)), slot);
  }
  out.startMin = start; out.endMin = start + dur;
  out.fits = start + dur <= dayEnd && !overlapping(start).length;
  placeProposalTravel(out, prevEnd, busy);
  return out;
}
/* The proposed drive sits against the proposed appointment (arrive, buffer,
   start) in the latest free slot after the previous stop — the same rule as
   the calendar's legs (latestFreeSlot). */
function placeProposalTravel(out, prevEnd, busy) {
  if (!out.travelMin) { out.travelStartMin = out.travelEndMin = prevEnd; return out; }
  const slot = latestFreeSlot(out.startMin - out.bufferMin, prevEnd, out.travelMin, busy);
  const st = slot ? slot.startMin : prevEnd;
  out.travelStartMin = st; out.travelEndMin = st + out.travelMin;
  return out;
}

/* ─── Travel earlier, do it there (19 Nov 2026, Antony's idea) ─────────────
   A client session is booked right after a report, non-face-to-face block or
   telehealth that the therapist does somewhere else (usually at home), and
   the drive from there no longer fits. Rather than push the client later,
   offer: drive BEFORE that block, do the block at the client's place, then
   start the session straight after it. Only when the free time before the
   block holds the whole drive. Nothing is saved until Create appointment;
   then the block's location becomes the client's address. */
/* Can this block be done anywhere? Reports, non-face-to-face work and telehealth. */
function isRelocatableBlock(s) {
  if (!s || s.cancelled || isTravelBlock(s)) return false;
  const b = s.booking || {};
  if (b.group === 'report' || b.group === 'nf2f') return true;
  if (b.kind === 'telehealth' || b.kind === 'telehealth-ei') return true;
  if (!b.kind && (DESK_TYPES.has(s.type) || /\btelehealth\b/i.test(String(s.title || '')))) return true;
  return false;
}
/* PURE — in:  items [{ id, startMin, endMin, label, relocatable }] (the day,
               travel and the proposal excluded), desiredStartMin, travelMin
               (from where the therapist is before the block to the client),
               bufferMin, dayStartMin, freeFromMin (when the therapist can leave
               the place the drive starts from — the end of the stop there; it
               wins over the blocks' own ends when later)
           out: { ok, reason, block: { id, label, startMin, endMin }, leaveAtMin,
                  arriveMin, travelMin, freeBeforeMin }
   reason: 'none' (no block ends before the start), 'overlap' (a block runs
   into the start), 'fixed' (the block before is not a report / nf2f /
   telehealth), 'notime' (the drive does not fit before it). */
function planRelocateBefore(input) {
  const i = input || {};
  const desired = Number(i.desiredStartMin);
  const travel = Math.max(0, Math.round(Number(i.travelMin) || 0)) + Math.max(0, Math.round(Number(i.bufferMin) || 0));
  const out = { ok: false, reason: null, block: null, leaveAtMin: null, arriveMin: null, travelMin: travel, freeBeforeMin: 0 };
  const items = (i.items || []).filter(b => b && b.startMin < desired);
  if (items.some(b => b.endMin > desired)) { out.reason = 'overlap'; return out; }
  if (!items.length) { out.reason = 'none'; return out; }
  const last = items.slice().sort((a, b) => a.endMin - b.endMin || a.startMin - b.startMin)[items.length - 1];
  out.block = { id: last.id, label: last.label, startMin: last.startMin, endMin: last.endMin };
  if (!last.relocatable) { out.reason = 'fixed'; return out; }
  const before = items.filter(b => b !== last && b.endMin <= last.startMin);
  if (items.some(b => b !== last && b.endMin > last.startMin)) { out.reason = 'fixed'; return out; }   // something runs alongside it
  let prevEnd = before.length ? Math.max.apply(null, before.map(b => b.endMin)) : (i.dayStartMin != null ? i.dayStartMin : 0);
  if (i.freeFromMin != null && Number(i.freeFromMin) > prevEnd) prevEnd = Number(i.freeFromMin);
  out.freeBeforeMin = last.startMin - prevEnd;
  if (out.freeBeforeMin < travel) { out.reason = 'notime'; return out; }
  out.ok = true;
  out.leaveAtMin = last.startMin - travel;
  out.arriveMin = last.startMin;
  return out;
}

/* ─── Make room (24 Oct 2026) ─────────────────────────────────────────────
   A client's time is fixed; every other block before it is not. When the drive does not fit, the run of flexible blocks after the
   last fixed one can be shortened so the therapist leaves in time — evenly,
   or by what the clinician sets on each block. Each block keeps its place in
   the run: the time cut from one moves every later block up by as much, and
   the run still starts where it did. Direct services and travel are never
   touched. Nothing is saved until Create appointment. */
var MAKE_ROOM_CONFIG = { minBlockMin: 15, stepMin: 5 };
// Everything but a direct service can give time (25 Oct 2026, Antony's call):
// reports, admin, meetings, custom and uncategorised events alike. A direct
// service is a client appointment — by its type, its booking, its Outlook
// category or its title, because Outlook-synced tiles often arrive typed
// plain 'outlook' with no client on them ("Client Appointment - Raynash
// Bharath" was 'outlook'). Travel is the drive itself, never a block to cut.
const DIRECT_SERVICE_CATEGORY = /client\s*appointment/i;
function isDirectService(s) {
  if (!s) return false;
  if (CLIENT_ROUTE_TYPES.has(s.type)) return true;
  if (s.booking && CLIENT_ROUTE_TYPES.has(s.booking.type)) return true;
  if (/^client\s+appointment\b/i.test(String(s.title || '').trim())) return true;
  return DIRECT_SERVICE_CATEGORY.test((Array.isArray(s.categories) ? s.categories : []).join('|'));
}
function isFlexibleBlock(s) {
  if (!s || s.cancelled || !s.dbId || isTravelBlock(s)) return false;
  return !isDirectService(s);
}

/* PURE — in:  items [{ id, startMin, endMin, label, flexible }] (the day,
               travel excluded), desiredStartMin, travelMin, bufferMin,
               cuts { id: minutes } — the blocks the clinician set
               (kept exactly; the rest of the need is shared evenly by the
               others), minBlockMin
           out: { ok, reason, leaveByMin, needMin, freedMin, shortMin,
                  maxFreeMin, blocks: [{ id, label, startMin, endMin,
                  newStartMin, newEndMin, cutMin, maxCutMin, locked }] }
   reason: 'fixed' (a fixed block ends after the leave-by time), 'none' (no
   flexible block before), 'fits' (nothing to make room for). */
function planMakeRoom(input) {
  const i = input || {};
  const minBlock = i.minBlockMin != null ? i.minBlockMin : MAKE_ROOM_CONFIG.minBlockMin;
  const desired = Number(i.desiredStartMin);
  const leaveBy = desired - Math.max(0, Math.round(Number(i.travelMin) || 0)) - Math.max(0, Math.round(Number(i.bufferMin) || 0));
  const out = { ok: false, reason: null, leaveByMin: leaveBy, needMin: 0, freedMin: 0, shortMin: 0, maxFreeMin: 0, blocks: [] };
  const before = (i.items || []).filter(b => b && b.startMin < desired)
    .slice().sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  const fixed = before.filter(b => !b.flexible);
  const late = fixed.filter(b => b.endMin > leaveBy);
  if (late.length) { out.reason = 'fixed'; out.blockedBy = late[late.length - 1].label; return out; }
  const anchorEnd = fixed.length ? Math.max.apply(null, fixed.map(b => b.endMin)) : -Infinity;
  const group = before.filter(b => b.flexible && b.startMin >= anchorEnd);
  if (!group.length) { out.reason = 'none'; return out; }
  const groupEnd = Math.max.apply(null, group.map(b => b.endMin));
  out.needMin = groupEnd - leaveBy;
  if (out.needMin <= 0) { out.reason = 'fits'; out.needMin = 0; return out; }
  const caps = group.map(b => Math.max(0, (b.endMin - b.startMin) - minBlock));
  out.maxFreeMin = caps.reduce((a, c) => a + c, 0);
  // A block the clinician set keeps that value however the others change
  // (25 Oct 2026). What is still needed is shared evenly by the rest: the
  // same minutes off each, one that reaches its minimum stops and the others
  // take what is left, an odd minute goes to the earliest.
  const set = i.cuts || {};
  const locked = group.map(b => Object.prototype.hasOwnProperty.call(set, b.id));
  const cuts = group.map((b, k) => locked[k] ? Math.min(caps[k], Math.max(0, Math.round(Number(set[b.id]) || 0))) : 0);
  let left = out.needMin - cuts.reduce((a, c) => a + c, 0);
  for (let guard = 0; left > 0 && guard < 64; guard++) {
    const open = group.map((b, k) => k).filter(k => !locked[k] && cuts[k] < caps[k]);
    if (!open.length) break;
    const share = Math.floor(left / open.length);
    let extra = left - share * open.length;
    open.forEach(k => {
      const want = share + (extra > 0 ? 1 : 0);
      if (extra > 0) extra--;
      const take = Math.min(want, caps[k] - cuts[k]);
      cuts[k] += take; left -= take;
    });
  }
  let shift = 0;
  out.blocks = group.map((b, k) => {
    const row = { id: b.id, label: b.label, startMin: b.startMin, endMin: b.endMin,
                  newStartMin: b.startMin - shift, newEndMin: b.endMin - shift - cuts[k], cutMin: cuts[k], maxCutMin: caps[k], locked: locked[k] };
    shift += cuts[k];
    return row;
  });
  out.freedMin = shift;
  out.shortMin = Math.max(0, out.needMin - shift);
  out.ok = out.shortMin === 0;
  return out;
}

/* The live state of the route preview. `context` is the previous CONFIRMED
   stop when continuing a route ("Book another client"); manualStart is set
   when the clinician types a start or drags the proposed block. */
var BOOKING_ROUTE = { context: null, manualStart: false, manualTiming: false, lastClamp: null, status: null, seq: 0, timer: null, viaMode: 'auto', lastPredId: null, shownMode: null, suggestedStartMin: null,
                     squeeze: null, squeezePlan: null, squeezeOffer: null,
                     relocate: null, relocateOffer: null };

function _sessionByDbId(dbId) {
  if (!dbId || !window.SESSIONS) return null;
  return Object.values(window.SESSIONS).find(s => s && String(s.dbId) === String(dbId) && !s.cancelled) || null;
}
/* The stop this booking continues from. An explicit route context (Book
   another client / add a stop) is resolved by its saved event id — the
   calendar re-renders tiles under new ids — and falls back to the context's
   own structured copy of the stop. Otherwise the last session that ends
   before the slot. */
function _bspPredecessor(day, startMin) {
  const ctx = (BOOKING_ROUTE && BOOKING_ROUTE.context) ||
              ((typeof BOOKING_STATE !== 'undefined' && BOOKING_STATE && BOOKING_STATE.travelFrom) || null);
  if (ctx && (!ctx.day || ctx.day === day)) {
    const s = (ctx.sessionId && window.SESSIONS && window.SESSIONS[ctx.sessionId]) || _sessionByDbId(ctx.dbId);
    if (s && s.day === day) {
      // Continuing from an event with no address (a telehealth): the drive
      // starts from the last place the therapist actually was.
      const at = isPhysicalStop(s) ? s : _lastPhysicalStopBefore(day, sessionEndMin(s), s);
      const loc = sessionLocation(at || s);
      return { s, explicit: true, endMin: sessionEndMin(s), fromKey: at ? locTravelKey(loc) : null, suburb: at ? (loc.suburb || '') : '',
               label: ctx.label || _stopName(at || s) || 'previous stop' };
    }
    if (ctx.day === day && ctx.endMin != null) {
      return { s: { id: ctx.sessionId || '' }, explicit: true, endMin: ctx.endMin, fromKey: ctx.address || ctx.suburb || null,
               suburb: ctx.suburb || (ctx.address ? addrSuburb(ctx.address) : ''), label: ctx.label || 'previous stop' };
    }
  }
  // The last PHYSICAL stop: events with no address in between leave the
  // therapist where they were, so they are not where the drive starts.
  const s = _lastPhysicalStopBefore(day, startMin, null);
  if (!s) return null;
  const loc = sessionLocation(s);
  return { s, explicit: false, endMin: sessionEndMin(s), fromKey: locTravelKey(loc), suburb: loc.suburb || '', label: _stopName(s) || 'previous session' };
}
/* Where the therapist is at a minute of the day (18 Oct 2026): the end of
   the last drive that has arrived by then (a client, home, a place from Go
   Somewhere Else), else the last physical stop, else the day's base. An event
   booked with no address stays there — { address, label } or null. */
function whereAtMin(day, atMin) {
  const addrOf = (l) => (l && (l.address || l.addr || l.suburb)) || '';
  const legs = computeDayTravelSegments(day)
    .filter(x => x.kind !== 'gap' && x.travelMin > 0 && x.endMin <= atMin && addrOf(x.toLoc))
    .sort((a, b) => a.endMin - b.endMin);
  const leg = legs.length ? legs[legs.length - 1] : null;
  const stop = _lastPhysicalStopBefore(day, atMin, null);
  const stopEnd = stop ? sessionEndMin(stop) : -1;
  if (leg && leg.endMin >= stopEnd) return { address: addrOf(leg.toLoc), label: leg.toLoc.label || leg.toLoc.suburb || '' };
  if (stop) { const loc = sessionLocation(stop); if (addrOf(loc)) return { address: addrOf(loc), label: _stopName(stop) }; }
  const base = dayAnchorBase(day);
  if (base && !base.unset && !base.remote && (base.addr || base.suburb)) return { address: base.addr || base.suburb, label: base.label || 'Home' };
  return null;
}
window.whereAtMin = whereAtMin;
function _lastPhysicalStopBefore(day, endByMin, include) {
  const before = sessionsForDay(day).filter(x => (x === include || sessionEndMin(x) <= endByMin) && isPhysicalStop(x));
  return before.length ? before[before.length - 1] : null;
}
/* A stop's display name: the client, not the Outlook title convention. */
function _stopName(s) {
  if (!s) return '';
  return s.patient || String(s.title || '').replace(/^Client Appointment\s+[—–-]\s+/i, '').trim();
}
function _bspUnsure() { const u = document.getElementById('bsp-location-unsure'); return !!(u && u.checked); }
/* Where the proposed appointment is. "Unsure" means unknown — never the
   client's address on file. */
function _bspTargetAddress() {
  if (_bspUnsure()) return '';
  // Exactly what the panel holds, as the save does (confirmBooking). An empty
  // Location means "I stay where I am" (a telehealth) — never the client's
  // address on file: that drew a 2,035-minute drive to a booking with no
  // address (11 Oct 2026).
  const typed = (document.getElementById('bsp-location') || {}).value || '';
  return typed.trim();
}
function _bspNoAddressChosen() {
  const sel = document.getElementById('bsp-loc-select');
  return !!(sel && !sel.hidden && sel.value === '__none');
}
function _bspIsClientBooking() {
  return !(typeof BOOKING_STATE !== 'undefined' && BOOKING_STATE && BOOKING_STATE.category && BOOKING_STATE.category !== 'client');
}
function clearBspTravelPreview() {
  document.querySelectorAll('.travel-overlay.preview, .bsp-squeeze-ghost').forEach(el => el.remove());
  document.querySelectorAll('.session.bsp-squeeze-src').forEach(el => el.classList.remove('bsp-squeeze-src'));
  document.querySelectorAll('.travel-overlay.suppressed').forEach(el => el.classList.remove('suppressed'));
}
function _hhmm(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }

/* The compact route line under Location. kind: hidden | info | loading | error | warn | ok */
function setBspRouteStatus(kind, html) {
  BOOKING_ROUTE.status = kind;
  const el = document.getElementById('bsp-route-status');
  if (!el) return;
  if (kind === 'hidden' || !html) { el.hidden = true; el.innerHTML = ''; el.className = 'bsp-route-status'; return; }
  el.hidden = false;
  el.className = 'bsp-route-status ' + kind;
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = html;
}

function _previewLeg(col, startMin, endMin, cls, html, title) {
  const el = document.createElement('div');
  el.className = cls === 'placeholder' ? 'travel-overlay between preview placeholder' : 'travel-overlay between preview' + (cls ? ' ' + cls : '');
  el.style.top = tToY(Math.floor(startMin / 60), startMin % 60) + 'px';
  const h = endMin > startMin ? _legHeightPx(startMin, endMin) : 16;
  el.style.height = h + 'px';
  // A proposed leg too short for words is a bar; the panel's status line and
  // the title carry the details (T-15).
  el.innerHTML = html;
  if (h < 14) {
    el.classList.add('t-bar');
    if (!title) title = (el.textContent || '').replace(/\s+/g, ' ').trim();
    el.innerHTML = '';
  }
  if (title) el.title = title;
  col.appendChild(el);
  // A narrow column drops the word, then the place — never the minutes.
  if (!el.classList.contains('t-bar') && el.querySelector('.t-dest')) _fitLegText(el);
  return el;
}

/* Debounced entry point — every panel change lands here. */
function bspTravelPreview() {
  clearTimeout(BOOKING_ROUTE.timer);
  BOOKING_ROUTE.timer = setTimeout(runBspRoutePreview, SMART_ROUTE_CONFIG.debounceMs);
  // Repaint the cached state at once so the calendar never lags a keystroke.
  runBspRoutePreview({ cachedOnly: true });
}

function runBspRoutePreview(opts) {
  const o = opts || {};
  clearBspTravelPreview();
  const panel = document.getElementById('booking-side-panel');
  if (!panel || !panel.classList.contains('open') || !_bspIsClientBooking()) { setBspRouteStatus('hidden'); return; }
  const chip = document.querySelector('.bsp-day-chip.active');
  const day = chip && chip.dataset ? chip.dataset.day : null;
  const startEl = document.getElementById('bsp-start');
  if (!day || !startEl || !startEl.value) { setBspRouteStatus('hidden'); return; }
  const [sh, sm] = startEl.value.split(':').map(Number);
  const startMin = sh * 60 + (sm || 0);
  // While the clinician is still typing the start, never rewrite it: a
  // half-typed hour ("1" → 01:50) is earlier than the drive and was snapped
  // back mid-keystroke, so 12:30 could not be typed (22 Nov 2026). The
  // earliest-start check runs when the field is left (focusout below).
  const typing = document.activeElement === startEl;
  const dur = parseInt((document.getElementById('bsp-dur-slider') || {}).value || '60', 10) || 60;
  // Make room belongs to one start on one day: another pick drops it.
  BOOKING_ROUTE.squeezePlan = null; BOOKING_ROUTE.squeezeOffer = null;
  const sq0 = BOOKING_ROUTE.squeeze;
  if (sq0 && (sq0.day !== day || sq0.desiredStartMin !== startMin)) BOOKING_ROUTE.squeeze = null;
  BOOKING_ROUTE.relocateOffer = null;
  const rl0 = BOOKING_ROUTE.relocate;
  if (rl0 && (rl0.day !== day || rl0.desiredStartMin !== startMin)) BOOKING_ROUTE.relocate = null;
  let pred = _bspPredecessor(day, startMin);
  if (!pred) { setBspRouteStatus('hidden'); return; }
  BOOKING_ROUTE.lastPredId = pred.s && pred.s.id ? pred.s.id : null;
  const col = document.getElementById('day-' + day);
  const esc = _tpEsc;
  let fromName = esc(pred.label) + (pred.suburb ? ' (' + esc(pred.suburb) + ')' : '');
  // The previous stop's own legs stay exactly as they are until the new
  // client's location is known (6 Oct 2026). A placeholder never sits on
  // top of them: until then it waits below the previous stop's own legs.
  const predS = pred.s;
  let legTop = pred.endMin;
  // Never below the proposal (21 Nov 2026 audit T-18): the previous stop's
  // own legs can end later than the new start (a leg the proposal replaces).
  const placeholder = (text) => { if (col) { const t = Math.min(legTop, startMin); _previewLeg(col, t, t, 'placeholder', '<span class="t-ico">Travel</span><span class="t-label">' + text + '</span>'); } };
  // While the drive is being calculated (or could not be), the placeholder is
  // estimate-sized and ends at the proposal's start — where the real leg
  // will land — in the provisional (estimate) style, so nothing jumps far.
  const anchoredPlaceholder = (text, fromKey, toKey) => {
    if (!col) return;
    const est = Math.max(5, estimateTravelMinFromTable(fromKey, toKey) || 0);
    const floor = legTop <= startMin ? legTop : Math.min(pred.endMin, startMin);
    const top = Math.min(startMin, Math.max(floor, startMin - est));
    const el = _previewLeg(col, top, startMin, 'placeholder', '<span class="t-ico">Travel</span><span class="t-label">' + text + '</span>');
    el.classList.add('estimate');
    if (!el.classList.contains('t-bar')) _fitLegText(el);
  };
  const ownLegsEnd = _bspPredLegsEnd(day, predS);

  if (_bspUnsure()) {
    if (ownLegsEnd != null) legTop = Math.max(legTop, ownLegsEnd);
    placeholder('location not set');
    setBspRouteStatus('warn', '<strong>Smart Travel is off for this booking.</strong> Travel from ' + fromName + ' is calculated once the location is set on the calendar.');
    return;
  }
  const toKey = _bspTargetAddress();
  if (!pred.fromKey) {
    if (ownLegsEnd != null) legTop = Math.max(legTop, ownLegsEnd);
    placeholder('previous stop has no address');
    setBspRouteStatus('warn', 'The previous stop has no address, so travel cannot be calculated. Set it on that appointment.');
    return;
  }
  if (!toKey) {
    // Book Another Client with no address (a telehealth): no drive, so the
    // proposal starts when the last client finishes. A start an earlier pick
    // moved for the drive (the client's address, before the type cleared it)
    // comes back (18 Oct 2026). Still walks past anything already booked.
    if (pred.explicit && !BOOKING_ROUTE.manualStart) {
      const busy0 = sessionsForDay(day)
        .filter(s => s !== pred.s && !isTravelBlock(s) && sessionEndMin(s) > pred.endMin)
        .map(s => ({ id: s.id, startMin: sessionStartMin(s), endMin: sessionEndMin(s), label: s.patient || s.title || 'appointment' }));
      const p0 = planNextStop({ prevEndMin: pred.endMin, travelMin: 0, bufferMin: 0, durationMin: dur, desiredStartMin: null,
                                busy: busy0, dayEndMin: (typeof END_H !== 'undefined' ? END_H : 24) * 60 });
      if (p0.startMin !== startMin) {
        startEl.value = _hhmm(p0.startMin);
        if (typeof _bspRecomputeEnd === 'function') _bspRecomputeEnd();
      }
      BOOKING_ROUTE.lastClamp = null;
      if (typeof renderCalendarPreviewBlocks === 'function') {
        renderCalendarPreviewBlocks([{ day, dayLabel: day, startH: Math.floor(p0.startMin / 60), startM: p0.startMin % 60, startMin: p0.startMin, durationMin: dur, score: 100 }]);
      }
    }
    // No location yet is the normal starting state, not a warning: the panel
    // line asks for it. A chip on the calendar here sat at the previous
    // stop's end, away from the proposal, and read like a stray travel leg.
    setBspRouteStatus('info', _bspNoAddressChosen()
      ? 'No address — no drive. You stay where you are after ' + fromName + '.'
      : 'After ' + fromName + ' — choose the location to calculate travel.');
    return;
  }
  // Travel earlier, do it there (held): the block before is done at the
  // client's place, so the session follows it with no drive at all.
  const rl = BOOKING_ROUTE.relocate;
  const rlS = rl && window.SESSIONS && window.SESSIONS[rl.blockId];
  if (rl && rlS && canonAddr(rl.address) === canonAddr(toKey)) {
    pred = { s: rlS, explicit: pred.explicit, endMin: sessionEndMin(rlS), fromKey: toKey, suburb: addrSuburb(toKey) || '',
             label: _blockName(rlS) + ' at ' + (addrSuburb(toKey) || 'the client\'s place'), relocated: true };
    fromName = esc(pred.label);
  } else if (rl) BOOKING_ROUTE.relocate = null;
  // Straight from the last stop, or home in between? Same rule as the
  // calendar (betweenTravelPlan): home when there is time, unless the
  // therapist chose; Book Another Client means "go straight on" by default.
  // Held relocation: the session follows the block at the same place — no
  // Direct ⇄ Via home choice to make (or to save on Create).
  const homePlan = pred.relocated ? { available: false, home: false } : _bspHomePlan(day, pred, toKey, startMin);
  const prevName = fromName;
  if (homePlan.home) {
    // The drive home after the last stop stays on the calendar; the proposal
    // starts from home once the therapist is back there.
    pred = Object.assign({}, pred, { fromKey: homePlan.baseKey, suburb: homePlan.base.suburb || '', label: homePlan.base.label || 'Home',
                                     endMin: pred.endMin + (homePlan.toBase || 0), viaHome: true });
    fromName = esc(pred.label) + (pred.suburb ? ' (' + esc(pred.suburb) + ')' : '');
  }
  // From here the way is known, so the calendar shows it at once — even
  // while the route is still being calculated:
  //   Via home  the drive home stays fixed; the new travel starts after it.
  //   Direct    the drive home goes; the new travel takes its place.
  _bspReplaceLegsOf(predS, homePlan.home);
  legTop = homePlan.home ? Math.max(pred.endMin, ownLegsEnd != null ? ownLegsEnd : pred.endMin) : legTop;
  // The same two-way switch as on the calendar's legs: it names what the
  // proposal does now; a click flips it.
  const switchBtn = !homePlan.available ? ''
    : homePlan.home ? ' <button type="button" class="bsp-route-btn bsp-route-switch" data-route="direct" title="Going home in between. Click to go direct instead.">Via home ⇄</button>'
    : ' <button type="button" class="bsp-route-btn bsp-route-switch" data-route="home" title="Going direct. Click to go home in between instead.">Direct ⇄</button>';
  if (BOOKING_ROUTE.manualTiming) {
    setBspRouteStatus('warn', 'Manual timing — travel from ' + fromName + ' is not calculated. <button type="button" class="bsp-route-btn" data-route="retry">Calculate travel</button>');
    return;
  }

  // The route: same place = no drive; otherwise a REAL routed answer.
  let route = null;
  if (canonAddr(pred.fromKey) === canonAddr(toKey)) {
    route = { durationMin: 0, distanceMeters: 0, source: 'routes-api' };
  } else {
    const dep = (typeof DAY_DATES !== 'undefined' && DAY_DATES && DAY_DATES[day]) ? DAY_DATES[day] + 'T' + _hhmm(pred.endMin) + ':00+08:00' : null;
    const bucket = _departureBucket(dep);
    const key = routeKey(pred.fromKey, toKey, 'driving') + (bucket ? '|t' + bucket : '');
    const cached = ROUTE_CACHE.get(key);
    // Retry skips a cached failure; anything else fresh is reused (no new call).
    if (isFresh(cached) && !(o.fresh && cached.source !== 'routes-api')) route = cached;
    else {
      anchoredPlaceholder('calculating travel…', pred.fromKey, toKey);
      setBspRouteStatus('loading', '<span class="bsp-route-spin" aria-hidden="true"></span>Calculating travel from ' + fromName + '…');
      if (o.cachedOnly) {
        // A repaint never routes; make sure a full run is on its way.
        if (!ROUTE_INFLIGHT.has(key)) { clearTimeout(BOOKING_ROUTE.timer); BOOKING_ROUTE.timer = setTimeout(runBspRoutePreview, SMART_ROUTE_CONFIG.debounceMs); }
        return;
      }
      const mySeq = ++BOOKING_ROUTE.seq;
      fetchRoute(pred.fromKey, toKey, 'driving', { departureTime: dep, fresh: !!o.fresh })
        .catch(() => null)
        .then(() => { if (mySeq === BOOKING_ROUTE.seq) runBspRoutePreview(); });
      return;
    }
  }
  if (route.source !== 'routes-api') {
    // A failed lookup: keep everything the clinician chose, invent nothing.
    anchoredPlaceholder('travel not calculated', pred.fromKey, toKey);
    setBspRouteStatus('error', '<strong>Unable to calculate travel right now.</strong> Retry or continue with manual timing. ' +
      '<button type="button" class="bsp-route-btn" data-route="retry">Retry</button> ' +
      '<button type="button" class="bsp-route-btn" data-route="manual">Continue with manual timing</button>');
    return;
  }

  // Make room: the flexible blocks before the proposal, shortened as the
  // clinician chose, stand in for the real ones in everything below — and the
  // start they made room for is held.
  const dayItems = sessionsForDay(day).filter(s => !isTravelBlock(s) && !s.cancelled)
    .map(s => ({ id: s.id, startMin: sessionStartMin(s), endMin: sessionEndMin(s), label: _blockName(s), flexible: isFlexibleBlock(s) }));
  const roomTravel = route.durationMin + (pred.viaHome ? (homePlan.toBase || 0) : 0);
  const sq = BOOKING_ROUTE.squeeze;
  const room = sq ? planMakeRoom({ items: dayItems, desiredStartMin: sq.desiredStartMin, travelMin: roomTravel,
                                   bufferMin: routeBufferMin(), cuts: sq.cuts }) : null;
  const moved = {};
  if (room && room.blocks.length) { room.blocks.forEach(b => { moved[b.id] = b; }); BOOKING_ROUTE.squeezePlan = room; }
  else if (sq) BOOKING_ROUTE.squeeze = null;   // nothing left to shorten
  // A held Make room or a held "travel earlier, do it there" keeps the start the clinician wants.
  const hold = !!BOOKING_ROUTE.squeeze || !!BOOKING_ROUTE.relocate;
  if (hold && predS && moved[predS.id]) pred = Object.assign({}, pred, { endMin: pred.endMin - (moved[predS.id].endMin - moved[predS.id].newEndMin) });

  const busy = sessionsForDay(day)
    .filter(s => s !== pred.s && !isTravelBlock(s))
    .map(s => { const m = moved[s.id];
      return { id: s.id, startMin: m ? m.newStartMin : sessionStartMin(s), endMin: m ? m.newEndMin : sessionEndMin(s), label: s.patient || s.title || 'appointment' }; })
    .filter(b => b.endMin > pred.endMin);
  const plan = planNextStop({
    prevEndMin: pred.endMin, travelMin: route.durationMin, bufferMin: routeBufferMin(), durationMin: dur,
    desiredStartMin: hold || !(pred.explicit && !BOOKING_ROUTE.manualStart) ? startMin : null,
    busy, dayEndMin: (typeof END_H !== 'undefined' ? END_H : 24) * 60,
    // A held start is to the minute: the room was made for exactly it.
    slotMin: hold ? 1 : undefined,
  });

  // An explicit route moves the proposal; an implicit neighbour only advises.
  let shownStart = startMin;
  if (pred.explicit && !hold && !typing && plan.startMin !== startMin) {
    shownStart = plan.startMin;
    startEl.value = _hhmm(plan.startMin);
    if (typeof _bspRecomputeEnd === 'function') _bspRecomputeEnd();
  }
  if (typeof renderCalendarPreviewBlocks === 'function' && pred.explicit) {
    renderCalendarPreviewBlocks([{ day, dayLabel: day, startH: Math.floor(shownStart / 60), startM: shownStart % 60, startMin: shownStart, durationMin: dur, score: 100 }]);
  }
  // Now the proposal's own travel replaces the previous stop's way out —
  // except its drive home when going via home, which still happens.
  _bspReplaceLegsOf(predS, homePlan.home);
  BOOKING_ROUTE.shownMode = homePlan.available ? (homePlan.home ? 'home' : 'direct') : null;

  const toSub = addrSuburb(toKey) || 'next stop';
  const fmt = (m) => (typeof fmtTime === 'function') ? fmtTime(Math.floor(m / 60), m % 60) : _hhmm(m);
  const tight = shownStart < plan.earliestStartMin;
  if (col && plan.travelMin > 0) {
    _previewLeg(col, plan.travelStartMin, plan.travelEndMin, tight ? 'tight' : '',
      _legLabelHtml(plan.travelMin, toSub, tight ? 'Tight' : 'Travel'),
      'Travel ' + plan.travelMin + ' min · ' + (pred.suburb || 'previous stop') + ' → ' + toSub + (plan.bufferMin ? ' (+' + plan.bufferMin + ' min buffer)' : ''));
  }
  // No drive (same place, or already home): nothing is drawn on the grid.
  // A "no drive · same place" chip sat at the previous stop's end — right
  // under the proposal — and showed through it as a faint second block
  // (18 Oct 2026). The panel's route line already says there is no drive.
  // The drive home is never deleted, only moved: if the proposal becomes the
  // day's last stop, the day now ends with a drive home from it.
  if (col) _bspPreviewHomeAfter(col, day, predS, toKey, shownStart + dur);

  const parts = [];
  if (pred.viaHome) parts.push('Home after ' + prevName + ' (' + (homePlan.toBase || 0) + ' min)');
  if (homePlan.atHome) parts.push('Already home — no drive before this one');
  else parts.push(plan.travelMin > 0 ? '<strong>' + plan.travelMin + ' min</strong> drive from ' + fromName : 'Same place as ' + fromName + ' — no drive');
  if (plan.bufferMin) parts.push('+' + plan.bufferMin + ' min buffer');
  parts.push('earliest start <strong>' + fmt(plan.earliestStartMin) + '</strong>');
  let kind = 'ok';
  const notes = [];
  // A clamp is remembered until the clinician picks another start, so the
  // follow-up repaint (which now sees the clamped time) keeps the warning.
  if (pred.explicit && !hold && !typing && plan.clampedFromMin != null) BOOKING_ROUTE.lastClamp = { from: plan.clampedFromMin, to: plan.startMin };
  if (pred.explicit && !hold && typing && plan.clampedFromMin != null) {
    kind = 'warn';
    notes.push('Earliest start after the drive is ' + fmt(plan.earliestStartMin) + '.');
  }
  const clamp = pred.explicit && !hold && BOOKING_ROUTE.lastClamp && BOOKING_ROUTE.lastClamp.to === shownStart ? BOOKING_ROUTE.lastClamp : null;
  if (clamp) { kind = 'warn'; notes.push(fmt(clamp.from) + ' is earlier than the drive allows — moved to ' + fmt(clamp.to) + '.'); }
  if (plan.movedForConflicts.length) notes.push('Moved to ' + fmt(plan.startMin) + ': ' + plan.movedForConflicts.map(b => esc(b.label)).join(', ') + ' is already booked then.');
  if (plan.conflicts.length) { kind = 'warn'; notes.push('Overlaps ' + plan.conflicts.map(b => esc(b.label)).join(', ') + '.'); }
  if (hold && tight) {
    kind = 'warn';
    notes.push('Still not enough time to get here from ' + fromName + ' — shorten the blocks more, or keep them as they are.');
  }
  if (!pred.explicit && !hold && tight) {
    // Too early for the drive (6 Oct 2026): say when it CAN start — the first
    // free slot after the drive, for the way chosen above. Flipping Direct ⇄
    // Via home re-runs this, so the suggested time follows the switch.
    kind = 'warn';
    const best = planNextStop({ prevEndMin: pred.endMin, travelMin: route.durationMin, bufferMin: routeBufferMin(), durationMin: dur,
      desiredStartMin: null, busy, dayEndMin: (typeof END_H !== 'undefined' ? END_H : 24) * 60 });
    BOOKING_ROUTE.suggestedStartMin = best.fits ? best.startMin : null;
    notes.push('Not enough time to get here from ' + fromName + '.' + (best.fits
      ? ' Earliest you can see ' + esc(_bspClientName()) + ': <strong>' + fmt(best.startMin) + '</strong>' +
        (homePlan.available ? ' (' + (homePlan.home ? 'via home' : 'direct') + ')' : '') + '. ' +
        '<button type="button" class="bsp-route-btn" data-route="earliest">Move to ' + fmt(best.startMin) + '</button>'
      : ' There is no free time left on this day after the drive.'));
  }
  if (!plan.fits) { kind = 'warn'; notes.push('No free slot left on this day after the drive.'); }
  // The client's time cannot move (24 Oct 2026)? Offer to make room for it
  // by shortening the reports, admin and custom blocks before it instead.
  const want = hold ? null : (!pred.explicit && tight) ? startMin : (clamp ? clamp.from : null);
  if (want != null) {
    const offer = planMakeRoom({ items: dayItems, desiredStartMin: want, travelMin: roomTravel, bufferMin: routeBufferMin() });
    if (offer.blocks.length && offer.ok) {
      BOOKING_ROUTE.squeezeOffer = { day, desiredStartMin: want };
      notes.push('<button type="button" class="bsp-route-btn" data-route="squeeze">Make room — keep ' + fmt(want) + '</button>');
    } else if (offer.blocks.length) {
      notes.push('Make room: shortening the blocks before it frees at most ' + offer.maxFreeMin + ' of the ' + offer.needMin + ' min needed.');
    } else if (offer.reason === 'fixed') {
      // Say why there is no Make room, rather than leaving it to be missed.
      notes.push('Make room is not available: ' + esc(offer.blockedBy) + ' is a direct service and cannot be shortened.');
    } else if (offer.reason === 'none') {
      notes.push('Make room is not available: there is no block before it that can be shortened.');
    }
  }
  // Travel earlier, do it there (19 Nov 2026): the block before is a report,
  // non-face-to-face or telehealth — drive before it and do it at the client's.
  if (want != null) {
    const rel = _bspRelocateOffer(day, want, toKey, pred, route, fmt);
    if (rel && rel.html) notes.push(rel.html);
  }
  const rlHeld = BOOKING_ROUTE.relocate;
  if (rlHeld && pred.relocated) {
    // The block's own drive in (and the previous stop's drive home) give way to the new drive before it.
    document.querySelectorAll('.travel-overlay:not(.preview)').forEach(el => {
      if (el.dataset.toSession === rlHeld.blockId || (rlHeld.prevStopId && el.dataset.fromSession === rlHeld.prevStopId)) el.classList.add('suppressed');
    });
    if (col && rlHeld.travelMin > 0) {
      _previewLeg(col, rlHeld.leaveAtMin, rlHeld.arriveMin, '',
        _legLabelHtml(rlHeld.travelMin, toSub),
        'Travel ' + rlHeld.travelMin + ' min before ' + rlHeld.label + ' · ' + (rlHeld.fromLabel || '') + ' → ' + toSub);
    }
    notes.push('<strong>' + esc(rlHeld.label) + '</strong> will be done at ' + esc(rlHeld.client || 'the client') + '\'s location (' + esc(toKey) + '): leave ' + esc(rlHeld.fromLabel || 'where you are') +
      ' at <strong>' + fmt(rlHeld.leaveAtMin) + '</strong>' + (rlHeld.travelMin ? ' (' + rlHeld.travelMin + ' min drive)' : '') +
      ', then straight into this session. Saved when you press Create appointment. ' +
      '<button type="button" class="bsp-route-btn" data-route="relocate-off">Keep ' + esc(rlHeld.label) + ' where it is</button>');
  }
  if (hold && room) _bspDrawSqueeze(col, room, fmt);
  setBspRouteStatus(kind, parts.join(' · ') + switchBtn + (notes.length ? '<div class="bsp-route-note">' + notes.join(' ') + '</div>' : '') +
    (hold && room ? _bspSqueezeHtml(room, BOOKING_ROUTE.squeeze, fmt) : ''));
}

/* The "travel earlier, do it there" offer for a start the drive does not
   allow: { html } to add to the route note, or null. Needs a REAL routed
   drive from where the therapist is before the block; when that is not
   cached yet it is fetched and the preview runs again. */
function _bspRelocateOffer(day, want, toKey, pred, route, fmt) {
  const esc = _tpEsc;
  const items = sessionsForDay(day).filter(x => !isTravelBlock(x) && !x.cancelled)
    .map(x => ({ id: x.id, startMin: sessionStartMin(x), endMin: sessionEndMin(x), label: _blockName(x), relocatable: isRelocatableBlock(x) && !!x.dbId }));
  const first = planRelocateBefore({ items, desiredStartMin: want, travelMin: 0 });
  if (!first.block || first.reason === 'fixed' || first.reason === 'none' || first.reason === 'overlap') return null;
  const blk = window.SESSIONS && window.SESSIONS[first.block.id];
  if (!blk) return null;
  // Booking for another therapist: their blocks are not the ones on this grid
  // to move (and the save would be refused) — not offered.
  if (_bspForOtherTherapist()) return null;
  // Where the drive starts: the last place the therapist actually is before the
  // block — the last physical stop before it (never the block itself, nor its
  // own drive in), else the day's base. Free time is counted from that stop's end.
  const prevStop = sessionsForDay(day).filter(x => x !== blk && !isTravelBlock(x) && isPhysicalStop(x) && sessionEndMin(x) <= first.block.startMin).pop() || null;
  const base = dayAnchorBase(day);
  const originKey = prevStop ? locTravelKey(sessionLocation(prevStop))
    : (base && !base.unset && !base.remote ? (base.addr || base.suburb) : null);
  if (!originKey) return null;
  const at = { address: originKey, label: prevStop ? _stopName(prevStop) : ((base && base.label) || 'Home') };
  let travelMin = null;
  if (canonAddr(originKey) === canonAddr(toKey)) travelMin = 0;
  else if (!pred.viaHome && pred.fromKey && canonAddr(originKey) === canonAddr(pred.fromKey)) travelMin = route.durationMin;
  else {
    const dep = (typeof DAY_DATES !== 'undefined' && DAY_DATES && DAY_DATES[day]) ? DAY_DATES[day] + 'T' + _hhmm(Math.max(0, first.block.startMin - 60)) + ':00+08:00' : null;
    const bucket = _departureBucket(dep);
    const key = routeKey(originKey, toKey, 'driving') + (bucket ? '|t' + bucket : '');
    const cached = ROUTE_CACHE.get(key);
    if (isFresh(cached) && cached.source === 'routes-api') travelMin = cached.durationMin;
    else if (!ROUTE_INFLIGHT.has(key) && !(cached && isFresh(cached))) {
      fetchRoute(originKey, toKey, 'driving', { departureTime: dep }).catch(() => null).then(() => runBspRoutePreview({ cachedOnly: true }));
      return null;
    } else return null;
  }
  // With nothing before it, the day starts at working hours, not midnight.
  const dayStart = (typeof WORK_S !== 'undefined' ? WORK_S : 8) * 60;
  const plan = planRelocateBefore({ items, desiredStartMin: want, travelMin, bufferMin: routeBufferMin(), dayStartMin: dayStart,
                                    freeFromMin: prevStop ? sessionEndMin(prevStop) : null });
  const label = first.block.label;
  if (!plan.ok) {
    if (plan.reason === 'notime') {
      return { html: 'Doing ' + esc(label) + ' at the client\'s location is not possible either: ' + Math.max(0, plan.freeBeforeMin) +
        ' min free before it, the drive needs ' + plan.travelMin + ' min.' };
    }
    return null;
  }
  const client = _bspClientName();
  BOOKING_ROUTE.relocateOffer = { day, desiredStartMin: want, blockId: first.block.id, address: toKey, label,
    leaveAtMin: plan.leaveAtMin, arriveMin: plan.arriveMin, travelMin: plan.travelMin,
    fromLabel: at.label, fromSuburb: addrSuburb(originKey) || at.label || '', prevStopId: prevStop ? prevStop.id : null, client };
  return { html: '<button type="button" class="bsp-route-btn" data-route="relocate">Leave ' + esc(at.label) + ' at ' + fmt(plan.leaveAtMin) +
    ', do ' + esc(label) + ' at ' + esc(client) + '\'s location — keep ' + fmt(want) + '</button>' };
}

/* On Create appointment: the held block takes the client's address (portal +
   its Outlook copy), so the calendar draws the drive before it. */
async function bspCommitRelocate() {
  const rl = BOOKING_ROUTE.relocate;
  BOOKING_ROUTE.relocate = null; BOOKING_ROUTE.relocateOffer = null;
  if (!rl || typeof saveSessionAddress !== 'function') return false;
  // saveSessionAddress says itself whether it reached the appointment ("Location
  // updated" / "Address kept locally") — no second, possibly wrong, toast here.
  return saveSessionAddress(rl.blockId, rl.address, null, null);
}

/* A block's name for the Make room list: its own title, else its client. */
function _blockName(s) {
  return String((s && s.title) || '').trim() || _stopName(s) || 'Block';
}
/* The shortened blocks, drawn dashed where they will be; the real tiles dim. */
function _bspDrawSqueeze(col, room, fmt) {
  if (!col || !room) return;
  room.blocks.forEach(b => {
    if (b.newStartMin === b.startMin && b.newEndMin === b.endMin) return;
    const s = window.SESSIONS && window.SESSIONS[b.id];
    if (s && s.element) s.element.classList.add('bsp-squeeze-src');
    const el = document.createElement('div');
    el.className = 'bsp-squeeze-ghost';
    el.style.top = tToY(Math.floor(b.newStartMin / 60), b.newStartMin % 60) + 'px';
    el.style.height = Math.max(12, (b.newEndMin - b.newStartMin) / 60 * HOUR_PX - 4) + 'px';
    if (s && s.element && s.element.style.left) { el.style.left = s.element.style.left; el.style.width = s.element.style.width; }
    el.innerHTML = '<span class="g-title">' + _tpEsc(b.label) + '</span><span class="g-time">' + fmt(b.newStartMin) + '–' + fmt(b.newEndMin) +
      (b.cutMin ? ' · −' + b.cutMin + ' min' : '') + '</span>';
    el.title = b.label + ' · ' + fmt(b.startMin) + '–' + fmt(b.endMin) + ' → ' + fmt(b.newStartMin) + '–' + fmt(b.newEndMin);
    col.appendChild(el);
  });
}
/* The Make room editor under the route line: on each block how many minutes
   come off it (±5, never below the minimum). A block you change keeps your
   value; the others share the rest evenly. Split evenly starts over. */
function _bspSqueezeHtml(room, sq, fmt) {
  const esc = _tpEsc;
  const step = MAKE_ROOM_CONFIG.stepMin;
  const edited = room.blocks.some(b => b.locked);
  const rows = room.blocks.map(b => {
    const changed = b.newStartMin !== b.startMin || b.newEndMin !== b.endMin;
    return '<li class="bsp-sq-row' + (b.locked ? ' is-set' : '') + '">' +
      '<span class="bsp-sq-name" title="' + esc(b.label) + '">' + esc(b.label) +
        (b.locked ? ' <span class="bsp-sq-set" title="You set this one — it stays as it is">set</span>' : '') + '</span>' +
      '<span class="bsp-sq-time">' + fmt(b.startMin) + '–' + fmt(b.endMin) +
        (changed ? ' → <strong>' + fmt(b.newStartMin) + '–' + fmt(b.newEndMin) + '</strong>' : '') + '</span>' +
      '<span class="bsp-sq-step">' +
        '<button type="button" class="bsp-route-btn bsp-sq-btn" data-route="squeeze-step" data-id="' + esc(b.id) + '" data-delta="-' + step + '"' +
          ' aria-label="Take ' + step + ' minutes less off ' + esc(b.label) + '"' + (b.cutMin <= 0 ? ' disabled' : '') + '>−</button>' +
        '<label class="bsp-sq-cut"><input type="text" inputmode="numeric" class="bsp-sq-input" data-id="' + esc(b.id) + '"' +
          ' value="' + b.cutMin + '" data-was="' + b.cutMin + '" size="3" autocomplete="off"' +
          ' aria-label="Minutes to take off ' + esc(b.label) + '" aria-describedby="bsp-sq-err-' + esc(b.id) + '"> min</label>' +
        '<button type="button" class="bsp-route-btn bsp-sq-btn" data-route="squeeze-step" data-id="' + esc(b.id) + '" data-delta="' + step + '"' +
          ' aria-label="Take ' + step + ' more minutes off ' + esc(b.label) + '"' + (b.cutMin >= b.maxCutMin ? ' disabled' : '') + '>+</button>' +
      '</span>' +
      '<span class="bsp-sq-err" id="bsp-sq-err-' + esc(b.id) + '" role="alert" hidden></span></li>';
  }).join('');
  const sum = room.ok
    ? 'Frees <strong>' + room.freedMin + ' min</strong> — leave by <strong>' + fmt(room.leaveByMin) + '</strong>.'
    : '<strong>' + room.shortMin + ' min short</strong> — frees ' + room.freedMin + ' of the ' + room.needMin + ' min needed (leave by ' + fmt(room.leaveByMin) + ').';
  return '<div class="bsp-squeeze" role="group" aria-label="Make room">' +
    '<div class="bsp-sq-head"><span class="bsp-sq-title">Make room</span>' +
      '<button type="button" class="bsp-route-btn bsp-sq-even" data-route="squeeze-even"' + (edited ? '' : ' disabled') +
        ' title="Clear your changes and share the time evenly again">Split evenly</button>' +
      '</div>' +
    '<div class="bsp-sq-sum">' + sum + '</div>' +
    '<ul class="bsp-sq-list">' + rows + '</ul>' +
    '<div class="bsp-sq-foot">Change a block and it keeps your value; the others share the rest evenly. No block goes under ' + MAKE_ROOM_CONFIG.minBlockMin + ' min. ' +
      'Saved to Outlook and Splose when you create the appointment.' +
      '<br><button type="button" class="bsp-route-btn" data-route="squeeze-off">Keep the blocks as they are</button></div>' +
    '</div>';
}

/* PURE — a typed cut for one Make room block. Whole minutes only, and no
   more than the block can give: its length less the minimum it keeps.
   row: { label, startMin, endMin, maxCutMin } → { ok, value } | { ok: false, error } */
function validateSqueezeCut(raw, row) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t) return { ok: false, error: 'Enter the minutes to take off — 0 to leave it as it is.' };
  if (!/^\d+$/.test(t)) return { ok: false, error: 'Use whole minutes, like 10.' };
  const n = parseInt(t, 10);
  const len = row ? row.endMin - row.startMin : 0;
  const max = row ? row.maxCutMin : 0;
  if (n > max) {
    return { ok: false, error: max > 0
      ? 'At most ' + max + ' min can come off — this block is ' + len + ' min and keeps at least ' + MAKE_ROOM_CONFIG.minBlockMin + '.'
      : 'This block is ' + len + ' min — it is already at the ' + MAKE_ROOM_CONFIG.minBlockMin + '-min minimum.' };
  }
  return { ok: true, value: n };
}
function _bspSqueezeRow(id) {
  return ((BOOKING_ROUTE.squeezePlan || {}).blocks || []).find(x => x.id === id) || null;
}
function _bspShowCutError(input, error) {
  const err = document.getElementById('bsp-sq-err-' + input.dataset.id);
  input.setAttribute('aria-invalid', error ? 'true' : 'false');
  input.classList.toggle('is-invalid', !!error);
  if (err) { err.textContent = error || ''; err.hidden = !error; }
}
/* Typing checks as it goes; Enter or leaving the field applies a valid value
   (the block is then set, like a −/+), Escape puts the shown value back. */
document.addEventListener('input', e => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains('bsp-sq-input')) return;
  const v = validateSqueezeCut(t.value, _bspSqueezeRow(t.dataset.id));
  _bspShowCutError(t, v.ok ? '' : v.error);
});
document.addEventListener('keydown', e => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains('bsp-sq-input')) return;
  if (e.key === 'Enter') { e.preventDefault(); _bspApplyCut(t, true); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); t.value = t.dataset.was || '0'; _bspShowCutError(t, ''); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t && t.classList && t.classList.contains('bsp-sq-input')) _bspApplyCut(t);
});
function _bspApplyCut(input, keepFocus) {
  const sq = BOOKING_ROUTE.squeeze;
  const row = _bspSqueezeRow(input.dataset.id);
  if (!sq || !row) return;
  const v = validateSqueezeCut(input.value, row);
  if (!v.ok) { _bspShowCutError(input, v.error); return; }   // nothing applied until it makes sense
  if (v.value === row.cutMin && row.locked) return;
  sq.cuts[input.dataset.id] = v.value;
  const id = input.dataset.id;
  runBspRoutePreview();
  // Enter redrew the editor under the cursor: keep the clinician's place.
  if (keepFocus) {
    const next = Array.from(document.querySelectorAll('#bsp-route-status .bsp-sq-input')).find(x => x.dataset.id === id);
    if (next) { try { next.focus(); next.select(); } catch (_) {} }
  }
}

/* Create appointment: the shortened blocks are saved exactly as a drag or an
   edge-resize is — window.commitMove, whose splose-sync wrapper PATCHes the
   event (Outlook write-back + the Splose queue) and registers a Cmd+Z step.
   Resolves once every save has answered, so the calendar reload that follows
   the booking reads the new times. Returns how many blocks changed. */
/* Apply a Make room plan's blocks (planMakeRoom().blocks) exactly as a drag
   or an edge-resize is saved: window.commitMove, whose splose-sync wrapper
   PATCHes each event (Outlook write-back + the Splose queue) and registers a
   Cmd+Z step. Shared by booking (bspCommitSqueeze) and the traffic alert.
   Resolves once every save has answered → { done, failed, changed }. */
async function applyMakeRoomBlocks(blocks) {
  const changed = (blocks || []).filter(b => b.newStartMin !== b.startMin || b.newEndMin !== b.endMin);
  if (typeof window.commitMove !== 'function') return { done: 0, failed: changed.length, changed };
  const saves = [];
  let done = 0;
  // Earliest first: every block only shrinks or moves up, into time the one
  // before it has just given back, so nothing overlaps on the way.
  for (const b of changed) {
    const s = window.SESSIONS && window.SESSIONS[b.id];
    if (!s || !s.element) continue;
    const prev = window.pendingMove;
    const pm = { id: b.id, day: s.day, startMin: b.newStartMin, duration: b.newEndMin - b.newStartMin,
                 impact: { verdict: 'ok', impacts: [] }, quiet: true };
    window.pendingMove = pm;
    try { window.commitMove(); done++; } finally { window.pendingMove = prev; }
    if (pm.persisted) saves.push(pm.persisted);
  }
  const results = await Promise.all(saves.map(p => Promise.resolve(p).catch(() => null)));
  return { done, failed: results.filter(r => !r || !r.ok).length, changed };
}
async function bspCommitSqueeze() {
  const sq = BOOKING_ROUTE.squeeze, room = BOOKING_ROUTE.squeezePlan;
  BOOKING_ROUTE.squeeze = null; BOOKING_ROUTE.squeezePlan = null; BOOKING_ROUTE.squeezeOffer = null;
  if (!sq || !room || typeof window.commitMove !== 'function') return 0;
  const { done, failed, changed } = await applyMakeRoomBlocks(room.blocks);
  if (done && typeof showToast === 'function' && !failed) {
    const fmt = (m) => (typeof fmtTime === 'function') ? fmtTime(Math.floor(m / 60), m % 60) : _hhmm(m);
    showToast('Made room — ' + done + ' block' + (done === 1 ? '' : 's') + ' shortened',
      changed.map(b => b.label + ' ' + fmt(b.newStartMin) + '–' + fmt(b.newEndMin)).join(' · '));
  } else if (failed && typeof showToast === 'function') {
    showToast('Some blocks were not shortened', 'The appointment is booked. Check the blocks before it on the calendar.', 'warn');
  }
  return done;
}

/* Booking for someone else (owner/admin picked another therapist)? */
function _bspForOtherTherapist() {
  try {
    // eslint-disable-next-line no-undef
    const t = (typeof _bspSelectedTherapist !== 'undefined') ? _bspSelectedTherapist : null;
    const me = window.APP_USER && window.APP_USER.id;
    return !!(t && t.userId && me && String(t.userId) !== String(me));
  } catch (_) { return false; }
}
function _bspClientName() {
  const p = (typeof BOOKING_STATE !== 'undefined' && BOOKING_STATE && BOOKING_STATE.selectedPatient) || null;
  return (p && ([p.first, p.last].filter(Boolean).join(' ') || p.name)) || 'this client';
}
/* Where the previous stop's own legs end (its drive home / onward), or null. */
function _bspPredLegsEnd(day, predS) {
  if (!predS || !predS.id || typeof DAY_SEGMENTS === 'undefined') return null;
  const segs = DAY_SEGMENTS.get(day) || [];
  const ends = segs.filter(x => x.kind !== 'gap' && x.fromSessionId === predS.id).map(x => x.endMin);
  return ends.length ? Math.max.apply(null, ends) : null;
}
/* Hide the previous stop's legs the proposal replaces. Via home, its drive
   home (the day's end leg, or the return of a via-home gap) stays. */
function _bspReplaceLegsOf(predS, viaHome) {
  if (!predS || !predS.id) return;
  document.querySelectorAll('.travel-overlay[data-from-session="' + String(predS.id).replace(/"/g, '') + '"]:not(.preview)').forEach(el => {
    const homeLeg = el.classList.contains('end') || el.dataset.via === 'home-return';
    if (!(viaHome && homeLeg)) el.classList.add('suppressed');
  });
}
/* The day's drive home, moved to after the proposal when it is the last
   stop. Where the day ends is what the previous stop said (the new session
   inherits it on Create), else the day's base. A cached route or the table
   estimate — a preview never spends a Routes call; Create routes it for real. */
function _bspPreviewHomeAfter(col, day, predS, toKey, endMin) {
  const later = sessionsForDay(day).some(x => x !== predS && !isTravelBlock(x) && isPhysicalStop(x) && sessionEndMin(x) > endMin);
  if (later) return;
  const endPt = resolveTravelPoint(predS ? sessionTravelOverride(predS, 'after') : null, day) || dayAnchorBase(day);
  const endKey = endPt && !endPt.remote && !endPt.unset ? (endPt.addr || endPt.suburb) : null;
  if (!endKey || canonAddr(endKey) === canonAddr(toKey)) return;
  const cached = ROUTE_CACHE.get(routeKey(toKey, endKey, 'driving'));
  const min = isFresh(cached) ? cached.durationMin : estimateTravelMinFromTable(toKey, endKey);
  if (!(min > 0)) return;
  _previewLeg(col, endMin, endMin + min, 'home-after',
    _legLabelHtml(min, endPt.label || 'Home'),
    'Drive home after this appointment ≈ ' + min + ' min');
}

/* For the proposal: go home between the last stop and it? { mode, available,
   home, baseKey, base, toBase, fromBase }. Estimates decide (no routing call);
   the leg shown is still routed for real. */
function _bspHomePlan(day, pred, toKey, startMin) {
  const mode = BOOKING_ROUTE.viaMode || 'auto';
  const base = dayAnchorBase(day);
  const baseKey = base && !base.unset && !base.remote ? (base.addr || base.suburb) : null;
  const out = { mode, available: false, home: false, baseKey, base, toBase: 0, fromBase: 0 };
  if (!baseKey || !pred || !pred.fromKey || !toKey) return out;
  // Booked at home (the Home chip, 18 Oct 2026): the drive home after the
  // last stop is the only travel — the proposal starts from home, no drive.
  if (canonAddr(baseKey) === canonAddr(toKey) && canonAddr(baseKey) !== canonAddr(pred.fromKey)) {
    return Object.assign(out, { home: true, atHome: true, toBase: travelMinutes(pred.fromKey, baseKey), fromBase: 0 });
  }
  if (canonAddr(baseKey) === canonAddr(pred.fromKey) || canonAddr(baseKey) === canonAddr(toKey)) return out;
  out.available = true;
  out.toBase = travelMinutes(pred.fromKey, baseKey);
  out.fromBase = travelMinutes(baseKey, toKey);
  // Direct unless the therapist picks Via home — no automatic trip home, even
  // for a long gap (owner rule 19 Nov 2026, applied to booking 21 Nov: T-03).
  // Via home stays one click away on the status line's switch.
  out.home = mode === 'home';
  return out;
}
/* After Create: an explicit "go direct" / "go home" becomes the previous
   stop's choice for the gap, so the calendar keeps showing what was booked. */
function bspCommitBetweenChoice() {
  // Only the clinician's own pick is kept. Left alone the gap is Direct,
  // which is what the calendar draws anyway, so nothing is saved (T-03).
  // A held "travel earlier, do it there" replaces the gap's Direct / Via home question.
  if (BOOKING_ROUTE.relocate) { BOOKING_ROUTE.viaMode = 'auto'; BOOKING_ROUTE.shownMode = null; return; }
  const mode = BOOKING_ROUTE.viaMode !== 'auto' ? BOOKING_ROUTE.viaMode : null;
  const id = BOOKING_ROUTE.lastPredId;
  BOOKING_ROUTE.viaMode = 'auto';
  BOOKING_ROUTE.shownMode = null;
  if ((mode === 'direct' || mode === 'home') && id) return setBetweenTravel(id, mode);
  return null;
}

/* Retry / manual-timing buttons in the status line. */
document.addEventListener('click', e => {
  const b = e.target && e.target.closest && e.target.closest('[data-route]');
  if (!b || !b.closest('#bsp-route-status')) return;
  if (b.dataset.route === 'retry') { BOOKING_ROUTE.manualTiming = false; runBspRoutePreview({ fresh: true }); }
  if (b.dataset.route === 'manual') { BOOKING_ROUTE.manualTiming = true; runBspRoutePreview(); }
  if (b.dataset.route === 'direct' || b.dataset.route === 'home') { BOOKING_ROUTE.viaMode = b.dataset.route; runBspRoutePreview(); }
  if (b.dataset.route === 'relocate' && BOOKING_ROUTE.relocateOffer) {
    const o = BOOKING_ROUTE.relocateOffer;
    BOOKING_ROUTE.relocate = Object.assign({}, o);
    BOOKING_ROUTE.squeeze = null;
    const el = document.getElementById('bsp-start');
    if (el && el.value !== _hhmm(o.desiredStartMin)) {
      el.value = _hhmm(o.desiredStartMin);
      if (typeof window.bspOnStartChange === 'function') window.bspOnStartChange();
      else el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    runBspRoutePreview();
  }
  if (b.dataset.route === 'relocate-off') { BOOKING_ROUTE.relocate = null; runBspRoutePreview(); }
  if (b.dataset.route === 'squeeze' && BOOKING_ROUTE.squeezeOffer) {
    const o = BOOKING_ROUTE.squeezeOffer;
    BOOKING_ROUTE.squeeze = { day: o.day, desiredStartMin: o.desiredStartMin, cuts: {} };
    const el = document.getElementById('bsp-start');
    if (el && el.value !== _hhmm(o.desiredStartMin)) {
      // Booking on from a stop moved the start for the drive: put back the
      // time the room is being made for.
      el.value = _hhmm(o.desiredStartMin);
      if (typeof window.bspOnStartChange === 'function') window.bspOnStartChange();
      else el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    runBspRoutePreview();
  }
  const sq = BOOKING_ROUTE.squeeze;
  if (sq && /^squeeze-/.test(b.dataset.route)) {
    if (b.dataset.route === 'squeeze-off') BOOKING_ROUTE.squeeze = null;
    if (b.dataset.route === 'squeeze-even') sq.cuts = {};
    if (b.dataset.route === 'squeeze-step') {
      // The step starts from what the block shows, and from then on that
      // block keeps its value; the others re-share what is still needed.
      const row = ((BOOKING_ROUTE.squeezePlan || {}).blocks || []).find(x => x.id === b.dataset.id);
      const cap = row ? row.maxCutMin : 0;
      sq.cuts[b.dataset.id] = Math.min(cap, Math.max(0, (row ? row.cutMin : 0) + Number(b.dataset.delta || 0)));
    }
    runBspRoutePreview();
  }
  if (b.dataset.route === 'earliest' && BOOKING_ROUTE.suggestedStartMin != null) {
    // Same path as typing the time: the panel, the proposal and the end follow.
    const el = document.getElementById('bsp-start');
    if (el) {
      el.value = _hhmm(BOOKING_ROUTE.suggestedStartMin);
      if (typeof window.bspOnStartChange === 'function') window.bspOnStartChange();
      else el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
});

// Hook the panel: every timing / location change re-runs the preview.
(function installBspTravelPreview() {
  const wrap = (name, after) => {
    const orig = window[name];
    if (typeof orig !== 'function' || orig.__travelWrapped) return;
    const w = function () { const out = orig.apply(this, arguments); try { after(); } catch (e) { /* preview only */ } return out; };
    w.__travelWrapped = true; window[name] = w;
  };
  const run = () => setTimeout(bspTravelPreview, 0);
  wrap('_bspUpdateLivePreview', run);
  wrap('clearPreviewBlocks', clearBspTravelPreview);
  // A clinician-chosen start (typed, or a dragged proposal) is kept if the drive allows it.
  wrap('bspOnStartChange', () => { BOOKING_ROUTE.manualStart = true; BOOKING_ROUTE.lastClamp = null; });
  document.addEventListener('input',  e => { if (e.target && e.target.id === 'bsp-location') run(); });
  // Leaving the start field applies the earliest-start check to what was typed.
  document.addEventListener('focusout', e => { if (e.target && e.target.id === 'bsp-start') run(); });
  document.addEventListener('change', e => { if (e.target && (e.target.id === 'bsp-location' || e.target.id === 'bsp-location-unsure')) run(); });
})();

/* After a stop is booked: the new session inherits the predecessor's `after`
   (where the day was going to end), so the chain forms without another step.
   The predecessor keeps its own answer — if the stop is later cancelled, the
   day closes back to where it used to. */
async function applyTravelChainAfterBooking(newDbId, ctx) {
  if (!newDbId || !ctx) return;
  const pred = (ctx.sessionId && window.SESSIONS ? window.SESSIONS[ctx.sessionId] : null) || _sessionByDbId(ctx.dbId);
  const inherit = pred ? inheritableAfter(pred) : null;
  if (!inherit) return; // the day default carries over on its own
  try {
    await fetch('/api/events/' + encodeURIComponent(newDbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ before: null, after: inherit }),
    });
  } catch (e) { /* best effort — the default is the same base most days */ }
}

/* PURE — free-slot search for a travel leg of `len` minutes (4 Oct 2026).
   A leg sits as CLOSE to its appointment as it can: a 10-minute drive into a
   12:00 session after an 11:30 one is 11:50–12:00, not the whole half hour.
   `busy` is [{ startMin, endMin }] — other events the leg must not cover (a
   telehealth taken in the gap). Returns the slot, or null if none fits. */
function latestFreeSlot(endBy, floorMin, len, busy) {
  let end = endBy;
  for (let guard = 0; guard < 100; guard++) {
    const start = end - len;
    if (floorMin != null && start < floorMin) return null;
    const hit = (busy || []).filter(b => b.startMin < end && b.endMin > start);
    if (!hit.length) return { startMin: start, endMin: end };
    end = Math.min.apply(null, hit.map(b => b.startMin));
  }
  return null;
}
function earliestFreeSlot(startAt, len, busy, ceilMin) {
  let start = startAt;
  for (let guard = 0; guard < 100; guard++) {
    if (ceilMin != null && start + len > ceilMin) return null;
    const hit = (busy || []).filter(b => b.startMin < start + len && b.endMin > start);
    if (!hit.length) return { startMin: start, endMin: start + len };
    start = Math.max.apply(null, hit.map(b => b.endMin));
  }
  return null;
}

/* PURE — when a travel leg sits on the calendar. The leg itself (who, from
   where, to where, how long) is computed; only its time is the therapist's.
     arrival legs ('start', 'between'): auto = arrive as the next stop starts
       — the latest free slot before it, never before the previous physical
       stop ends (floorMin); offsetMin is minutes from the next stop's START.
     the leg home ('end'): auto = leave as the last physical stop ends — the
       earliest free slot after it; offsetMin is minutes from its END.
   `busy` are the other events the automatic time steps around (a telehealth
   in the gap); when nothing fits the leg hugs its appointment and is tight.
   A dragged leg keeps its offset — it moves with its appointment and never
   snaps back to the automatic time. */
function placeTravelLeg(input) {
  const i = input || {};
  const travel = Math.max(0, Math.round(Number(i.travelMin) || 0));
  const anchor = Number(i.anchorMin) || 0;
  const manual = i.offsetMin != null && Number.isFinite(Number(i.offsetMin));
  const busy = i.busy || [];
  let start, tight = false;
  if (i.kind === 'end') {
    if (manual) start = anchor + Number(i.offsetMin);
    else { const slot = earliestFreeSlot(anchor, travel, busy, 24 * 60); start = slot ? slot.startMin : anchor; }
    tight = start < anchor;                       // leaving before the session ends
  } else if (manual) {
    start = anchor + Number(i.offsetMin);
    tight = start + travel > anchor || (i.floorMin != null && start < i.floorMin);
  } else {
    const slot = latestFreeSlot(anchor, i.floorMin, travel, busy);
    if (slot) start = slot.startMin;
    else {
      // No free slot that long: hug the appointment, flagged.
      start = anchor - travel;
      if (i.floorMin != null && start < i.floorMin) start = i.floorMin;
      tight = true;
    }
  }
  return { startMin: start, endMin: start + travel, travelMin: travel, moved: manual, tight };
}

/* Between two physical stops: drive straight to the next client, or go home
   in between (5 Oct 2026)? Exactly those two options (6 Oct 2026): `mode`
   is always 'direct' or 'home'. The session's own choice wins (travel.next);
   with none, the SUGGESTION is home whenever the drive home, a stay of
   TRAVEL_HOME_MIN_STAY minutes and the drive out all fit in the gap
   (`auto` = true marks it as the suggestion, not a third option). The same
   rule bills travel (backend/billing/day-route.js viaBase), so the calendar
   shows what is invoiced. Returns { mode, auto, home|null, toBase, fromBase,
   homeAvailable }. */
const TRAVEL_HOME_MIN_STAY = 30;
/* A before/after answered in "Blocks to review" (source 'block_review',
   19 Nov 2026) also holds between two stops, not only at the day's ends:
   "after: Home" on the earlier stop or "before: Home" on the later one means
   a trip home in that gap, and an address on either is the place gone to.
   Answers saved by Smart Booking keep their old meaning (day ends only). */
function reviewTravelBetween(curr, next) {
  const pick = (s, side) => { const v = sessionTravelOverride(s, side); return v && v.source === 'block_review' ? v : null; };
  const a = curr ? pick(curr, 'after') : null, b = next ? pick(next, 'before') : null;
  const home = (a && a.purpose === 'home') || (b && b.purpose === 'home');
  const place = (a && a.purpose === 'elsewhere' && a) || (b && b.purpose === 'elsewhere' && b) || null;
  return { home: !!home && !place, place };
}
function betweenTravelPlan(curr, next, base) {
  const review = reviewTravelBetween(curr, next);
  const choice = curr && curr.travel && (curr.travel.next === 'direct' || curr.travel.next === 'home') ? curr.travel.next
    : (review.home ? 'home' : null);
  const out = { mode: 'direct', auto: !choice, home: null, toBase: 0, fromBase: 0, homeAvailable: false,
                place: null, toPlace: 0, fromPlace: 0, placeAvailable: false };
  const fromKey = locTravelKey(sessionLocation(curr)), toKey = locTravelKey(sessionLocation(next));
  // Via home is offered only when the drive home, TRAVEL_HOME_MIN_STAY at
  // home and the drive back all fit in the gap (26 Nov 2026). Back-to-back
  // tiles used to get a "Same place" sliver and a home option that could not
  // work. A saved 'home' that no longer fits is still drawn (it is what is
  // billed) and the panel says why (homeShort).
  const gapMin = sessionStartMin(next) - sessionEndMin(curr);
  const homeNeed = (bk) => quietTravelMin(fromKey, bk) + TRAVEL_HOME_MIN_STAY + quietTravelMin(bk, toKey);
  // "Go Somewhere Else" (6 Oct 2026): the place saved as this session's
  // "after" is where the therapist goes next — between two sessions too, not
  // only at the end of the day. It is the way unless Direct / Home has been
  // chosen since (Go Somewhere Else clears that choice when it is saved).
  const ownAfter = curr ? sessionTravelOverride(curr, 'after') : null;
  const placeSpec = ownAfter && ownAfter.purpose === 'elsewhere' ? ownAfter : review.place;
  const place = placeSpec && placeSpec.purpose === 'elsewhere' ? resolveTravelPoint(placeSpec, curr.day) : null;
  if (place) out.placeLabel = place.label || null;
  const placeKey = place ? (place.addr || place.suburb) : null;
  if (place && fromKey && toKey && placeKey) {
    const toPlace = canonAddr(placeKey) === canonAddr(fromKey) ? 0 : travelMinutes(fromKey, placeKey);
    const fromPlace = canonAddr(placeKey) === canonAddr(toKey) ? 0 : travelMinutes(placeKey, toKey);
    out.placeAvailable = true;
    if (!choice) {
      Object.assign(out, { mode: 'elsewhere', auto: false, place: Object.assign({}, place), toPlace, fromPlace });
      // Home stays offered as the other way, so the switch can still flip.
      const bk = base && !base.unset && !base.remote ? (base.addr || base.suburb) : null;
      out.homeAvailable = !!(bk && canonAddr(bk) !== canonAddr(fromKey) && canonAddr(bk) !== canonAddr(toKey) && gapMin >= homeNeed(bk));
      return out;
    }
  }
  const baseKey = base && !base.unset && !base.remote ? (base.addr || base.suburb) : null;
  if (!fromKey || !toKey || !baseKey) return out;
  if (canonAddr(baseKey) === canonAddr(fromKey) || canonAddr(baseKey) === canonAddr(toKey)) return out;
  out.homeNeedMin = homeNeed(baseKey);
  out.gapMin = gapMin;
  out.homeAvailable = gapMin >= out.homeNeedMin;
  out.homeShort = choice === 'home' && !out.homeAvailable;
  // A trip home in between only when the therapist chose it (19 Nov 2026,
  // owner's call): the gap rule used to send them home on its own. "Via home"
  // stays offered on the leg's switch. Only then are the drives home and back
  // priced — about half the Routes calls of a cold week priced a trip nobody
  // takes (21 Nov 2026 audit T-09). The choosers price it when they open.
  if (choice !== 'home') return out;
  const toBase = travelMinutes(fromKey, baseKey), fromBase = travelMinutes(baseKey, toKey);
  if (!(toBase > 0) || !(fromBase > 0)) return out;
  Object.assign(out, { mode: 'home', home: Object.assign({}, base, { baseId: base.baseId || null }), toBase, fromBase });
  return out;
}
/* Online session (owner, 6 Dec 2026 — supersedes 29 Nov "travel stays on the
   calendar"): an online session is not a stop, so its legs go at once and the
   day's route runs past it; the saved change re-prices the invoice (the
   server's dirty-event queue). on: true = online, false = face to face. */
async function setSessionOnline(sessionId, on) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s || !s.dbId) { showToast('Not saved', 'This block has no saved appointment behind it yet.', 'warn'); return false; }
  const prev = Object.assign({}, s.travel || {});
  const next = Object.assign({}, prev);
  if (on) next.online = true; else delete next.online;
  s.travel = next;
  delete s.__loc;
  if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);   // legs redrawn now
  try {
    const r = await fetch('/api/events/' + encodeURIComponent(s.dbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ online: on ? true : null }),
    });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || ('HTTP ' + r.status));
    registerTravelUndo(s, prev, on ? 'Make online' : 'Face to face');
    showToast(on ? 'Online session' : 'Face to face', on ? 'No travel to or from it — you stay where you are.' : 'Travel to and from it is back on the day.');
    if (typeof openBlockDetail === 'function') openBlockDetail(sessionId);
    return true;
  } catch (e) {
    s.travel = prev;
    delete s.__loc;
    if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
    showToast('Could not change the session', e.message, 'warn');
    return false;
  }
}
window.setSessionOnline = setSessionOnline;

/* Save the choice for the gap after this session. mode: 'direct' | 'home' | null (automatic). */
async function setBetweenTravel(sessionId, mode) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s || !s.dbId) { showToast('Not saved', 'This block has no saved appointment behind it yet.', 'warn'); return false; }
  const prev = Object.assign({}, s.travel || {});
  const next = Object.assign({}, prev);
  if (mode) next.next = mode; else delete next.next;
  // A moved return leg belonged to the old plan; start the new one clean.
  delete next.afterOffsetMin;
  s.travel = next;
  if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
  try {
    const r = await fetch('/api/events/' + encodeURIComponent(s.dbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ next: mode || null, afterOffsetMin: null }),
    });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || ('HTTP ' + r.status));
    registerTravelUndo(s, prev, mode === 'direct' ? 'Go straight on' : mode === 'home' ? 'Home in between' : 'Travel between sessions');
    return true;
  } catch (e) {
    s.travel = prev;
    if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
    showToast('Could not change the travel plan', e.message, 'warn');
    return false;
  }
}

function computeDayTravelSegments(day) {
  const sessions = sessionsForDay(day).filter(s => !isTravelBlock(s));
  const segs = [];
  const workS = (typeof WORK_S !== 'undefined' ? WORK_S : 8) * 60;
  const workE = (typeof WORK_E !== 'undefined' ? WORK_E : 18) * 60;
  if (!sessions.length) {
    // Empty day: the whole working window is one free window — the old
    // between-sessions-only algorithm reported ZERO free time on free days.
    segs.push({ day, kind: 'gap', fromLoc: {}, toLoc: {},
      startMin: workS, endMin: workE, travelMin: 0, freeMin: workE - workS,
      fromSessionId: null, toSessionId: null, anchorBaseId: null, cacheKey: '' });
    DAY_SEGMENTS.set(day, segs); return segs;
  }

  const base = dayAnchorBase(day); // base for start/end of day (from Mon-Fri dropdown)
  const offsetOf = (s, side) => {
    const v = s && s.travel ? s.travel[side === 'before' ? 'beforeOffsetMin' : 'afterOffsetMin'] : null;
    return (typeof v === 'number' && Number.isFinite(v)) ? v : null;
  };
  const locOf = (l) => ({ suburb: l.suburb || null, label: l.label, region: l.region, address: l.address || l.addr || null, addr: l.address || l.addr || null });

  // The route: only events that put the therapist somewhere. An event with
  // no address (telehealth, a remote MDT, emails…) leaves them where they
  // were, so travel runs between the physical stops either side of it.
  const stops = sessions.filter(isPhysicalStop);
  // What an automatic leg steps around: every other event on the day.
  const busyFor = (...skip) => sessions.filter(x => skip.indexOf(x) < 0)
    .map(x => ({ startMin: sessionStartMin(x), endMin: sessionEndMin(x) }));

  if (stops.length) {
    // --- start: base → first physical stop ---
    // The first stop may say where the day starts (travel.before).
    const first = stops[0];
    const firstLoc = sessionLocation(first);
    const startPt  = resolveTravelPoint(sessionTravelOverride(first, 'before'), day) || base;
    const baseKey  = startPt.addr || startPt.suburb;
    const firstKey = locTravelKey(firstLoc);
    if (!startPt.remote && baseKey && firstKey && baseKey !== firstKey) {
      // Priced at the time it is driven: it leaves about `plain` before the first stop.
      const tStart = travelAt(baseKey, firstKey, day, sessionStartMin(first) - travelMinutes(baseKey, firstKey));
      const travel = tStart.min;
      if (travel > 0) {
        const at = placeTravelLeg({ kind: 'start', anchorMin: sessionStartMin(first), travelMin: travel, offsetMin: offsetOf(first, 'before'), busy: busyFor(first) });
        segs.push({
          day, kind: 'start',
          fromLoc: { suburb: startPt.suburb, label: startPt.label, region: startPt.region, address: startPt.addr || null, addr: startPt.addr || null },
          toLoc:   locOf(firstLoc),
          startMin: Math.max(0, at.startMin), endMin: at.endMin,
          travelMin: travel, freeMin: 0, moved: at.moved, tight: at.tight,
          autoStartMin: at.moved ? placeTravelLeg({ kind: 'start', anchorMin: sessionStartMin(first), travelMin: travel, busy: busyFor(first) }).startMin : at.startMin,
          fromSessionId: null, toSessionId: first.id,
          ownerSessionId: first.id, ownerSide: 'before',
          anchorBaseId: startPt.baseId || calendarWeekLocations()[day] || 'office',
          overridden: !!sessionTravelOverride(first, 'before'), routeReal: tStart.real,
          cacheKey: routeKey(baseKey, firstKey, 'driving')
        });
      }
    }

    // --- between physical stops (non-physical events in between are skipped) ---
    // Each gap is either a direct drive or a trip home in between
    // (betweenTravelPlan): two legs, curr → home and home → next.
    for (let i = 0; i < stops.length - 1; i++) {
      const curr = stops[i], next = stops[i + 1];
      const from = sessionLocation(curr), to = sessionLocation(next);
      const fromKey = locTravelKey(from), toKey = locTravelKey(to);
      const plan = betweenTravelPlan(curr, next, base);
      if (plan.home || plan.place) {
        // Two legs through a stop: home (via 'home-return' / 'home-out') or
        // the place saved with Go Somewhere Else ('place-in' / 'place-out').
        const atPlace = !plan.home;
        const hb = plan.home || plan.place, homeLoc = { suburb: hb.suburb, label: hb.label, region: hb.region, address: hb.addr || null, addr: hb.addr || null };
        const hbKey = hb.addr || hb.suburb;
        const tTo = (atPlace ? plan.toPlace : plan.toBase) > 0 ? travelAt(fromKey, hbKey, day, sessionEndMin(curr)) : { min: 0, real: false };
        const planFrom = atPlace ? plan.fromPlace : plan.fromBase;
        const tFrom = planFrom > 0 ? travelAt(hbKey, toKey, day, sessionStartMin(next) - planFrom) : { min: 0, real: false };
        const toMin = tTo.min, fromMin = tFrom.min;
        const ret = placeTravelLeg({ kind: 'end', anchorMin: sessionEndMin(curr), travelMin: toMin, offsetMin: offsetOf(curr, 'after'), busy: busyFor(curr, next) });
        const retAuto = ret.moved ? placeTravelLeg({ kind: 'end', anchorMin: sessionEndMin(curr), travelMin: toMin, busy: busyFor(curr, next) }).startMin : ret.startMin;
        if (toMin > 0) segs.push({
          day, kind: 'between', via: atPlace ? 'place-in' : 'home-return', plan: plan.mode, auto: plan.auto, homeAvailable: plan.homeAvailable,
          fromLoc: locOf(from), toLoc: homeLoc,
          startMin: ret.startMin, endMin: ret.endMin, travelMin: toMin, freeMin: 0, backMin: fromMin,
          moved: ret.moved, tight: ret.tight || ret.endMin > sessionStartMin(next), autoStartMin: retAuto,
          fromSessionId: curr.id, toSessionId: null, gapFromSessionId: curr.id, gapToSessionId: next.id,
          ownerSessionId: curr.id, ownerSide: 'after', anchorBaseId: hb.baseId || calendarWeekLocations()[day] || null, routeReal: tTo.real,
          cacheKey: routeKey(fromKey, hb.addr || hb.suburb, 'driving')
        });
        const out = placeTravelLeg({ kind: 'between', anchorMin: sessionStartMin(next), floorMin: ret.endMin, travelMin: fromMin, offsetMin: offsetOf(next, 'before'), busy: busyFor(curr, next) });
        const outAuto = out.moved ? placeTravelLeg({ kind: 'between', anchorMin: sessionStartMin(next), floorMin: ret.endMin, travelMin: fromMin, busy: busyFor(curr, next) }).startMin : out.startMin;
        if (fromMin > 0) segs.push({
          day, kind: 'between', via: atPlace ? 'place-out' : 'home-out', plan: plan.mode, auto: plan.auto,
          fromLoc: homeLoc, toLoc: locOf(to),
          startMin: out.startMin, endMin: out.endMin, travelMin: fromMin, freeMin: 0,
          moved: out.moved, tight: out.tight, autoStartMin: outAuto,
          fromSessionId: null, toSessionId: next.id, gapFromSessionId: curr.id, gapToSessionId: next.id,
          ownerSessionId: next.id, ownerSide: 'before', anchorBaseId: hb.baseId || calendarWeekLocations()[day] || null, routeReal: tFrom.real,
          cacheKey: routeKey(hb.addr || hb.suburb, toKey, 'driving')
        });
        continue;
      }
      const plainMin = travelMinutes(fromKey, toKey);
      // The next stop IS home (18 Oct 2026): the drive is the drive home,
      // leaving when this session ends — not one parked before the session
      // at home, as if the therapist waited at the client's until then.
      const homeKey = base && !base.unset && !base.remote ? (base.addr || base.suburb) : null;
      const goingHome = plainMin > 0 && homeKey && canonAddr(homeKey) === canonAddr(toKey);
      // Home: it leaves when the session ends. Onward: it leaves about `plain` before the next.
      const tLeg = travelAt(fromKey, toKey, day, goingHome ? sessionEndMin(curr) : sessionStartMin(next) - plainMin);
      const travel = plainMin > 0 ? tLeg.min : plainMin;
      if (goingHome) {
        const ret = placeTravelLeg({ kind: 'end', anchorMin: sessionEndMin(curr), travelMin: travel, offsetMin: offsetOf(curr, 'after'), busy: busyFor(curr, next) });
        segs.push({
          // toHome: there is no other way to go — no Direct ⇄ Via home switch
          // (28 Oct 2026: it was drawn here, and a click changed nothing).
          day, kind: 'between', via: 'home-return', plan: 'home', auto: plan.auto, homeAvailable: false, toHome: true,
          fromLoc: locOf(from), toLoc: locOf(to),
          startMin: ret.startMin, endMin: ret.endMin, travelMin: travel, freeMin: 0,
          moved: ret.moved, tight: ret.tight || ret.endMin > sessionStartMin(next),
          autoStartMin: ret.moved ? placeTravelLeg({ kind: 'end', anchorMin: sessionEndMin(curr), travelMin: travel, busy: busyFor(curr, next) }).startMin : ret.startMin,
          fromSessionId: curr.id, toSessionId: null, gapFromSessionId: curr.id, gapToSessionId: next.id,
          ownerSessionId: curr.id, ownerSide: 'after', anchorBaseId: base.baseId || calendarWeekLocations()[day] || null, routeReal: tLeg.real,
          cacheKey: routeKey(fromKey, toKey, 'driving')
        });
        continue;
      }
      if (travel <= 0) {
        // Same place — no drive. Still a choice when home is possible (a
        // morning and an afternoon at one client's), so a slim marker carries
        // the Direct ⇄ switch; it has no time to move and nothing to mirror.
        if (plan.homeAvailable) segs.push({
          day, kind: 'between', via: 'stay', plan: plan.mode, auto: plan.auto, homeAvailable: true,
          fromLoc: locOf(from), toLoc: locOf(to), startMin: sessionEndMin(curr), endMin: sessionEndMin(curr),
          slotEndMin: sessionStartMin(next),
          travelMin: 0, freeMin: 0, moved: false, tight: false, autoStartMin: sessionEndMin(curr),
          fromSessionId: curr.id, toSessionId: next.id, gapFromSessionId: curr.id, gapToSessionId: next.id,
          ownerSessionId: null, ownerSide: null, anchorBaseId: null, cacheKey: ''
        });
        continue;
      }
      const at = placeTravelLeg({ kind: 'between', anchorMin: sessionStartMin(next), floorMin: sessionEndMin(curr),
                                  travelMin: travel, offsetMin: offsetOf(next, 'before'), busy: busyFor(curr, next) });
      segs.push({
        day, kind: 'between', via: null, plan: plan.mode, auto: plan.auto, homeAvailable: plan.homeAvailable,
        fromLoc: locOf(from), toLoc: locOf(to),
        startMin: at.startMin, endMin: at.endMin,
        travelMin: travel, freeMin: 0, moved: at.moved, tight: at.tight,
        autoStartMin: at.moved ? placeTravelLeg({ kind: 'between', anchorMin: sessionStartMin(next), floorMin: sessionEndMin(curr), travelMin: travel, busy: busyFor(curr, next) }).startMin : at.startMin,
        fromSessionId: curr.id, toSessionId: next.id, gapFromSessionId: curr.id, gapToSessionId: next.id,
        ownerSessionId: next.id, ownerSide: 'before',
        anchorBaseId: null, routeReal: tLeg.real,
        cacheKey: routeKey(fromKey, toKey, 'driving')
      });
    }

    // --- end: last physical stop → base ---
    const last = stops[stops.length - 1];
    const lastLoc = sessionLocation(last);
    const lastKey = locTravelKey(lastLoc);
    // The last stop may say where the day ends (travel.after).
    const endPt = resolveTravelPoint(sessionTravelOverride(last, 'after'), day) || base;
    const baseKeyEnd = endPt.addr || endPt.suburb;
    if (!endPt.remote && baseKeyEnd && lastKey && baseKeyEnd !== lastKey) {
      const tEnd = travelAt(lastKey, baseKeyEnd, day, sessionEndMin(last));
      const travel = tEnd.min;
      if (travel > 0) {
        const at = placeTravelLeg({ kind: 'end', anchorMin: sessionEndMin(last), travelMin: travel, offsetMin: offsetOf(last, 'after'), busy: busyFor(last) });
        segs.push({
          day, kind: 'end',
          fromLoc: locOf(lastLoc),
          toLoc:   { suburb: endPt.suburb, label: endPt.label, region: endPt.region, address: endPt.addr || null, addr: endPt.addr || null },
          startMin: at.startMin, endMin: at.endMin,
          travelMin: travel, freeMin: 0, moved: at.moved, tight: at.tight,
          autoStartMin: at.moved ? placeTravelLeg({ kind: 'end', anchorMin: sessionEndMin(last), travelMin: travel, busy: busyFor(last) }).startMin : at.startMin,
          fromSessionId: last.id, toSessionId: null,
          ownerSessionId: last.id, ownerSide: 'after',
          anchorBaseId: endPt.baseId || calendarWeekLocations()[day] || 'office',
          overridden: !!sessionTravelOverride(last, 'after'), routeReal: tEnd.real,
          cacheKey: routeKey(lastKey, baseKeyEnd, 'driving')
        });
      }
    }
  }

  // --- legs the therapist is not driving (29 Oct 2026): right-click › Not
  // driving this. Still computed (so it can be restored where it was), but it
  // blocks no time, is never sent to Outlook and never raises a traffic alert.
  segs.forEach(seg => { if (legIsNotDriven(seg)) seg.skipped = true; });

  // --- free windows (Snapshot report, idle-slot suggestions) ---
  // Time not covered by any event or travel leg: before the day's first
  // commitment, between consecutive commitments, after the last.
  const legs = segs.filter(l => !l.skipped);
  const busy = sessions.map(s => [sessionStartMin(s), sessionEndMin(s), s])
    .concat(legs.map(l => [l.startMin, l.endMin, null]))
    .sort((x, y) => x[0] - y[0]);
  const last0 = sessions[sessions.length - 1];
  let cursor = workS, prevSession = null;
  busy.forEach(([st, en, s]) => {
    if (st - cursor >= 45) {
      segs.push({ day, kind: 'gap', fromLoc: prevSession ? sessionLocation(prevSession) : {}, toLoc: s ? sessionLocation(s) : {},
        startMin: cursor, endMin: st, travelMin: 0, freeMin: st - cursor,
        fromSessionId: prevSession ? prevSession.id : null, toSessionId: s ? s.id : null, anchorBaseId: null, cacheKey: '' });
    }
    if (en > cursor) cursor = en;
    if (s) prevSession = s;
  });
  if (workE - cursor >= 45) {
    segs.push({ day, kind: 'gap', fromLoc: sessionLocation(last0), toLoc: {},
      startMin: cursor, endMin: workE, travelMin: 0, freeMin: workE - cursor,
      fromSessionId: last0.id, toSessionId: null, anchorBaseId: null, cacheKey: '' });
  }

  DAY_SEGMENTS.set(day, segs);
  return segs;
}

/* ---------- Travel + gap overlay renderer ---------- */
function clearDayOverlays(day) {
  const col = document.getElementById('day-' + day);
  if (!col) return;
  col.querySelectorAll('.travel-overlay').forEach(el => el.remove());
}
/* Legs are keyed by their owner and side (or, for a marker with no owner, by
   the stops it joins), and a redraw updates the leg already on screen rather
   than removing and re-adding it. When a route answer lands, the leg eases to
   its real size (CSS, 140 ms) instead of jumping (21 Nov 2026 audit T-14). */
let _LEG_REUSE = null;
function _legKey(seg) {
  return seg.ownerSessionId ? seg.ownerSessionId + '|' + seg.ownerSide
    : [seg.kind, seg.via || '', seg.fromSessionId || '', seg.toSessionId || ''].join('|');
}
function _legElement(seg) {
  const key = _legKey(seg);
  let el = _LEG_REUSE && _LEG_REUSE.get(key);
  if (el) {
    _LEG_REUSE.delete(key);
    const top = el.style.top, height = el.style.height;
    el.removeAttribute('style');
    el.style.top = top; el.style.height = height;      // the geometry it eases from
    ['title', 'tabindex', 'role', 'aria-label'].forEach(a => el.removeAttribute(a));
    Object.keys(el.dataset).forEach(k => { delete el.dataset[k]; });
    el.innerHTML = ''; el.onclick = null; el.__dragged = false;
  } else {
    el = document.createElement('div');
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); showTravelLegMenu(e.clientX, e.clientY, el.__seg); });
  }
  el.__seg = seg; el.__legKey = key;
  return el;
}
function _renderDayLegs(col, segs) {
  const reuse = new Map();
  col.querySelectorAll('.travel-overlay').forEach(el => {
    if (el.__legKey && !el.classList.contains('preview') && !reuse.has(el.__legKey)) reuse.set(el.__legKey, el);
    else el.remove();
  });
  _LEG_REUSE = reuse;
  try { segs.forEach(seg => renderSegmentOverlay(col, seg)); }
  finally { _LEG_REUSE = null; reuse.forEach(el => el.remove()); }
}
/* Pinch zoom (25 Nov 2026): redraw every day's legs at the current HOUR_PX
   from the segments already worked out — no routing, no Outlook / minutes
   sync — so the legs follow the hours frame by frame while the fingers move.
   The pinch's end runs the full refresh once. A leg being dragged is left. */
function redrawTravelLegsFromCache() {
  if (!travelCalculationEnabled()) return;
  document.querySelectorAll('#cal-grid .cal-col[data-day]').forEach(col => {
    const segs = DAY_SEGMENTS.get(col.dataset.day);
    if (!segs || (TRAVEL_DRAG.leg && col.contains(TRAVEL_DRAG.leg))) return;
    _renderDayLegs(col, segs);
  });
}
/* Settings › Enable travel calculation (21 Nov 2026 audit T-12). Off: no legs
   are computed or drawn, nothing is routed, nothing is mirrored to Outlook. */
function travelCalculationEnabled() {
  return !(window.APP_SETTINGS && window.APP_SETTINGS.enableTravelCalculation === false);
}
function refreshDayOverlays(day) {
  const col = document.getElementById('day-' + day);
  if (!col) return;
  if (!travelCalculationEnabled()) {
    col.querySelectorAll('.travel-overlay:not(.preview), .travel-badge').forEach(el => el.remove());
    return;
  }
  // A leg being dragged in this column: redraw when it is let go, or the
  // drag (and its save) is lost under the redraw (audit T-11).
  if (TRAVEL_DRAG.leg && col.contains(TRAVEL_DRAG.leg)) { TRAVEL_DRAG.pendingRefresh = true; return; }
  if (travelDayHasFrozen(day)) ensureFrozenTravel();   // past days and today's driven legs draw their frozen minutes
  const segs = computeDayTravelSegments(day);
  _renderDayLegs(col, segs);
  decorateTravelBadges(day, segs);
  scheduleTravelOutlookSync(day, segs);
  scheduleCalendarMinutes(day, segs);
  // Traffic alerts (travel-alerts.js): today and tomorrow only.
  if (window.TravelAlerts && typeof window.TravelAlerts.check === 'function') { try { window.TravelAlerts.check(day, segs); } catch (_) { /* never break drawing */ } }
  // Clearing the column also removed Smart Booking's proposed travel: put it
  // back (from cache — no new routing call) while the panel is open.
  if (typeof _scheduleBspRepaint === 'function') _scheduleBspRepaint();
}
let _bspRepaintTimer = null;
function _scheduleBspRepaint() {
  const panel = document.getElementById('booking-side-panel');
  if (!panel || !panel.classList || !panel.classList.contains('open')) return;
  clearTimeout(_bspRepaintTimer);
  _bspRepaintTimer = setTimeout(() => { _bspRepaintTimer = null; runBspRoutePreview({ cachedOnly: true }); }, 0);
}

/* Segment-aware renderer. Dispatches by kind so start/between/end/gap
   share a single entry point and the renderer can't drift from the
   segment store. */
function renderSegmentOverlay(col, seg) {
  if (seg.kind === 'gap') {
    // FREE-TIME/GAP OVERLAY REMOVED (2026-08-09, Antony's directive): the
    // green hatched "Free window / Idle gap" bands and cards made the calendar
    // look crowded. Gap SEGMENTS are still computed — the Snapshot report and
    // idle-slot suggestion engine read them from DAY_SEGMENTS. Travel legs are
    // their own segments now, so a gap never draws a drive.
    return;
  }
  // Travel kinds: 'start' | 'between' | 'end'
  // Keep the block inside the day: a long drive home after a late session ran
  // past midnight, stretched the column and left a white band under the grid
  // (29 Sep 2026). The label still carries the full travel time.
  const dayStart = START_H * 60, dayEnd = END_H * 60;
  if (seg.startMin < dayStart || seg.endMin > dayEnd) {
    seg = Object.assign({}, seg, { startMin: Math.max(seg.startMin, dayStart), endMin: Math.min(seg.endMin, dayEnd) });
    if (seg.endMin <= seg.startMin) return;
  }
  const el = _legElement(seg);
  el.className = 'travel-overlay ' + seg.kind + (seg.moved ? ' moved' : '') + (seg.tight ? ' tight' : '');
  // Priced from the suburb table, not a real route (yet): drawn as
  // provisional, so a later change reads as settling (T-19).
  if (seg.routeReal === false && seg.travelMin > 0) el.classList.add('estimate');
  el.style.top    = tToY(Math.floor(seg.startMin/60), seg.startMin%60) + 'px';
  // Always 4 px short of its slot, like a tile, so the gap to the appointment
  // is the same 4 px for every leg (21 Nov 2026 audit T-15). A tiny leg is a
  // bar; it never grows over the neighbouring tile.
  const legH = _legHeightPx(seg.startMin, seg.endMin);
  el.style.height = legH + 'px';
  // Same place, no drive (T-16): a marker inside its own slot, up to 18 px and
  // 4 px clear of the next tile. Back to back (no room) a short gutter bar
  // centred on the boundary — never hidden under, or drawn over, a tile. There
  // is no time for a trip home there, so it carries no switch (the panel has
  // the choice).
  let stayCompact = false;
  if (seg.via === 'stay') {
    const room = ((seg.slotEndMin != null ? seg.slotEndMin : seg.endMin) - seg.startMin) / 60 * HOUR_PX - 4;
    if (room >= 14) el.style.height = Math.min(18, room) + 'px';
    else {
      stayCompact = true;
      el.style.top = (tToY(Math.floor(seg.startMin / 60), seg.startMin % 60) - 8) + 'px';
      el.style.height = '16px';
    }
  }
  if (seg.skipped) {
    // Not driving this: a slim marker where the drive was, to bring it back.
    el.classList.add('skipped');
    el.style.height = '14px';
    el.innerHTML = '<span class="t-label">Not driving · ' + _tpEsc(seg.fromLoc.suburb || seg.fromLoc.label || 'here') + ' → ' + _tpEsc(seg.toLoc.suburb || seg.toLoc.label || 'next stop') + '</span>';
    el.title = 'You are not driving this one — it blocks no time and is not in Outlook. Right-click to drive it after all.';
    el.dataset.ownerSession = seg.ownerSessionId || '';
    el.dataset.ownerSide = seg.ownerSide || '';
    el.onclick = (ev) => { ev.stopPropagation(); openTravelPanel(seg); };
    if (el.parentNode !== col) col.appendChild(el);
    return;
  }
  if (seg.tight) el.style.borderLeftColor = 'var(--danger, #9c3322)';
  // A leg that overlaps an appointment (tight, or a telehealth taken before
  // the drive home) is a slim bar in the column's right gutter: it never
  // covers the tile, and its words are in the title and panel (T-17).
  const overlaps = seg.via !== 'stay' && (typeof SESSIONS !== 'undefined') && sessionsForDay(seg.day).some(x => !isTravelBlock(x) && sessionStartMin(x) < seg.endMin && sessionEndMin(x) > seg.startMin);
  if (overlaps) el.classList.add('overlaps');
  if (stayCompact) el.classList.add('stay-compact');
  const from = seg.fromLoc.label || seg.fromLoc.suburb || 'Base';
  const to   = seg.toLoc.label   || seg.toLoc.suburb   || 'Base';
  // Size tiers (T-15/T-20): under 14 px a bar only; 14–20 px the minutes;
  // from 20 px "Travel 8 min → Suburb" (_legLabelHtml). The origin is the tile above, so the
  // destination is what the leg names; everything else is in the title and
  // the panel. _fitLegText drops parts that do not fit — never the minutes.
  const tier = seg.via === 'stay' ? '' : overlaps ? 't-bar' : _legTier(legH);
  if (tier) el.classList.add(tier);
  el.innerHTML = seg.via === 'stay'
    ? `<span class="t-ico">Same place</span>`
    : tier === 't-bar' ? ''
    : tier === 't-mins' ? `<span class="t-label"><span class="t-min">${seg.travelMin} min</span></span>`
    : _legLabelHtml(seg.travelMin, _legDestName(seg));
  if (seg.via === 'stay') el.classList.add('stay');
  // A drive that does not fit its gap (26 Nov 2026): the bare red gutter bar
  // said nothing. A short note sits on the boundary, in the earlier tile's
  // bottom-right corner, saying what is wrong.
  let flag = null, flagTile = null;
  if (overlaps && seg.tight && seg.kind === 'between' && seg.via !== 'home-out' && seg.via !== 'place-out' && seg.gapFromSessionId && seg.gapToSessionId && window.SESSIONS) {
    const ga = window.SESSIONS[seg.gapFromSessionId], gb = window.SESSIONS[seg.gapToSessionId];
    if (ga && gb) {
      const gap = Math.max(0, sessionStartMin(gb) - sessionEndMin(ga));
      flag = document.createElement('span');
      flag.className = 't-flag';
      // 28 Nov 2026: "Home and back · only 25 min" did not say what was wrong
      // or what to do. A trip home (or to a saved stop) that does not fit now
      // says so in words, with the time it needs, and a click goes direct.
      const viaStop = (seg.via === 'home-return' && !seg.toHome) || seg.via === 'place-in';
      if (viaStop) {
        const need = seg.travelMin + (seg.backMin || 0);
        const where = seg.via === 'place-in' ? (seg.toLoc.label || 'the stop') : 'home';
        const lead = 'No time to go ' + (where === 'home' ? '' : 'to ') + where;
        const detail = 'It needs about ' + need + ' min there and back' + (gap <= 0 ? ' and there is no gap.' : ' and the gap is ' + gap + ' min.');
        // Two short lines: a column is ~140 px and one line would run over the tile.
        flag.classList.add('t-flag-2');
        const l1 = document.createElement('span'); l1.textContent = lead;
        const l2 = document.createElement('span'); l2.textContent = 'Needs ' + need + ' min';
        flag.append(l1, l2);
        flag.dataset.tip = lead + '. ' + detail;
        flag.title = flag.dataset.tip;
        if (ga.dbId) {
          flag.classList.add('t-flag-act');
          const go = document.createElement('span');
          go.className = 't-flag-go';
          go.textContent = 'Go direct';
          l2.append(' · ', go);
          flag.setAttribute('role', 'button');
          flag.tabIndex = 0;
          flag.dataset.tip += ' Click to drive straight to the next client instead (Cmd+Z undoes it).';
          flag.title = flag.dataset.tip;
          flag.setAttribute('aria-label', flag.dataset.tip);
          const goDirect = (e) => { e.stopPropagation(); e.preventDefault(); setBetweenTravel(ga.id, 'direct'); };
          flag.addEventListener('pointerdown', (e) => e.stopPropagation());   // not a leg drag
          flag.addEventListener('click', goDirect);
          flag.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') goDirect(e); });
        }
      } else {
        const what = seg.toHome ? seg.travelMin + ' min drive home' : seg.travelMin + ' min drive';
        flag.textContent = what + ' · ' + (gap <= 0 ? 'no time' : gap < seg.travelMin ? 'only ' + gap + ' min free' : 'no free slot');   // long enough, but other events fill it
      }
      flagTile = ga.element || null;
      el.appendChild(flag);
    }
  }
  const kindLabel = seg.kind === 'start' ? 'Morning drive from' :
                    seg.kind === 'end'   ? 'Evening drive to'    :
                                           'Travel';
  const owner = seg.ownerSessionId && window.SESSIONS ? window.SESSIONS[seg.ownerSessionId] : null;
  const canMove = !!(owner && owner.dbId);
  el.title = seg.via === 'stay' ? 'Same place — no drive.' : `${kindLabel} ${seg.fromLoc.suburb || from} → ${seg.toLoc.suburb || to} ≈ ${seg.travelMin} min.` +
    (seg.moved ? ' Moved by you.' : '') + (seg.tight ? ' Tight — overlaps the appointment.' : '') +
    (canMove ? ' Drag to change when you travel. Click for travel details.' : ' Click for travel details.');
  el.dataset.segJson = JSON.stringify({
    kind: seg.kind, travelMin: seg.travelMin, startMin: seg.startMin, endMin: seg.endMin,
    fromSuburb: seg.fromLoc.suburb || from, toSuburb: seg.toLoc.suburb || to,
    fromLabel: seg.fromLoc.label || from, toLabel: seg.toLoc.label || to,
    fromAddr: seg.fromLoc.addr || '', toAddr: seg.toLoc.addr || ''
  });
  el.dataset.fromSession = seg.fromSessionId || '';
  el.dataset.toSession   = seg.toSessionId   || '';
  el.dataset.ownerSession = seg.ownerSessionId || '';
  el.dataset.ownerSide    = seg.ownerSide || '';
  el.dataset.via          = seg.via || '';
  // The one travel switch (6 Oct 2026): between two clients there are exactly
  // two ways to go, and the leg says which one it is. A click flips it (one
  // Cmd+Z flips it back). It sits on the direct leg, or on the drive home of
  // a via-home gap — one switch per gap.
  const gapFrom = seg.kind === 'between' && seg.via !== 'home-out' && seg.via !== 'place-out' && seg.gapFromSessionId && window.SESSIONS
    ? window.SESSIONS[seg.gapFromSessionId] : null;
  // Never on a drive whose next stop IS home: both ways would be the same drive.
  // Not on a leg too short to hold it — the panel offers the same choice.
  if (tier !== 't-bar' && tier !== 't-mins' && gapFrom && gapFrom.dbId && !seg.toHome && (seg.via === 'home-return' || seg.via === 'place-in' || seg.homeAvailable)) {
    // Via home or via a saved place flips to Direct; Direct flips to home.
    const viaHome = seg.via === 'home-return' || seg.via === 'place-in';
    // Both ways are named and the one taken is filled (26 Nov 2026): the old
    // "Direct ⇄" pill named only the current state and hid the other way.
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 't-switch';
    const stayHere = seg.via === 'stay';
    const optA = stayHere ? 'Stay' : 'Direct';
    const optB = seg.via === 'place-in' ? (seg.toLoc.label || 'Stop') : 'Home';
    sw.innerHTML = '<span class="t-opt' + (viaHome ? '' : ' on') + '">' + optA + '</span>' +
                   '<span class="t-opt' + (viaHome ? ' on' : '') + '">' + _tpEsc(optB) + '</span>';
    sw.dataset.way = viaHome ? 'home' : 'direct';
    sw.title = viaHome ? 'Going ' + (seg.via === 'place-in' ? 'to ' + (seg.toLoc.label || 'the stop') : 'home') + ' in between. Click to go direct to the next client instead.'
                       : (stayHere ? 'Staying here until the next appointment.' : 'Going direct to the next client.') + ' Click to go home in between instead.';
    sw.setAttribute('aria-label', sw.title);
    sw.addEventListener('pointerdown', (e) => e.stopPropagation());   // not a leg drag, not a create-drag
    sw.addEventListener('click', (e) => { e.stopPropagation(); setBetweenTravel(gapFrom.id, viaHome ? 'direct' : 'home'); });
    el.appendChild(sw);
  }
  el.onclick = (ev) => {
    ev.stopPropagation();
    if (el.__dragged) { el.__dragged = false; return; } // the end of a drag is not a click
    openTravelPanel(seg);
  };
  if (canMove) attachTravelLegDrag(el, seg);
  if (el.parentNode !== col) col.appendChild(el);
  if (flag) _settleLegFlag(flag, flagTile);
  if (stayCompact) { el.innerHTML = ''; }
  else if (tier === 't-full' || seg.via === 'stay') _fitLegText(el);
}
/* A short tile's title reaches its bottom-right corner (a 15-min visit, a
   name wrapping to three lines in a narrow week column), and the no-time note
   sat on top of it (26 Nov 2026 stress week). Where the note would cover the
   tile's words it shrinks to a red "!" that keeps the sentence as its tooltip;
   a click on it opens the travel panel like the leg. Not laid out (a hidden
   column) = left as it is. */
function _settleLegFlag(flag, tile) {
  if (!tile || !flag.getBoundingClientRect || typeof document.createRange !== 'function') return;
  const f = flag.getBoundingClientRect();
  if (!f.width || !f.height) return;
  const hits = (box) => box.right > f.left && box.left < f.right && box.bottom > f.top && box.top < f.bottom;
  const covers = Array.from(tile.querySelectorAll('.s-title, .s-time, .s-sub')).some((t) => {
    const range = document.createRange();
    range.selectNodeContents(t);
    return Array.from(range.getClientRects()).some(hits);
  });
  if (!covers) return;
  const words = flag.dataset.tip || flag.textContent;
  flag.classList.add('compact');
  flag.textContent = '!';
  flag.title = words;
  flag.setAttribute('aria-label', words);
}
/* A leg's drawn height: its slot less the 4 px gap every tile keeps, never
   below a 2 px bar (T-15). Shared by every place that sizes a leg. */
function _legHeightPx(startMin, endMin) {
  return Math.max(2, (endMin - startMin) / 60 * HOUR_PX - 4);
}
function _legTier(h) { return h < 14 ? 't-bar' : h < 20 ? 't-mins' : 't-full'; }
/* One wording for every drive on the grid (28 Nov 2026): "Travel 8 min →
   Harrisdale". The legs used to open with a different word per kind (Start,
   End, Home, From home, To Office) and the booking previews read "8 min ·
   A → B", so no two looked alike. The kind of drive is in the tooltip and
   the panel; the leg says how long and where to. `word` is only ever
   'Travel' or the 'Tight' warning. */
function _legLabelHtml(min, dest, word) {
  return '<span class="t-ico">' + _tpEsc(word || 'Travel') + '</span><span class="t-label"><span class="t-min">' + min +
    ' min</span>' + (dest ? '<span class="t-dest"> → ' + _tpEsc(dest) + '</span>' : '') + '</span>';
}
/* Where a leg goes, in words: a drive that ends at your base (home or a saved
   place) names it — "Home", "Office" — not its suburb, which read like one
   more client stop; any other drive names the suburb it arrives in. */
function _legDestName(seg) {
  const t = seg.toLoc || {};
  const toBase = seg.kind === 'end' || seg.toHome || seg.via === 'home-return' || seg.via === 'place-in';
  if (toBase) return t.label || 'Home';
  return _legPlaceWord(t.suburb) || _legClientName(t.label) || 'next stop';
}
/* An address with no suburb ("6 Elbert Way") comes back from addrSuburb as
   itself, and the leg named a street where every other leg names a suburb
   (28 Nov 2026). Anything that starts with a house number is a street, not a
   place word. */
function _legPlaceWord(sub) {
  const v = String(sub || '').trim();
  return v && !/^\d/.test(v) ? v : '';
}
/* With no suburb to name, the client is the next best word: the location
   label reads "Julie Pitham · 6 Elbert Way" or "Julie Pitham (Haynes)". */
function _legClientName(label) {
  const v = String(label || '').split(' · ')[0].replace(/\s*\(.*\)\s*$/, '').trim();
  return v && !/^\d/.test(v) ? v : '';
}
/* A narrow column cannot hold "Start 8 min → Canning Vale Direct ⇄". Rather
   than an ellipsis eating the destination, drop whole parts in order — the
   Start/End word, then the destination, then the switch (the panel has both) —
   so what remains is always readable and the minutes always show (T-20). */
function _fitLegText(el) {
  const over = () => el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5;
  if (!over()) return;
  // A leg tall enough for two lines wraps first (28 Nov 2026): "Travel
  // 24 min → Piara Waters" on two lines beat a bare "24 min" in a leg with
  // room to spare. Only when wrapping still does not fit are parts dropped.
  if (el.clientHeight >= 28) {
    el.classList.add('t-wrap');
    if (!over()) return;
  }
  el.classList.add('t-no-ico');
  if (!over()) return;
  // The destination goes before the switch (26 Nov 2026): the switch is the
  // only way back from Home on the calendar, and the panel names the place.
  el.classList.add('t-no-dest');
  if (!over()) return;
  el.classList.add('t-no-switch');
}

/* ---------- Travel legs mirrored to Outlook (5 Oct 2026) ----------
   After a day's legs are drawn, the same set goes to PUT /api/travel/
   outlook-sync, which makes Outlook match: one 'Travel' event per leg,
   moved or removed as the legs change — never duplicated (each leg is keyed
   "<appointment id>|before|after", migration 073). The server refuses a day
   unless this view holds exactly the user's own events, so another
   therapist's calendar or a stale view can never delete anything. Nothing
   goes to Splose. Debounced per day; an unchanged set is not resent. */
const TRAVEL_OUTLOOK_SYNC = { timer: null, pending: {}, sent: {}, delayMs: 1500 };
function _perthStamp(dateStr, min) {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
  return dateStr + 'T' + _hhmm(m) + ':00+08:00';
}
/* PURE-ish — the request for a day, or null when there is nothing to say. */
function _titlePlace(loc, fallback) {
  const sub = loc && loc.suburb ? addrSuburb(loc.suburb) : '';
  return sub && !/\d/.test(sub) ? sub : fallback;
}
/* A late drive home is cut at 23:59 in Outlook but keeps its real minutes,
   so the title says it carries on (T-05, owner decision 21 Nov 2026). The
   server keeps 120 characters of a title: the route is shortened, never the
   note, so "(continues past midnight)" always survives. */
const TRAVEL_TITLE_MAX = 120;
const TRAVEL_PAST_MIDNIGHT = ' (continues past midnight)';
function _travelLegTitle(title, pastMidnight) {
  if (!pastMidnight) return title;
  const room = TRAVEL_TITLE_MAX - TRAVEL_PAST_MIDNIGHT.length;
  return (title.length > room ? title.slice(0, room - 1).trimEnd() + '…' : title) + TRAVEL_PAST_MIDNIGHT;
}
function travelOutlookPayload(day, segs) {
  const date = (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES[day] : null;
  if (!date || !window.SESSIONS) return null;
  const seen = sessionsForDay(day).map(s => s.dbId).filter(Boolean).map(String);
  const legs = [];
  (segs || []).forEach(seg => {
    if (seg.kind === 'gap' || seg.skipped || !seg.ownerSessionId || !(seg.travelMin > 0)) return;
    const owner = window.SESSIONS[seg.ownerSessionId];
    if (!owner || !owner.dbId) return;
    // Suburbs only — an Outlook title is visible through calendar sharing, so
    // a client's street never goes in it (T-02). A label is never used.
    const from = _titlePlace(seg.fromLoc, 'previous stop');
    const to = _titlePlace(seg.toLoc, 'next stop');
    const what = seg.via === 'place-in' ? 'Travel to ' + to : seg.via === 'place-out' ? 'Travel from ' + from
      : seg.via === 'home-return' || (seg.kind === 'end') ? 'Travel home' : seg.via === 'home-out' || seg.kind === 'start' ? 'Travel from home' : 'Travel';
    const start = Math.max(0, seg.startMin), end = Math.min(24 * 60 - 1, seg.endMin);
    if (end <= start) return;
    legs.push({
      key: String(owner.dbId) + '|' + seg.ownerSide,
      start: _perthStamp(date, start), end: _perthStamp(date, end),
      title: _travelLegTitle(what + ' · ' + seg.travelMin + ' min · ' + from + ' → ' + to, seg.endMin > 24 * 60 - 1),
      location: seg.toLoc.address || seg.toLoc.addr || seg.toLoc.suburb || '',
    });
  });
  return { date, legs, seenEventIds: seen };
}
/* Is this column's date before today (Perth)? Past days are never mirrored. */
function travelDayIsPast(day) {
  const date = (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES[day] : null;
  if (!date) return false;
  return date < new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth' }).format(new Date());
}
/* A past day is frozen whole; today holds the legs already driven (owner,
   12 Dec 2026: a drive is fixed once its arrival has passed — the server
   decides which, GET /api/travel/calendar-minutes returns only those). */
function travelDayHasFrozen(day) {
  const date = (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES[day] : null;
  if (!date) return false;
  return date <= new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth' }).format(new Date());
}
/* Days waiting to be sent share one debounce: a week's redraw becomes one
   batch request instead of one PUT per day (T-08). The latest legs for a day
   win; the server still checks each day on its own. */
function scheduleTravelOutlookSync(day, segs) {
  if (typeof fetch !== 'function' || !travelCalculationEnabled()) return;
  TRAVEL_OUTLOOK_SYNC.pending[day] = segs;
  clearTimeout(TRAVEL_OUTLOOK_SYNC.timer);
  TRAVEL_OUTLOOK_SYNC.timer = setTimeout(() => {
    const due = TRAVEL_OUTLOOK_SYNC.pending;
    TRAVEL_OUTLOOK_SYNC.pending = {};
    runTravelOutlookSyncDays(Object.keys(due).map(d => [d, due[d]]));
  }, TRAVEL_OUTLOOK_SYNC.delayMs);
}
/* Is this day's travel real enough to write to Outlook? (21 Nov 2026 audit
   T-06/T-07). Everything the legs depend on must have arrived: the work
   schedule (start/end bases — before it loads a day has no start or end leg),
   the calendar's events, every move saved (s.__unsaved), and every leg priced
   by a real route rather than the suburb-table estimate. Until then the day is
   simply not sent; the redraw that follows each arrival sends it. */
function travelMirrorReady(day, segs) {
  if (typeof window.workScheduleLoaded === 'function' && !window.workScheduleLoaded()) return false;
  if (!window.__eventsLoadedOnce) return false;
  if (sessionsForDay(day).some(s => s.__unsaved)) return false;
  return !(segs || []).some(seg => seg.kind !== 'gap' && !seg.skipped && seg.travelMin > 0 && seg.routeReal === false);
}
const TRAVEL_MIRROR_HORIZON_DAYS = 14;   // today + 14 (owner decision 21 Nov 2026); the server enforces it too
/* The request for one day, or null when nothing should be sent: not ready,
   past, beyond the horizon, or the same set already sent. */
function travelOutlookDayRequest(day, segs) {
  if (!travelCalculationEnabled() || !travelMirrorReady(day, segs)) return null;
  const payload = travelOutlookPayload(day, segs);
  if (!payload) return null;
  // Past days are history: the server leaves them alone, so don't ask. Days
  // beyond the horizon are only being browsed: nothing is written for them.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth' }).format(new Date());
  if (payload.date < today) return null;
  const horizon = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth' }).format(new Date(Date.now() + TRAVEL_MIRROR_HORIZON_DAYS * 86400e3));
  if (payload.date > horizon) return null;
  // Ready and still no legs: the day really has no travel, so say so — the
  // server refuses to clear a day's travel without this.
  if (!payload.legs.length) payload.confirmEmpty = true;
  const sig = JSON.stringify(payload);
  if (TRAVEL_OUTLOOK_SYNC.sent[payload.date] === sig) return null;
  return { payload, sig };
}
/* Send the ready days of [[day, segs], …] in one PUT /api/travel/outlook-sync/
   batch. Returns { <date>: { status, body } } for the days sent, or null. */
async function runTravelOutlookSyncDays(entries) {
  const reqs = [], seen = new Set();
  (entries || []).forEach(([day, segs]) => {
    const q = travelOutlookDayRequest(day, segs);
    if (q && !seen.has(q.payload.date)) { seen.add(q.payload.date); reqs.push(q); }
  });
  if (!reqs.length) return null;
  try {
    const r = await fetch('/api/travel/outlook-sync/batch', {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: reqs.map(q => q.payload) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.results)) return null;
    const out = {};
    j.results.forEach(x => {
      const q = reqs.find(q => q.payload.date === x.date);
      if (!q) return;
      // A refusal (not your day, stale view, Outlook off) is final for this
      // exact set — don't hammer; a changed set is tried again. A day the
      // server did not reach is not in the answer and is resent next time.
      if ((x.status >= 200 && x.status < 300) || x.status === 403 || x.status === 409) TRAVEL_OUTLOOK_SYNC.sent[x.date] = q.sig;
      out[x.date] = { status: x.status, body: x.body };
    });
    return out;
  } catch (e) { return null; }
}
/* One day (kept for callers that sync a single day): its { status, body }, or null. */
async function runTravelOutlookSync(day, segs) {
  const q = travelOutlookDayRequest(day, segs);
  if (!q) return null;
  const out = await runTravelOutlookSyncDays([[day, segs]]);
  return (out && out[q.payload.date]) || null;
}

/* ---------- The calendar's leg minutes, kept for invoicing (21 Nov 2026) ----------
   Invoicing bills the minutes the calendar shows for each leg (traffic at
   departure time), not its own lookup. Once a day's legs are all priced by a
   real route, they go to PUT /api/travel/calendar-minutes (one debounced
   batch, like the Outlook mirror). The server keeps a past day as first
   recorded and never rewrites a day already invoiced. Addresses and minutes
   only; nothing about the client. */
const CAL_MINUTES = { pending: {}, sent: {}, timer: null, delayMs: 2500 };
function _legAddr(loc) { return loc ? (loc.address || loc.addr || '') : ''; }
function calendarMinutesPayload(day, segs) {
  const date = (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES[day] : null;
  if (!date || !window.SESSIONS) return null;
  const legs = [];
  (segs || []).forEach(seg => {
    if (seg.kind === 'gap' || seg.skipped || !seg.ownerSessionId || !(seg.travelMin > 0)) return;
    const owner = window.SESSIONS[seg.ownerSessionId];
    const origin = _legAddr(seg.fromLoc), destination = _legAddr(seg.toLoc);
    if (!owner || !owner.dbId || !origin || !destination) return;
    legs.push({ origin, destination, minutes: Math.round(seg.travelMin), ownerEventId: String(owner.dbId), side: seg.ownerSide || null });
  });
  return { date, legs };
}
function scheduleCalendarMinutes(day, segs) {
  if (typeof fetch !== 'function' || !travelCalculationEnabled()) return;
  if (!travelMirrorReady(day, segs)) return;           // every leg priced by a real route, every move saved
  const payload = calendarMinutesPayload(day, segs);
  if (!payload || !payload.legs.length) return;
  const sig = JSON.stringify(payload);
  if (CAL_MINUTES.sent[payload.date] === sig) return;
  CAL_MINUTES.pending[payload.date] = { payload, sig };
  clearTimeout(CAL_MINUTES.timer);
  CAL_MINUTES.timer = setTimeout(async () => {
    const due = Object.values(CAL_MINUTES.pending).slice(0, 7);
    CAL_MINUTES.pending = {};
    if (!due.length) return;
    try {
      const r = await fetch('/api/travel/calendar-minutes', {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: due.map(d => d.payload) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !Array.isArray(j.results)) return;
      let adopted = false;
      j.results.forEach(x => {
        const d = due.find(q => q.payload.date === x.date);
        if (d && x.status !== 500) CAL_MINUTES.sent[x.date] = d.sig;   // refused or kept: final for this set
        // A past day the server just recomputed (an edit after the day): read its frozen legs again.
        if (x.status === 200 && x.body && x.body.recorded != null && FROZEN_TRAVEL.loaded[x.date]) delete FROZEN_TRAVEL.loaded[x.date];
        // Kept (the day is frozen, or invoiced): the server's legs are the day's travel —
        // drawn as they are, never the calendar's own figure beside a different invoice.
        if (x.status === 200 && x.body && x.body.kept && Array.isArray(x.body.legs) && x.body.legs.length && _adoptFrozen(x.date, x.body.legs)) adopted = true;
      });
      if (adopted && typeof scheduleOverlayRefresh === 'function') scheduleOverlayRefresh();
      ensureFrozenTravel();
    } catch (e) { /* offline: the next redraw sends it */ }
  }, CAL_MINUTES.delayMs);
}

/* ---------- Travel badge on each event (4 Oct 2026) ----------
   Travel is an optional function of an event, not a booking type. A small
   badge on the tile says which of three states the event is in:
     on    travel is linked to it (click: the leg's details)
     here  it has an address but no drive (same place as the stop before)
     add   no address — the therapist stays where they were; click to give
           it an address so travel is routed to it */
const TRAVEL_BADGE_SVG = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17h14l-1.5-6.5A2 2 0 0 0 15.6 9H8.4a2 2 0 0 0-1.9 1.5z"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/></svg>';
function travelBadgeState(s, segs) {
  const legs = (segs || []).filter(x => x.kind !== 'gap' && x.via !== 'stay' && (x.ownerSessionId === s.id || x.fromSessionId === s.id || x.toSessionId === s.id));
  if (legs.length) {
    const into = legs.find(x => x.toSessionId === s.id) || legs[0];
    return { state: 'on', leg: into, text: 'Travel linked: ' + legs.map(x => x.travelMin + ' min ' + (x.toSessionId === s.id ? 'from ' + (x.fromLoc.suburb || x.fromLoc.label || 'previous stop') : 'to ' + (x.toLoc.suburb || x.toLoc.label || 'next stop'))).join(', ') + '. Click for details.' };
  }
  if (isPhysicalStop(s)) return { state: 'here', text: 'At ' + (sessionLocation(s).address || sessionLocation(s).suburb) + ' — no drive needed (same place as before).' };
  return { state: 'add', text: 'No address — travel treats you as staying where you were.' + (s.dbId ? ' Click to add an address and route travel here.' : '') };
}
/* Badges are keyed by their tile and updated in place (21 Nov 2026 audit
   P-05): a refresh rewrites a badge's class, tip and target only when they
   changed, and adds no listeners — one delegated set on #cal-grid serves every
   badge. It listens in the capture phase so it stops the press before the
   tile's own drag/open handlers, exactly as the per-badge stopPropagation did
   (capture handlers on document, e.g. precise move, still run first). */
function _bindTravelBadgeClicks() {
  const grid = document.getElementById('cal-grid');
  if (!grid || grid.__travelBadgeBound) return;
  grid.__travelBadgeBound = true;
  const badgeOf = (e) => {
    const b = e.target && e.target.closest ? e.target.closest('.travel-badge') : null;
    return b && b.__tb && grid.contains(b) ? b : null;
  };
  // The tile drags and opens on its own events: the badge keeps its presses.
  ['pointerdown', 'mousedown', 'touchstart'].forEach(t => grid.addEventListener(t, e => { if (badgeOf(e)) e.stopPropagation(); }, true));
  grid.addEventListener('click', async (e) => {
    const b = badgeOf(e);
    if (!b) return;
    e.stopPropagation(); e.preventDefault();
    const st = b.__tb, s = window.SESSIONS && window.SESSIONS[st.id];
    if (st.state === 'on' && st.leg) { openTravelPanel(st.leg); return; }
    if (st.state === 'add' && s && s.dbId) {
      const ask = typeof portalPrompt === 'function' ? portalPrompt : (m, d) => Promise.resolve(window.prompt(m, d));
      const addr = await ask('Where is this? An address moves you there for travel; leave it empty to stay where you were.', '');
      if (addr && String(addr).trim()) saveSessionAddress(s.id, String(addr).trim());
    }
  }, true);
}
function decorateTravelBadges(day, segs) {
  _bindTravelBadgeClicks();
  sessionsForDay(day).forEach(s => {
    const el = s.element;
    if (!el || !el.isConnected) return;
    const old = el.querySelector('.travel-badge');
    if (isTravelBlock(s) || s.type === 'leave' || s.cancelled) { if (old) old.remove(); return; }
    const st = travelBadgeState(s, segs);
    let b = old;
    if (!b) {
      b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = TRAVEL_BADGE_SVG;
    }
    const cls = 'travel-badge tb-' + st.state;
    if (b.className !== cls) b.className = cls;
    if (b.title !== st.text) { b.title = st.text; b.setAttribute('aria-label', st.text); }
    b.__tb = { id: s.id, state: st.state, leg: st.leg || null };
    if (!old) el.appendChild(b);
  });
}

/* ---------- Movable travel (4 Oct 2026) ----------
   A leg's TIME is the therapist's; its association (owner appointment,
   client, origin, destination, duration) is computed and never touched. A
   drag stores minutes from the owner's start (arrival) or end (leg home) on
   the owner (custom_metadata.travel.beforeOffsetMin / afterOffsetMin), so
   the leg moves with its appointment, survives reloads, and is never
   duplicated — there is still exactly one leg per owner and side. */
const TRAVEL_DRAG_STEP_MIN = 5;
function travelLegAnchorMin(seg) {
  const owner = seg && seg.ownerSessionId && window.SESSIONS ? window.SESSIONS[seg.ownerSessionId] : null;
  if (!owner) return null;
  return seg.ownerSide === 'after' ? sessionEndMin(owner) : sessionStartMin(owner);
}
/* Save a leg's time. offsetMin null = back to the calculated time. */
async function setTravelTiming(sessionId, side, offsetMin) {
  const s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s || !s.dbId) { showToast('Not saved', 'This block has no saved appointment behind it yet.', 'warn'); return false; }
  const key = side === 'after' ? 'afterOffsetMin' : 'beforeOffsetMin';
  const prev = Object.assign({}, s.travel || {});
  const next = Object.assign({}, prev);
  if (offsetMin == null) delete next[key]; else next[key] = Math.round(offsetMin);
  s.travel = next;                                   // optimistic: no snap-back while saving
  const hadFocus = document.activeElement && document.activeElement.dataset &&
    document.activeElement.dataset.ownerSession === String(sessionId) && document.activeElement.dataset.ownerSide === side;
  if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
  if (hadFocus) {                                    // keyboard moves keep their place
    const again = document.querySelector('.travel-overlay[data-owner-session="' + String(sessionId).replace(/"/g, '') + '"][data-owner-side="' + side + '"]');
    if (again) again.focus();
  }
  try {
    const r = await fetch('/api/events/' + encodeURIComponent(s.dbId) + '/travel', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: offsetMin == null ? null : Math.round(offsetMin) }),
    });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || ('HTTP ' + r.status));
    registerTravelUndo(s, prev, 'Travel leg moved');
    return true;
  } catch (e) {
    s.travel = prev;
    if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
    showToast('Could not move travel', e.message, 'warn');
    return false;
  }
}
function _commitLegMove(seg, newStartMin) {
  const anchor = travelLegAnchorMin(seg);
  if (anchor == null) return;
  // Dropped back on the calculated time: forget the manual time.
  const offset = newStartMin === seg.autoStartMin ? null : newStartMin - anchor;
  setTravelTiming(seg.ownerSessionId, seg.ownerSide, offset);
}
function attachTravelLegDrag(el, seg) {
  el.classList.add('movable');
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', el.title + ' Arrow keys move it by ' + TRAVEL_DRAG_STEP_MIN + ' minutes.');
  // A redrawn leg keeps its element (_legElement), so the handlers are bound
  // once and read the leg's current segment from el.__seg.
  if (el.__dragBound) return;
  el.__dragBound = true;
  if (!el.__seg) el.__seg = seg;
  const movable = () => el.classList.contains('movable');
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !movable()) return;
    e.stopPropagation();                             // not the column's create-drag
    drag = { y: e.clientY, top: parseFloat(el.style.top) || 0, moved: false, id: e.pointerId };
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* jsdom */ }
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < 4) return;
    drag.moved = true;
    el.classList.add('dragging');
    TRAVEL_DRAG.leg = el;
    const stepPx = TRAVEL_DRAG_STEP_MIN / 60 * HOUR_PX;
    el.style.top = (drag.top + Math.round(dy / stepPx) * stepPx) + 'px';
  });
  // Let go (or cancelled): a redraw held back during the drag runs now.
  const release = () => {
    if (TRAVEL_DRAG.leg !== el) return;
    TRAVEL_DRAG.leg = null;
    if (TRAVEL_DRAG.pendingRefresh && !TRAVEL_DRAG.active) { TRAVEL_DRAG.pendingRefresh = false; scheduleOverlayRefresh(); }
  };
  const end = (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    el.classList.remove('dragging');
    release();
    try { el.releasePointerCapture(d.id); } catch (_) { /* jsdom */ }
    if (!d.moved) return;
    el.__dragged = true;
    const stepPx = TRAVEL_DRAG_STEP_MIN / 60 * HOUR_PX;
    const steps = Math.round((e.clientY - d.y) / stepPx);
    if (steps) _commitLegMove(el.__seg, el.__seg.startMin + steps * TRAVEL_DRAG_STEP_MIN);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', () => { if (drag) { el.style.top = drag.top + 'px'; el.classList.remove('dragging'); drag = null; release(); } });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    if (!movable()) return;
    e.preventDefault();
    _commitLegMove(el.__seg, el.__seg.startMin + (e.key === 'ArrowUp' ? -1 : 1) * TRAVEL_DRAG_STEP_MIN);
  });
}

function renderTravelOverlay(col, day, curr, next, from, to, gapStart, gapMin, travel) {
  const el = document.createElement('div');
  el.className = 'travel-overlay';
  el.style.top    = tToY(Math.floor(gapStart/60), gapStart%60) + 'px';
  const legacySlotPx = gapMin / 60 * HOUR_PX;
  el.style.height = Math.min(Math.max(12, legacySlotPx - 4), Math.max(4, legacySlotPx - 2)) + 'px';
  const tight = gapMin < travel + 5;
  el.style.borderLeftColor = tight ? 'var(--danger, #9c3322)' : 'var(--accent, #0f7c6c)';
  el.innerHTML = `<span class="t-ico" style="font-size: 10px; font-weight: 600;">Travel</span>
    <span class="t-label">${travel} min · ${from.suburb} → ${to.suburb}</span>`;
  el.title = `Google Maps travel ${from.suburb} → ${to.suburb} ≈ ${travel} min. Gap is ${gapMin} min. Click for directions.`;
  el.onclick = (ev) => {
    ev.stopPropagation();
    const url = mapsLink(from.suburb + ' WA', to.suburb + ' WA');
    showToast('Opening Google Maps…', `${from.suburb} → ${to.suburb} · ~${travel} min drive. (Link: ${url.slice(0, 60)}…)`);
    window.open(url, '_blank', 'noopener');
  };
  col.appendChild(el);
}

/* renderGapOverlay REMOVED (2026-08-09): the free-time/gap overlay no longer
   exists — see the note in renderSegmentOverlay. */

function refreshAllOverlays() {
  // Bases or day locations may have changed: drop every session's cached
  // location so home-based blocks re-anchor, then redraw every rendered column.
  Object.values(window.SESSIONS || {}).forEach(s => { if (s) delete s.__loc; });
  ['mon','tue','wed','thu','fri','sat','sun'].forEach(d => { if (document.getElementById('day-' + d)) refreshDayOverlays(d); });
  applyLeaveShading();
}

/* ---------- Leave days ----------
   A day whose work location is "On leave" is shaded on the calendar (a quiet
   hatch on the column, an "On leave" tag in the header) so it reads as
   unavailable at a glance. Nothing is blocked: booking on a leave day asks
   first (confirmBooking). Client reminders around leave come later. */
function isLeaveDay(day) {
  const wk = calendarWeekLocations();
  return !!(wk && wk[day] === 'leave');
}
function applyLeaveShading() {
  ['mon','tue','wed','thu','fri','sat','sun'].forEach(d => {
    const on = isLeaveDay(d);
    const col = document.getElementById('day-' + d);
    if (col) col.classList.toggle('on-leave', on);
    const head = document.querySelector('.cal-head[data-day="' + d + '"]');
    if (head) {
      head.classList.toggle('on-leave', on);
      let tag = head.querySelector('.leave-tag');
      if (on && !tag) { tag = document.createElement('div'); tag.className = 'leave-tag'; tag.textContent = 'On leave'; head.appendChild(tag); }
      if (!on && tag) tag.remove();
    }
  });
  renderDayLocationPickers();
}

/* ---------- Where am I working? — on each day of the calendar (6 Oct 2026) ----------
   A small picker under each weekday's name: the SAME week My Profile › Work
   locations edits (WORK_LOCATION, keyed by the calendar's week), so a change
   in either place shows in the other and both save the same way. My Profile
   stays the place for bulk set-up (whole week, next week, last month). One
   change = one Cmd+Z step. Disabled until the saved week has loaded, so it
   never shows "Not set" for a day that is set. */
function renderDayLocationPickers() {
  if (typeof WL_DAYS === 'undefined' || typeof LOCATIONS === 'undefined') return;
  const loaded = !window.workScheduleLoaded || window.workScheduleLoaded();
  if (typeof rebuildLocationCatalogue === 'function') rebuildLocationCatalogue();
  const wk = loaded ? calendarWeekLocations() : {};
  WL_DAYS.forEach(d => {
    const head = document.querySelector('.cal-head[data-day="' + d + '"]');
    if (!head) return;
    let wrap = head.querySelector('.day-loc-wrap');
    if (!wrap) {
      wrap = document.createElement('label');
      wrap.className = 'day-loc-wrap';
      wrap.innerHTML = '<span class="day-loc-dot"></span><span class="day-loc-text"></span><svg class="day-loc-caret" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      const sel = document.createElement('select');
      sel.className = 'day-loc';
      // The header itself opens Day View; the picker is not that click.
      ['pointerdown', 'mousedown', 'click'].forEach(t => wrap.addEventListener(t, e => e.stopPropagation()));
      sel.addEventListener('change', () => setDayWorkLocation(d, sel.value));
      wrap.appendChild(sel);
      head.appendChild(wrap);
    }
    const sel = wrap.querySelector('select.day-loc');
    const key = wk[d] || '';
    const loc = key ? LOCATIONS[key] : null;
    const dayName = (typeof WL_DAY_LABEL !== 'undefined' && WL_DAY_LABEL[d]) || d;
    sel.innerHTML = (loaded ? '<option value="">Not set</option>' : '<option value="">Loading…</option>') +
      Object.keys(LOCATIONS).filter(k => k !== 'unset').map(k => {
        const v = LOCATIONS[k];
        return '<option value="' + _tpEsc(k) + '"' + (k === key ? ' selected' : '') +
          (v.comingSoon && k !== key ? ' disabled' : '') + '>' + _tpEsc(v.label || k) + '</option>';
      }).join('');
    sel.value = key;
    sel.disabled = !loaded;
    wrap.querySelector('.day-loc-text').textContent = !loaded ? 'Loading…' : loc ? (loc.label || key) : 'Set location';
    wrap.querySelector('.day-loc-dot').style.background = loc && loc.color ? loc.color : '';
    wrap.classList.toggle('unset', loaded && !key);
    wrap.classList.toggle('loading', !loaded);
    wrap.title = 'Where you are working on ' + dayName + ' — the same setting as My Profile › Work locations';
    sel.setAttribute('aria-label', 'Work location, ' + dayName);
  });
}
function setDayWorkLocation(day, key, fromUndo, weekKey) {
  // The undo carries the week it changed, even if the calendar moved on since —
  // by KEY, looked up again when it runs. My Profile's loadWorkSchedule swaps in
  // freshly parsed week objects, so a held object could be detached by then and
  // Cmd+Z changed nothing while saying "Undone" (10 Oct 2026).
  const wkKey = weekKey || calendarWeekKey();
  const wk = (weekKey && typeof WORK_LOCATION !== 'undefined')
    ? (WORK_LOCATION[weekKey] || (WORK_LOCATION[weekKey] = {}))
    : calendarWeekLocations();
  const prev = wk[day] || '';
  if ((key || '') === prev) return;
  if (key) wk[day] = key; else delete wk[day];
  if (!fromUndo && window.OpalUndo) {
    const dayName = (typeof WL_DAY_LABEL !== 'undefined' && WL_DAY_LABEL[day]) || day;
    window.OpalUndo.register({ group: 'calendar', label: 'Work location — ' + dayName, undo: async () => setDayWorkLocation(day, prev, true, wkKey) });
  }
  if (typeof renderWorkLocationEditor === 'function') renderWorkLocationEditor();
  if (typeof debouncedSaveWorkSchedule === 'function') debouncedSaveWorkSchedule();
  refreshAllOverlays();   // redraws legs and these pickers
}

function previewAllTravel() {
  // Invalidate cached per-session Splose lookups so edits to bases propagate
  Object.values(SESSIONS).forEach(s => { delete s.__loc; });
  refreshAllOverlays();
  // Count travel legs rendered (the free-time/gap overlay was removed 2026-08-09)
  const legs = document.querySelectorAll('.travel-overlay').length;
  const office = WORK_BASES.office;
  const homesN = (WORK_BASES.homes || []).length;
  const homeSummary = homesN
    ? `${homesN} home base${homesN === 1 ? '' : 's'} (${WORK_BASES.homes.map(h => h.label).join(', ')})`
    : 'no home bases configured';
  showToast('Travel matrix refreshed',
    `${legs} travel leg${legs===1?'':'s'} computed via Google Distance Matrix (sample). Office: ${office.suburb}; ${homeSummary}.`);
}

// ═══════════════════════════════════════════════════════════════
//  TASK #118 — TRAVEL DETAILS PANEL
// ═══════════════════════════════════════════════════════════════

var _travelPanelOpen = false;

function openTravelPanel(seg) {
  if (!seg) return;
  _travelPanelOpen = true;
  document.getElementById('travel-panel-overlay').classList.add('open');
  document.getElementById('travel-panel').classList.add('open');
  _renderTravelPanel(seg);
}

function closeTravelPanel() {
  _travelPanelOpen = false;
  document.getElementById('travel-panel-overlay').classList.remove('open');
  document.getElementById('travel-panel').classList.remove('open');
}

function _renderTravelPanel(seg) {
  var body = document.getElementById('travel-panel-body');
  if (!body) return;

  var from     = seg.fromLoc || {};
  var to       = seg.toLoc   || {};
  var fromSub  = from.suburb || from.label || 'Base';
  var toSub    = to.suburb   || to.label   || 'Destination';
  // Segments carry the street address as `address`; older callers used `addr`.
  var fromAddr = from.address || from.addr || from.formattedAddress || '';
  var toAddr   = to.address   || to.addr   || to.formattedAddress   || '';

  // Determine source type
  var fromSession = seg.fromSessionId ? (window.SESSIONS && window.SESSIONS[seg.fromSessionId]) : null;
  var toSession   = seg.toSessionId   ? (window.SESSIONS && window.SESSIONS[seg.toSessionId])   : null;
  var isOutlook   = (fromSession && isTravelBlock(fromSession)) || (toSession && isTravelBlock(toSession));
  var sourceLabel = isOutlook ? 'Outlook travel block' : 'Calculated by Opal';
  var sourceClass = isOutlook ? 'outlook' : 'calculated';

  // Times
  var depH = Math.floor(seg.startMin / 60), depM = seg.startMin % 60;
  var arrH = Math.floor(seg.endMin   / 60), arrM = seg.endMin   % 60;
  var depT = _tpFmtTime(depH, depM);
  var arrT = _tpFmtTime(arrH, arrM);
  var allotted = seg.endMin - seg.startMin;
  var tight    = seg.tight != null ? !!seg.tight : allotted < seg.travelMin - 5;

  var html = '';

  // Source chip
  html += '<span class="tp-source-chip ' + sourceClass + '">' +
    (isOutlook ? 'Outlook event' : seg.routeReal === false ? 'Estimate — route unavailable' : 'Calculated route') + '</span>';

  // The side panel carries no explanatory sub-text (22 Nov 2026): headings,
  // values and choices only. The reasons stay in code comments.

  if (seg.skipped) {
    html += '<div class="tp-plan-hint tp-skip-note">' +
      '<button type="button" class="tp-plan-opt" data-nodrive-restore>Drive this after all</button></div>';
  }

  // Stat row
  html += '<div class="tp-stat-row">';
  html += '<div class="tp-stat"><div class="tp-stat-val">' + (seg.travelMin || '—') + ' min</div><div class="tp-stat-lbl">Est. travel</div></div>';
  html += '<div class="tp-stat"><div class="tp-stat-val">' + allotted + ' min</div><div class="tp-stat-lbl">Time blocked</div></div>';
  html += '<div class="tp-stat"><div class="tp-stat-val">' + depT + '</div><div class="tp-stat-lbl">Depart</div></div>';
  html += '<div class="tp-stat"><div class="tp-stat-val">' + arrT + '</div><div class="tp-stat-lbl">Arrive</div></div>';
  html += '</div>';

  // Warning if tight
  if (tight && !seg.skipped) {
    html += '<div class="tp-warn-block">';
    html += '<strong>Travel time may be insufficient</strong>';
    html += seg.kind === 'end'
      ? 'This drive starts before the appointment it follows has finished.'
      : 'The ' + seg.travelMin + '-minute drive overlaps the appointment it leads to or the one before it. Move the leg, or the appointment.';
    html += '</div>';
  }

  // Between two sessions: straight to the next client, or home in between.
  var gapFrom = seg.gapFromSessionId && window.SESSIONS ? window.SESSIONS[seg.gapFromSessionId] : null;
  var gapTo   = seg.gapToSessionId && window.SESSIONS ? window.SESSIONS[seg.gapToSessionId] : null;
  var deskTo = gapFrom && gapTo && isDeskWork(gapTo) && !(gapTo.address && isPlaceAddress(gapTo.address));
  if (gapFrom && gapTo && deskTo) {
    // Desk work next (28 Oct 2026): the question is where it happens, not
    // which way to drive — at home (this drive), where I am, or elsewhere.
    var dp = deskWorkPlan(gapTo);
    var deskAt = function (x) { return _tpEsc(_tpFmtTime(x.startH, x.startM || 0) + ' ' + (_stopName(x) || x.title || 'desk work')); };
    html += '<div class="tp-section-title">Travel from ' + deskAt(gapFrom) + ' to Home · ' + deskAt(gapTo) + '</div>';
    html += '<div class="tp-plan-opts tp-desk" data-desk-session="' + _tpEsc(gapTo.id) + '">' +
      '<button type="button" class="tp-plan-opt on" data-desk="home">Do it at home</button>' +
      '<button type="button" class="tp-plan-opt" data-desk="here">Do it here (no drive)</button>' +
      '<button type="button" class="tp-plan-opt" data-desk-else>Somewhere else…</button>' +
      '</div>' +
      '<div class="tp-plan-oneoff tp-desk-else" hidden><input type="text" class="tp-addr" data-desk-addr placeholder="Where will you do it? Type an address" aria-label="Where this desk work happens" autocomplete="off">' +
      '</div>';
  } else if (gapFrom && gapTo && seg.toHome) {
    // The next stop IS home: one drive home, no Direct / Via home choice.
    var homeAt = function (x) { return _tpEsc(_tpFmtTime(x.startH, x.startM || 0) + ' ' + (_stopName(x) || 'session')); };
    html += '<div class="tp-section-title">Travel from ' + homeAt(gapFrom) + ' to Home · ' + homeAt(gapTo) + '</div>';
    html += '<div class="tp-plan-opts tp-between" data-between="' + _tpEsc(gapFrom.id) + '">' +
      '<button type="button" class="tp-plan-opt" data-else-open>Go somewhere else in between</button>' +
      '</div>' +
      '<div class="tp-plan-oneoff tp-else" hidden><input type="text" class="tp-addr" data-else-addr placeholder="Where are you going? Type an address" aria-label="Place to go in between" autocomplete="off">' +
      '</div>';
  } else if (gapFrom && gapTo) {
    var plan = betweenTravelPlan(gapFrom, gapTo, dayAnchorBase(seg.day));
    var goingHome = !!plan.home;
    var placeName = plan.placeAvailable ? plan.placeLabel || 'the saved place' : '';
    // The two appointments either side of the gap, by time: the same client
    // twice in a day read as "Noah Mathew and Noah Mathew".
    var stopAt = function (x) { return _tpEsc(_tpFmtTime(x.startH, x.startM || 0) + ' ' + (_stopName(x) || 'session')); };
    html += '<div class="tp-section-title">Travel from ' + stopAt(gapFrom) + ' to ' + stopAt(gapTo) + '</div>';
    html += '<div class="tp-plan-opts tp-between" data-between="' + _tpEsc(gapFrom.id) + '">' +
      '<button type="button" class="tp-plan-opt' + (plan.mode === 'direct' ? ' on' : '') + '" data-mode="direct">Go direct to ' + _tpEsc(_stopName(gapTo) || 'the next stop') + '</button>' +
      (plan.homeAvailable || plan.mode === 'home' ? '<button type="button" class="tp-plan-opt' + (plan.mode === 'home' ? ' on' : '') + '" data-mode="home">Go home in between</button>' : '') +
      // A saved Go Somewhere Else place is its own way; choosing it clears the
      // Direct / Home choice so the place applies again.
      (plan.placeAvailable ? '<button type="button" class="tp-plan-opt' + (plan.mode === 'elsewhere' ? ' on' : '') + '" data-mode="">Go to ' + _tpEsc(placeName) + ' in between</button>' : '') +
      // A new place, typed here (11 Oct 2026): the drive there and on to the next client are redrawn.
      '<button type="button" class="tp-plan-opt" data-else-open>' + (plan.placeAvailable ? 'Somewhere else…' : 'Go somewhere else in between') + '</button>' +
      '</div>' +
      '<div class="tp-plan-oneoff tp-else" hidden><input type="text" class="tp-addr" data-else-addr placeholder="Where are you going? Type an address" aria-label="Place to go in between" autocomplete="off">' +
      '</div>';
    // Why home is missing, or why the chosen trip home runs into a session
    // (26 Nov 2026): home needs the drive there, TRAVEL_HOME_MIN_STAY at home
    // and the drive back.
    if (plan.homeNeedMin > 0 && plan.homeShort) {
      html += '<div class="tp-home-fit warn">Going home doesn\'t fit any more: it needs about ' + plan.homeNeedMin + ' min and the gap is ' + Math.max(0, plan.gapMin) + ' min. Choose Go direct to fix it.</div>';
    } else if (plan.homeNeedMin > 0 && !plan.homeAvailable) {
      html += '<div class="tp-home-fit">No time to go home in between: that needs about ' + plan.homeNeedMin + ' min and the gap is ' + Math.max(0, plan.gapMin) + ' min.</div>';
    }
  }

  html += _deskHereList(seg);

  // What the leg belongs to, and whose time it keeps. The association is
  // computed from the day; only the time can be moved (drag on the calendar).
  var owner = seg.ownerSessionId && window.SESSIONS ? window.SESSIONS[seg.ownerSessionId] : null;
  if (owner) {
    html += '<div class="tp-section-title">Linked to</div>';
    html += '<div class="tp-linked"><strong>' + _tpEsc(owner.patient || owner.title || 'Appointment') + '</strong></div>';
    if (seg.moved) html += '<div class="tp-timing"><button type="button" class="tp-plan-reset" data-timing="reset">Use calculated time</button></div>';
  }

  // Before / After — the session's own answer to where the day starts or ends.
  // Only the day's ends carry one; between-session legs chain in time order.
  var planSession = seg.kind === 'start' ? toSession : seg.kind === 'end' ? fromSession : null;
  if (planSession && !isTravelBlock(planSession) && planSession.dbId) {
    var side = seg.kind === 'start' ? 'before' : 'after';
    var current = sessionTravelOverride(planSession, side);
    var cur = describeTravelPoint(current, seg.day);
    if (typeof rebuildLocationCatalogue === 'function') rebuildLocationCatalogue();
    var bases = Object.keys(typeof LOCATIONS !== 'undefined' ? LOCATIONS : {}).filter(function (k) { return k !== 'leave' && k !== 'unset' && !LOCATIONS[k].comingSoon; });
    html += '<div class="tp-section-title">' + (side === 'before' ? 'Before this session, coming from' : 'After this session, go to') + '</div>';
    html += '<div class="tp-plan" data-session="' + _tpEsc(planSession.id) + '" data-side="' + side + '">';
    html += '<div class="tp-plan-current">' + _tpEsc(cur) + (current ? ' <button type="button" class="tp-plan-reset" data-plan="reset">Use day default</button>' : '') + '</div>';
    html += '<div class="tp-plan-opts">';
    bases.forEach(function (k) {
      var sel = current && (current.purpose === 'home' ? (resolveTravelPoint(current, seg.day) || {}).baseId === k : current.kind === 'base' && current.id === k);
      html += '<button type="button" class="tp-plan-opt' + (sel ? ' on' : '') + '" data-plan="base" data-key="' + _tpEsc(k) + '">' + _tpEsc(LOCATIONS[k].label || k) + '</button>';
    });
    html += '</div>';
    // A one-off address for this day only — the base itself is left alone.
    html += '<div class="tp-plan-oneoff"><label>' + (side === 'before' ? 'Or start this day from' : 'Or finish this day at') +
      ' <input type="text" class="tp-addr" data-plan="address" autocomplete="off" placeholder="Start typing an address…" value="' + _tpEsc(current && current.kind === 'address' ? current.address : '') + '"></label>' +
      '</div>';
    if (side === 'after') {
      var pts = (window.PATIENTS || []).slice().sort(function (a, b) { return ((a.last || '') + (a.first || '')).localeCompare((b.last || '') + (b.first || '')); });
      html += '<div class="tp-plan-stop"><label>Or add a stop at another client ';
      html += '<select data-plan="stop"' + (pts.length ? '' : ' disabled') + '><option value="">' + (pts.length ? 'Choose from my caseload…' : 'No clients in your caseload yet') + '</option>' +
        pts.map(function (p) { return '<option value="' + _tpEsc(p.id) + '">' + _tpEsc((p.first || '') + ' ' + (p.last || '')) + (p.suburb ? ' · ' + _tpEsc(p.suburb) : '') + '</option>'; }).join('') +
        '</select></label>';
      html += '</div>';
    }
    html += '</div>';
  }

  // Route display
  html += '<div class="tp-section-title">Route</div>';
  html += '<div class="tp-route-block">';

  // Each end: the full address, and for a client session an editable field
  // that changes the client's location on the appointment itself.
  var endHtml = function (sess, loc, sub, addr, role) {
    var h = '<div>';
    var isClient = sess && !isTravelBlock(sess);
    if (isClient) h += '<div class="tp-location-name">' + role + ': ' + _tpEsc(sess.patient || sess.title || 'Session') + '</div>';
    else h += '<div class="tp-location-name">' + _tpEsc(loc.label || sub) + '</div>';
    if (isClient && sess.dbId) {
      h += '<label class="tp-addr-edit">Client location <input type="text" class="tp-addr" data-session-addr="' + _tpEsc(sess.id) + '" autocomplete="off" placeholder="Start typing the client\'s address…" value="' + _tpEsc(addr) + '"></label>';
    } else {
      h += '<div class="tp-location-addr">' + _tpEsc(addr || (sub ? sub + ' WA' : 'Address not set')) + '</div>';
    }
    return h + '</div>';
  };
  html += '<div class="tp-route-row"><div><div class="tp-route-dot from"></div><div class="tp-route-line"></div></div>' + endHtml(fromSession, from, fromSub, fromAddr, 'After') + '</div>';
  html += '<div class="tp-route-row"><div class="tp-route-dot to"></div>' + endHtml(toSession, to, toSub, toAddr, 'Next') + '</div>';

  html += '</div>'; // tp-route-block

  // Missing location warnings
  if (!from.suburb && !from.addr) {
    html += '<div class="tp-warn-block"><strong>Origin address missing</strong>Travel cannot be accurately calculated without a starting address.</div>';
  }
  if (!to.suburb && !to.addr) {
    html += '<div class="tp-warn-block"><strong>Destination address missing</strong>Travel cannot be accurately calculated without a destination address.</div>';
  }

  // Google Maps button
  if (typeof mapsLink === 'function') {
    var mapsUrl = mapsLink(fromAddr || (fromSub + ' WA'), toAddr || (toSub + ' WA'));
    html += '<a class="tp-maps-btn" href="' + mapsUrl + '" target="_blank" rel="noopener">';
    html += '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
    html += 'Open in Google Maps</a>';
  }

  // Travel Logbook link
  html += '<div style="margin-top:12px;text-align:center;">';
  html += '<button onclick="closeTravelPanel();switchTab(\'logbook\')" style="background:none;border:none;color:var(--accent);cursor:pointer;font-size:13px;text-decoration:underline;">View Travel Logbook →</button>';
  html += '</div>';

  body.innerHTML = html;
  _wireTravelPlan(body, seg);
  _wireRouteAddressEdits(body, seg);
  _wireDeskChoices(body, seg);
  var restore = body.querySelector('[data-nodrive-restore]');
  if (restore) restore.addEventListener('click', function () {
    setLegNotDriven(seg, false).then(function (ok) {
      if (!ok) return;
      var again = computeDayTravelSegments(seg.day).find(function (x) { return x.ownerSessionId === seg.ownerSessionId && x.ownerSide === seg.ownerSide; });
      if (again) _renderTravelPanel(again); else closeTravelPanel();
    });
  });
  var between = body.querySelector('.tp-between');
  if (between) _wireBetweenElsewhere(body, between);
  if (between) between.querySelectorAll('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () {
      var fromId = between.getAttribute('data-between'), mode = b.getAttribute('data-mode') || null;
      setBetweenTravel(fromId, mode).then(function (ok) {
        if (!ok) return;
        var o = window.SESSIONS && window.SESSIONS[fromId];
        var again = o ? computeDayTravelSegments(o.day).find(function (x) { return x.gapFromSessionId === fromId; }) : null;
        if (again) _renderTravelPanel(again); else closeTravelPanel();
      });
    });
  });
  var timingReset = body.querySelector('[data-timing="reset"]');
  if (timingReset) timingReset.addEventListener('click', function () {
    setTravelTiming(seg.ownerSessionId, seg.ownerSide, null).then(function (ok) {
      if (!ok) return;
      var o = window.SESSIONS && window.SESSIONS[seg.ownerSessionId];
      var again = o ? computeDayTravelSegments(o.day).find(function (x) { return x.ownerSessionId === seg.ownerSessionId && x.ownerSide === seg.ownerSide; }) : null;
      if (again) _renderTravelPanel(again); else closeTravelPanel();
    });
  });
}

// U-11: the shell's fmtTime is the one display format (follows Settings →
// Time format); the fallback only serves a page without the shell.
function _tpFmtTime(h, m) {
  if (typeof fmtTime === 'function') return fmtTime(h, m);
  var ap = h < 12 ? 'am' : 'pm';
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + ap;
}

// Escape closes travel panel
(function() {
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && _travelPanelOpen) { closeTravelPanel(); }
  });
})();


// ═══════════════════════════════════════════════════════════════
//  FIRST PAINT
//  Was a top-level call at the foot of the shell's work-location section,
//  guarded by `typeof refreshAllOverlays === 'function'`. It lives here now
//  because a deferred module cannot be reached from parse-time code — see
//  THE ONE PARSE-TIME CALL in the header. Paints travel legs onto every day
//  column now that SESSIONS is populated. (The idle-gap/free-window overlay
//  was removed 2026-08-09.)
// ═══════════════════════════════════════════════════════════════
refreshAllOverlays();


/* "Go somewhere else in between" — a new place typed in the panel. Saved
   exactly like Smart Booking's Go Somewhere Else (booking-route.js
   saveAfter): the place becomes this session's "after" with purpose
   'elsewhere', and a Direct / Home choice is cleared so the place is the way.
   Billing mirrors it (backend/billing/day-route.js viaPlace). */
function _wireBetweenElsewhere(body, between) {
  var open = between.querySelector('[data-else-open]');
  var box = body.querySelector('.tp-else');
  var addr = box && box.querySelector('[data-else-addr]');
  if (!open || !box || !addr) return;
  var fromId = between.getAttribute('data-between');
  open.addEventListener('click', function () {
    box.hidden = !box.hidden;
    open.classList.toggle('on', !box.hidden);
    if (!box.hidden) addr.focus();
  });
  var busy = false;
  var apply = function (a, lat, lng, placeId) {
    a = String(a || '').trim();
    if (!a || busy) return;
    busy = true;
    var name = String(addr.dataset.placeName || '').trim();
    var suburb = (typeof addrSuburb === 'function' ? addrSuburb(a) : null) || a;
    var spec = { kind: 'address', address: a, suburb: suburb, label: name && name !== a ? name : suburb, purpose: 'elsewhere' };
    if (placeId) spec.placeId = String(placeId);
    if (lat && lng && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) { spec.lat = Number(lat); spec.lng = Number(lng); }
    setTravelOverride(fromId, 'after', spec).then(function (ok) {
      if (!ok) return false;
      var s = window.SESSIONS && window.SESSIONS[fromId];
      return (s && s.travel && s.travel.next) ? setBetweenTravel(fromId, null) : true;
    }).then(function (ok) {
      busy = false;
      if (!ok) return;
      var o = window.SESSIONS && window.SESSIONS[fromId];
      var again = o ? computeDayTravelSegments(o.day).find(function (x) { return x.gapFromSessionId === fromId; }) : null;
      if (again) _renderTravelPanel(again); else closeTravelPanel();
    });
  };
  if (typeof attachPlacesAutocomplete === 'function') attachPlacesAutocomplete(addr, apply);
  addr.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); apply(addr.value, addr.dataset.lat, addr.dataset.lng, addr.dataset.placeId); }
  });
}

/* Desk work done where the therapist already is, inside this leg's gap (or
   after the day's last stop): each can be moved home with one click. */
function _deskHereList(seg) {
  if (!seg || !window.SESSIONS) return '';
  var fromS = seg.gapFromSessionId ? window.SESSIONS[seg.gapFromSessionId] : (seg.kind === 'end' ? window.SESSIONS[seg.fromSessionId] : null);
  var toS = seg.gapToSessionId ? window.SESSIONS[seg.gapToSessionId] : null;
  if (!fromS) return '';
  var lo = sessionEndMin(fromS), hi = toS ? sessionStartMin(toS) : 24 * 60;
  var rows = sessionsForDay(seg.day).filter(function (x) {
    if (!isDeskWork(x) || (x.address && isPlaceAddress(x.address))) return false;
    var st = sessionStartMin(x);
    if (st < lo || st >= hi) return false;
    var p = deskWorkPlan(x);
    return p.mode === 'here' && p.homeAvailable;
  });
  if (!rows.length) return '';
  var html = '<div class="tp-section-title">Desk work in this gap</div><div class="tp-desk-here">';
  rows.forEach(function (x) {
    html += '<div class="tp-desk-row" data-desk-session="' + _tpEsc(x.id) + '">' +
      '<div><strong>' + _tpEsc(_tpFmtTime(x.startH, x.startM || 0) + ' ' + (x.title || 'Desk work')) + '</strong>' +
      '</div>' +
      '<button type="button" class="tp-plan-opt" data-desk-set="home">Do it at home</button>' +
      '</div>';
  });
  return html + '</div>';
}
/* Wire the desk-work controls: the three choices for the block this leg
   leads to, "Somewhere else…" (saves an address on the block), and the
   "Desk work in this gap" rows. Every change re-renders the panel. */
function _wireDeskChoices(body, seg) {
  var rerender = function (deskId) {
    var x = window.SESSIONS && window.SESSIONS[deskId];
    var day = (x && x.day) || seg.day;
    var segs = computeDayTravelSegments(day);
    var again = segs.find(function (y) { return y.gapToSessionId === deskId && y.kind === 'between'; })
      || segs.find(function (y) { return seg.gapFromSessionId && y.gapFromSessionId === seg.gapFromSessionId; })
      || segs.find(function (y) { return y.kind === seg.kind && y.fromSessionId === seg.fromSessionId; });
    if (again) _renderTravelPanel(again); else closeTravelPanel();
  };
  body.querySelectorAll('.tp-desk [data-desk]').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.closest('[data-desk-session]').getAttribute('data-desk-session');
      var mode = b.getAttribute('data-desk');
      var x = window.SESSIONS && window.SESSIONS[id];
      var current = x && x.travel && x.travel.desk ? x.travel.desk : null;
      if (mode === 'home' && current !== 'here') return;            // already at home
      setDeskWorkPlace(id, mode).then(function (ok) { if (ok) rerender(id); });
    });
  });
  body.querySelectorAll('[data-desk-set]').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.closest('[data-desk-session]').getAttribute('data-desk-session');
      setDeskWorkPlace(id, b.getAttribute('data-desk-set') || null).then(function (ok) { if (ok) rerender(id); });
    });
  });
  var open = body.querySelector('[data-desk-else]');
  var box = body.querySelector('.tp-desk-else');
  var addr = box && box.querySelector('[data-desk-addr]');
  if (!open || !box || !addr) return;
  var id = open.closest('[data-desk-session]').getAttribute('data-desk-session');
  open.addEventListener('click', function () {
    box.hidden = !box.hidden;
    open.classList.toggle('on', !box.hidden);
    if (!box.hidden) addr.focus();
  });
  var busy = false;
  var apply = function (a, lat, lng) {
    a = String(a || '').trim();
    if (!a || busy) return;
    busy = true;
    saveSessionAddress(id, a, lat, lng).then(function (ok) { busy = false; if (ok) rerender(id); });
  };
  if (typeof attachPlacesAutocomplete === 'function') attachPlacesAutocomplete(addr, apply);
  addr.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); apply(addr.value, addr.dataset.lat, addr.dataset.lng); }
  });
}

/* ---------- Before / After controls behind the travel panel ---------- */
function _tpEsc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
function _wireTravelPlan(body, seg) {
  var box = body.querySelector('.tp-plan');
  if (!box) return;
  var sessionId = box.getAttribute('data-session'), side = box.getAttribute('data-side');
  var rerender = function () {
    var s = window.SESSIONS && window.SESSIONS[sessionId];
    if (!s) return;
    var segs = computeDayTravelSegments(s.day);
    var again = segs.find(function (x) { return x.kind === seg.kind; });
    if (again) _renderTravelPanel(again); else closeTravelPanel();
  };
  box.querySelectorAll('[data-plan="base"]').forEach(function (b) {
    b.addEventListener('click', function () { setTravelOverride(sessionId, side, { kind: 'base', id: b.getAttribute('data-key') }).then(function (ok) { if (ok) rerender(); }); });
  });
  var addr = box.querySelector('[data-plan="address"]');
  if (addr) {
    var applyOneOff = function (a, lat, lng) {
      a = String(a || '').trim(); if (!a) return;
      var spec = { kind: 'address', address: a, suburb: (typeof addrSuburb === 'function' ? addrSuburb(a) : null) || a, label: a };
      if (lat && lng) { spec.lat = Number(lat); spec.lng = Number(lng); }
      setTravelOverride(sessionId, side, spec).then(function (ok) { if (ok) rerender(); });
    };
    if (typeof attachPlacesAutocomplete === 'function') attachPlacesAutocomplete(addr, applyOneOff);
    addr.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyOneOff(addr.value, addr.dataset.lat, addr.dataset.lng); } });
  }
  var reset = box.querySelector('[data-plan="reset"]');
  if (reset) reset.addEventListener('click', function () { setTravelOverride(sessionId, side, null).then(function (ok) { if (ok) rerender(); }); });
  var stop = box.querySelector('[data-plan="stop"]');
  if (stop) stop.addEventListener('change', function () { if (stop.value) addStopAfterSession(sessionId, stop.value); });
}

/* Client location inputs in the Route block (both ends may be sessions). */
function _wireRouteAddressEdits(body, seg) {
  body.querySelectorAll('[data-session-addr]').forEach(function (input) {
    var sid = input.getAttribute('data-session-addr');
    var apply = function (a, lat, lng) {
      a = String(a || '').trim(); if (!a) return;
      saveSessionAddress(sid, a, lat, lng).then(function (ok) {
        if (!ok) return;
        var s = window.SESSIONS && window.SESSIONS[sid];
        var segs = s ? computeDayTravelSegments(s.day) : [];
        var again = segs.find(function (x) { return x.kind === seg.kind && (x.fromSessionId === seg.fromSessionId) && (x.toSessionId === seg.toSessionId); }) || segs.find(function (x) { return x.kind === seg.kind; });
        if (again) _renderTravelPanel(again);
      });
    };
    if (typeof attachPlacesAutocomplete === 'function') attachPlacesAutocomplete(input, apply);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); apply(input.value, input.dataset.lat, input.dataset.lng); } });
  });
}

/* Change a client session's location from the travel panel: the same effect
   as the detail panel's address save — the appointment (and its Outlook copy)
   carries the new address, the tile chip updates, travel recalculates. */
async function saveSessionAddress(sessionId, newAddr, lat, lng) {
  var s = window.SESSIONS && window.SESSIONS[sessionId];
  if (!s) return false;
  if (!s.dbId) { showToast('Not saved yet', 'This appointment has not finished saving. Try again in a moment.', 'warn'); return false; }
  newAddr = String(newAddr || '').trim(); if (!newAddr) return false;
  lat = parseFloat(lat) || null; lng = parseFloat(lng) || null;
  var fromPlaces = !!(lat && lng);
  var addrBefore = captureSessionAddress(s);
  var oldAddr = s.address;
  s.address = newAddr; s.lat = lat; s.lng = lng; s.addressSource = 'manual';
  s.location = newAddr;
  s.locationObj = { formattedAddress: newAddr, latitude: lat, longitude: lng, source: 'manual', isMissing: false, isManualOverride: true,
                    isValidForRouting: (typeof isValidRoutingLocation === 'function' ? isValidRoutingLocation(newAddr) : true) || fromPlaces };
  refreshSessionPlace(s);
  invalidateRouteCacheFor(oldAddr); invalidateRouteCacheFor(newAddr);
  try {
    var key = s.sploseId ? 'manual_addr_splose_' + s.sploseId : (s.dbId ? 'manual_addr_db_' + s.dbId : null);
    if (key) localStorage.setItem(key, JSON.stringify({ formattedAddress: newAddr, lat: lat, lng: lng, savedAt: new Date().toISOString() }));
  } catch (e) { /* storage unavailable */ }
  if (s.element) {
    var ok = s.locationObj.isValidForRouting;
    s.element.classList.toggle('has-addr', ok);
    s.element.classList.toggle('missing-addr', !ok && (typeof sessionNeedsFullAddress === 'function' ? sessionNeedsFullAddress(s) : false));
    var chip = s.element.querySelector('.addr-chip'); if (ok && chip) chip.remove();
  }
  if (s.dbId) {
    try {
      var r = await fetch('/api/outlook/events/' + encodeURIComponent(s.dbId) + '/location', {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location: newAddr, lat: lat, lng: lng }),
      });
      if (!r.ok) { var j = await r.json().catch(function () { return {}; }); showToast('Address kept locally', j.error || 'Could not write it to the appointment.', 'warn'); }
    } catch (e) { showToast('Address kept locally', e.message); }
  }
  if (typeof refreshDayOverlays === 'function') refreshDayOverlays(s.day);
  registerSessionAddressUndo(s, addrBefore);
  showToast(s.patient ? 'Client location updated' : 'Location updated', fromPlaces ? 'Pinned from Google Maps. Travel recalculated.' : 'Travel recalculated.');
  return true;
}
