'use strict';

/**
 * STAGE 3 PILOT-LAUNCH-PREP STATIC GUARDS — P1 UX polish pinned against
 * regression (same approach as the Stage 1/2 guards).
 */

const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(
  path.join(__dirname, '..', '..', 'frontend', 'current', 'mockup_v3.html'), 'utf8');

/**
 * The My Profile domain's CODE moved to profile.js; its MARKUP and styles
 * stayed in the shell. Assertions about what the profile screen contains keep
 * reading HTML; assertions about what its functions do read this.
 */
const PROFILE = fs.readFileSync(
  path.join(__dirname, '..', '..', 'frontend', 'current', 'profile.js'), 'utf8');

/**
 * Likewise the Daily & Weekly Snapshot: its CODE moved to reports.js, its
 * modal markup and .rpt-* / .sw-* styles stayed in the shell.
 */
const REPORTS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'frontend', 'current', 'reports.js'), 'utf8');

/**
 * And the travel domain: the routing engine, computeDayTravelSegments and the
 * DAY_SEGMENTS store, the calendar leg overlays and the travel details panel
 * moved to travel.js. The #travel-panel markup and the .travel-overlay / .tp-*
 * styles stayed in the shell, so markup and CSS assertions keep reading HTML.
 */
const TRAVEL = fs.readFileSync(
  path.join(__dirname, '..', '..', 'frontend', 'current', 'travel.js'), 'utf8');

describe('professional shell', () => {
  test('title is professional — no "Mockup"', () => {
    expect(HTML).toContain('<title>Opal Therapy Portal</title>');
    expect(HTML).not.toMatch(/<title>[^<]*Mockup[^<]*<\/title>/);
  });
  test('DOCTYPE is intact standards-mode (corruption repaired)', () => {
    expect(HTML.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(HTML).not.toContain('<!DOCTYP\n');
  });
  test('Outlook-only button lives in the calendar toolbar now', () => {
    const idx = HTML.indexOf('id="btn-outlook-only"');
    expect(idx).toBeGreaterThan(1000); // not spliced into line 1 any more
    expect(HTML.match(/id="btn-outlook-only"/g).length).toBe(1);
  });
});

describe('no hardcoded Ann identity in the UI', () => {
  test('legacy headings and clinic entries are generic', () => {
    expect(HTML).not.toContain('Ann Mary Mathew');
    expect(HTML).not.toContain("schedule — Ann");
    expect(HTML).not.toContain('This week — Ann');
  });
});

describe('dead Travel tab neutralised', () => {
  test('tab is disabled with Coming soon; dead functions no longer referenced', () => {
    expect(HTML).toMatch(/data-tab="travel"[^>]*disabled/);
    expect(HTML).not.toContain('showAddFlightModal()');
    expect(HTML).not.toContain('addManualTravel()');
  });
});

describe('no fake success language', () => {
  const BANNED = [
    "showToast('Booking recorded'",
    "showToast('Case noting scheduled'",
    "showToast('Downloaded', 'Schedule saved as PDF.')",
    "' noted', 'Blocked '",
    'The staff member will be notified',
    'Synced with Splose · 14s ago',
  ];
  for (const b of BANNED) {
    test(`absent: ${b.slice(0, 45)}`, () => { expect(HTML).not.toContain(b); });
  }
  test('honest preview/not-sent wording present', () => {
    expect(HTML).toContain("showToast('Booking not sent'");
    expect(HTML).toContain("Preview only — not saved");
  });
});

describe('frozen mockup dates removed from launch-facing code', () => {
  test('DAY_LABEL is computed from the real week', () => {
    expect(HTML).not.toContain("mon:'Mon 20 Apr'");
    expect(HTML).toContain('const DAY_LABEL = (function () {');
  });
  test('clocks are real', () => {
    expect(HTML).not.toContain("new Date('2026-04-20')");
    expect(HTML).toContain('const TODAY = new Date();');
  });
  test('booking header is dynamic', () => {
    expect(HTML).not.toContain('Ann · Mon 20 Apr – Fri 24 Apr 2026');
    expect(HTML).toContain('id="book-week-sub"');
    expect(HTML).toContain('function setBookingWeekSub()');
  });
});

describe('launch-facing affordances', () => {
  test('PD documents table has a Download action', () => {
    expect(PROFILE).toContain('href="/api/profile/documents/${d.id}/download"');
  });
  test('resource empty state does not promise the non-existent draft flow', () => {
    expect(HTML).not.toContain('therapist drafts appear after review');
  });
  test('weekend toggle keeps its explanatory copy', () => {
    expect(HTML).toContain('Display Saturday and Sunday in week view');
  });
  test('Outlook settings copy explains connect/disconnect scope', () => {
    expect(HTML).toContain('Disconnect stops sync for your account only');
  });
});

// ── Browser-QA regressions (2026-08-01) ──────────────────────────────────────
describe('browser QA fixes', () => {
  test('cached practice data is cleared on sign-out (cross-role leak fix)', () => {
    expect(HTML).toContain('window.clearCachedPracticeData = function ()');
    expect(HTML).toContain("k.indexOf('splose_swr_') === 0");
    // signOut must call it before redirecting
    const so = HTML.slice(HTML.indexOf('window.signOut = async function'), HTML.indexOf('window.signOut = async function') + 400);
    expect(so).toContain('window.clearCachedPracticeData()');
  });

  test('a different user in the same browser session drops the previous caches', () => {
    expect(HTML).toContain("sessionStorage.getItem('portal_last_user')");
    expect(HTML).toContain("sessionStorage.setItem('portal_last_user'");
  });

  test('role-based nav gating is applied with retry (no silent no-op)', () => {
    expect(HTML).toContain('function applyRoleGatingWhenReady(attempt)');
    expect(HTML).toContain('applyNavRoleVisibility(window.APP_USER.role)');
    // no cap while the shell is still parsing (10 Oct 2026, slow networks)
    expect(HTML).toContain("if (document.readyState === 'loading' || (attempt || 0) < 40) setTimeout(function () { applyRoleGatingWhenReady(");
    // the old unguarded single-shot call must be gone
    expect(HTML).not.toContain("if (typeof initMasterCalendarAccess === 'function') initMasterCalendarAccess();\n");
  });
});

// ── Installable web app (icons + manifest, 2026-08-01) ───────────────────────
describe('installable web app', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');

  test('every served page links the icon set and manifest', () => {
    const pages = fs.readdirSync(FRONTEND).filter((f) => f.endsWith('.html'));
    expect(pages.length).toBeGreaterThanOrEqual(8);
    for (const page of pages) {
      const html = fs.readFileSync(path.join(FRONTEND, page), 'utf8');
      // Opal Assist installs as its own app (2 Nov 2026): its own manifest and
      // app icon, never the portal's — and never none.
      const own = page === 'assist.html'
        ? ['/assist.webmanifest', '/icons/assist-apple-touch.png?v=2']
        : ['/site.webmanifest', '/icons/apple-touch-icon.png'];
      expect(html).toContain(`<link rel="manifest" href="${own[0]}" />`);
      expect(html).toContain(`<link rel="apple-touch-icon" href="${own[1]}" />`);
      expect(html).toContain('<link rel="icon" href="/favicon.svg?v=2" type="image/svg+xml" />');
      expect(html).toContain('<meta name="theme-color" content="#0f7c6c" />');
    }
  });

  test('manifest is valid and every icon it references exists', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'site.webmanifest'), 'utf8'));
    expect(manifest.name).toBe('Opal Therapy Portal');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    for (const icon of manifest.icons) {
      const buf = fs.readFileSync(path.join(FRONTEND, icon.src.replace(/^\//, '')));
      expect(buf.subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
    }
  });

  test('favicon.ico exists and is a real ICO (fixes the QA favicon 404)', () => {
    const ico = fs.readFileSync(path.join(FRONTEND, 'favicon.ico'));
    // ICONDIR: reserved=0, type=1 (icon), count >= 1
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(1);
    const touch = fs.readFileSync(path.join(FRONTEND, 'icons', 'apple-touch-icon.png'));
    expect(touch.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
  });
});

// ── Compact calendar week view (2026-08-06) ──────────────────────────────────
describe('compact calendar week view', () => {
  test('hour height is 72px (readable 15-min slots) and coordinate math uses the constant', () => {
    expect(HTML).toContain('const HOUR_PX_DEFAULT = 72, HOUR_PX_MIN = 36, HOUR_PX_MAX = 216;') // pinch zoom (25 Nov 2026) starts here;
    // No stray hardcoded per-hour math reintroduced alongside the constant
    expect(HTML).not.toMatch(/const HOUR_PX = (48|60)/);
  });

  test('event tiles wrap their title inside the tile instead of truncating or growing', () => {
    // 14 Nov 2026: Outlook-style — the whole name wraps; the tile clips, never grows.
    const sTitle = HTML.slice(HTML.indexOf('.session .s-title {'), HTML.indexOf('.session .s-title {') + 300);
    expect(sTitle).toContain('white-space: normal');
    expect(sTitle).not.toContain('text-overflow: ellipsis');
    const tile = HTML.slice(HTML.indexOf('  .session {'), HTML.indexOf('  .session {') + 1200);
    expect(tile).toContain('overflow: hidden;');
  });

  test('every day is bookable at any hour (14 Nov 2026)', () => {
    expect(HTML).toContain(`data-day="sat" onclick="bspSelectDay('sat')"`);
    expect(HTML).toContain(`data-day="sun" onclick="bspSelectDay('sun')"`);
    expect(HTML).toContain("const days = ['mon','tue','wed','thu','fri','sat','sun'];"); // drag onto a weekend column
    expect(HTML).not.toContain("ttl: 'Outside working hours'");
    expect(HTML).toContain('min="1" max="720" step="1" value="60"');
    // Owner rule 21 Nov 2026: one appointment is the same day — a range past
    // midnight is invalid (it used to save on the next day's date).
    const src = HTML.slice(HTML.indexOf('const MAX_APPT_MIN'));
    const fnStart = src.indexOf('function _getBspTiming()');
    const body = src.slice(0, fnStart + src.slice(fnStart).indexOf('\n}\n') + 2);
    const run = (start, end) => {
      const field = { 'bsp-start': { value: start }, 'bsp-end': { value: end }, 'bsp-location': { value: '' } };
      const doc = { querySelector: () => ({ dataset: { day: 'sat' } }), getElementById: (id) => field[id] };
      return new Function('document', 'DAY_DATES', body + '; return _getBspTiming();')(doc, { sat: '2026-11-14' });
    };
    const late = run('22:00', '23:30');
    expect(late.invalid).toBe('');
    expect(late.endISO).toBe('2026-11-14T23:30:00+08:00');
    const overnight = run('23:00', '00:30');
    expect(overnight.invalid).toMatch(/same day/);
    expect(overnight.endISO).toBeNull();
  });

  test('the event detail panel is decluttered (14 Nov 2026)', () => {
    const fn = HTML.slice(HTML.indexOf('function openBlockDetail(id, opts)'), HTML.indexOf('function bdClientNames(s)'));
    expect(fn).not.toContain('Billable · full rate');
    expect(fn).not.toContain('No fixed location required');
    expect(fn).not.toContain("'Splose resource'");
    expect(fn).not.toContain("'Patient ID'");
    expect(fn).not.toContain('class="section-head" style="margin:0;">Client<');
    expect(fn).not.toContain('class="section-head" style="margin:0;">Location<');
    expect(fn).not.toContain('invoicingDecorateDetail(s)');
    expect(fn).toContain('__bdLocationRows(rows, s, id);'); // the location itself stays
  });

  // 19 Nov 2026 — owner's call: session type first, then the client.
  test('tile titles read type first: "Client Appointment - Name"', () => {
    expect(HTML).toContain('function typeFirstTitle(title)');
    expect(HTML).toContain(': escapeHtml(typeFirstTitle(opts.title));');
    expect(HTML).not.toContain('nameFirstTitle');
    const src = ['_ACTIVITY_WORD_RE', '_PERSON_NAME_RE'].map(n => HTML.match(new RegExp('const ' + n + ' = .*;'))[0]).join('\n')
      + '\n' + HTML.match(/function typeFirstTitle\(title\) \{[\s\S]*?\n\}/)[0];
    const typeFirstTitle = new Function(src + '\nreturn typeFirstTitle;')();
    expect(typeFirstTitle('Stephen Brown - Client Appointment')).toBe('Client Appointment - Stephen Brown');
    expect(typeFirstTitle('Client Appointment - Stephen Brown')).toBe('Client Appointment - Stephen Brown');
    expect(typeFirstTitle('Travel Perth to Cunderdin')).toBe('Travel Perth to Cunderdin');
    expect(typeFirstTitle('Catch up with Hui Hui')).toBe('Catch up with Hui Hui');
  });

  test('tiles keep a hidden time span and duration-aware density classes', () => {
    // The time is not shown on tiles (14 Nov 2026) — tooltip + detail panel
    // carry it; the span stays so move/resize keep the tooltip current.
    expect(HTML).toContain('class="s-time"');
    expect(HTML).toContain('.session .s-time { display: none; }');
    expect(HTML).toContain('function applySessionDensity(el, durationMin)');
    // resize paths refresh density so a stretched tile regains its time line
    expect(HTML.match(/applySessionDensity\(/g).length).toBeGreaterThanOrEqual(4);
  });

  test('weekday header stays sticky and today keeps a non-heavy highlight', () => {
    const anchor = HTML.indexOf('Day column headers — compact single-line');
    expect(anchor).toBeGreaterThan(-1);
    const head = HTML.slice(anchor, anchor + 600);
    expect(head).toContain('position: sticky');
    expect(HTML).toContain('.cal-col.today { background: rgba(15, 124, 108, 0.04); }');
  });

  test('overlap layout algorithm is unchanged (side-by-side lanes)', () => {
    expect(HTML).toContain('function reflowDayOverlaps(col)');
    expect(HTML).toContain('Greedy lane assignment');
  });

  test('external-calendar-only tiles keep a non-colour indicator', () => {
    expect(HTML).toContain('.session[data-type="outlook"]::before');
    expect(HTML).toContain('External calendar event (Outlook only)');
  });

  test('half-hour guides painted; small screens scroll horizontally', () => {
    expect(HTML).toContain("className = 'hour-line half'");
    expect(HTML).toContain('.cal-grid.view-week { min-width: 700px; }');
  });

  test('no hardcoded Ann identity in reschedule warnings', () => {
    expect(HTML).not.toContain("Ann's working window");
  });
});

// ── RBAC role-based navigation (2026-08-06) ──────────────────────────────────
describe('role-based navigation (RBAC)', () => {
  test('explicit per-role nav config exists with default-deny allowlists', () => {
    // Case Notes (2026-08-10) joined the primary nav for treating clinicians.
    // Onboarding (2026-08-20) joined EVERY role's list — the tab shows the
    // management console to whoever holds onboarding.view and the person's own
    // onboarding to everyone else, so hiding it from a therapist would hide
    // their own paperwork from them.
    expect(HTML).toContain("therapist: { primary: ['profile', 'calendar', 'casenotes', 'logbook', 'resources', 'onboarding', 'timesheets'] }");
    expect(HTML).toContain("read_only: { primary: ['profile', 'calendar', 'resources', 'onboarding'] }");
    // A pre-employee gets exactly one tab, and the entry must exist:
    // navAllowedTabs falls back to the THERAPIST config for an unknown role.
    expect(HTML).toContain("pre_employee: { primary: ['onboarding'] }");
    expect(HTML).toContain("['Practice Management', ['waitlist', 'contacts', 'activity', 'billing', 'ndis', 'dormant']]");
    // Resource Hub R2 promoted 'resources' into the owner's primary nav
    expect(HTML).toContain("primary: ['profile', 'calendar', 'casenotes', 'resources']");
    // Support Tickets (2026-08-09) joined the owner Business group; Invoicing
    // (2026-09-29) sits beside Finance and is also permission-gated (manage_billing).
    expect(HTML).toContain("['Business', ['finance', 'invoicing', 'accounting', 'settings', 'support']]");
    expect(HTML).toContain("invoicing: 'manage_billing'");
    // admin gets a Travel menu only — no business/practice groups
    const roleNav = HTML.indexOf('var ROLE_NAV = {');
    expect(roleNav).toBeGreaterThan(-1);
    const adminCfg = HTML.slice(HTML.indexOf('admin: {', roleNav), HTML.indexOf("therapist: { primary", roleNav));
    expect(adminCfg).toContain("label: 'Menu'");
    expect(adminCfg).not.toContain('accounting');
    expect(adminCfg).not.toContain('billing');
    expect(adminCfg).not.toContain('invoicing');
  });

  test('switch-time guard blocks unpermitted tabs and lands on Calendar', () => {
    expect(HTML).toContain('window.__navGuardInstalled');
    expect(HTML).toContain("var ACCESS_DENIED_MESSAGE = 'You do not have access to this area. Please contact the practice owner if you believe this is incorrect.'");
    expect(HTML).toContain("name = 'calendar'; // permitted home screen");
  });

  test('the dropdown moves REAL tab buttons (badges/active state keep working)', () => {
    expect(HTML).toContain("wrap.id = 'nav-more-wrap'");
    expect(HTML).toContain("menu.id = 'nav-more-menu'");
    expect(HTML).toContain('function toggleNavMoreMenu(force)');
  });

  test('global search respects the role allowlist (no hidden-area leakage)', () => {
    expect(HTML).toContain('if (!allowedTabs.includes(n.tab)) return;');
    expect(HTML).toContain("(role === 'owner' || role === 'admin') && typeof PATIENTS !== 'undefined'");
    expect(HTML).toContain("!allowedTabs.includes('settings') ? [] :");
  });

  test('header settings gear is gated with the Settings tab rule', () => {
    expect(HTML).toContain('id="hdr-settings-btn"');
    expect(HTML).toContain("gear.style.display = allowed.includes('settings')");
  });

  test('cache clearing extends to practice-adjacent localStorage', () => {
    expect(HTML).toContain("k.indexOf('manual_addr_') === 0");
    expect(HTML).toContain("k.indexOf('session_note_') === 0");
    expect(HTML).toContain("k === 'opal_recent_searches'");
  });
});

// ── My Profile dashboard redesign (2026-08-06) ───────────────────────────────
describe('profile dashboard redesign', () => {
  const view = () => HTML.slice(HTML.indexOf('<section class="view" id="view-profile">'),
                                HTML.indexOf('<!-- ============ BOOK TAB ============ -->'));

  test('compact summary + seven area cards + focused-area host render', () => {
    const v = view();
    expect(v).toContain('class="pf-summary panel panel-pad"');
    expect(v).toContain('id="pf-summary-status"');
    expect(v).toContain('id="pf-dashboard"');
    expect(v).toContain('id="pf-area-host"');
    expect((v.match(/class="pf-card"/g) || []).length).toBe(7);
    // role-dynamic card labels keep their ids so section loaders rename them
    expect(v).toContain('id="pf-nav-leave-label"');
    expect(v).toContain('id="pf-nav-cpd-label"');
  });

  test('cards open focused areas; back returns to the dashboard', () => {
    expect(PROFILE).toContain('function pfOpenArea(id)');
    expect(PROFILE).toContain('function pfBackToDashboard()');
    expect(PROFILE).toContain('function scrollToProfile(id) { pfOpenArea(id); }');
    expect(PROFILE).toContain("PF_AREA_IDS = ['pf-details', 'pf-location', 'pf-leave', 'pf-cpd', 'pf-pddocs', 'pf-credentials', 'pf-alerts']");
  });

  test('no emojis on the profile dashboard or its panels', () => {
    const v = view();
    for (const e of ['✅', '⚠️', '🏠', '💻', '📎', '👤', '📅']) {
      expect(v).not.toContain(e);
    }
    expect(HTML).not.toContain("'<span style=\"font-size:14px;\">' + (ok ? '✅' : '⚠️') + '</span>'");
  });

  test('long explanatory copy is off the dashboard', () => {
    expect(HTML).not.toContain('Runs the Distance Matrix API');
    expect(HTML).not.toContain('Air-BnB for regional weeks');
    expect(HTML).not.toContain('which can hide real travel costs');
  });

  test('setup card hides once complete; summary shows a subtle status', () => {
    expect(HTML).toContain("if (!pending) { card.style.display = 'none'; return; }");
    expect(HTML).toContain('</span>Setup complete');
    expect(HTML).toContain("' setup step' + (pending === 1 ? '' : 's') + ' remaining'");
  });
});

// ── Travel Logbook redesign (2026-08-06) ─────────────────────────────────────
describe('travel logbook redesign', () => {
  test('informal sources legend and emoji markers are gone', () => {
    expect(HTML).not.toContain('<span>Sources:</span>');
    expect(HTML).not.toContain('✅ Splose support items');
    expect(HTML).not.toContain('📅 Calendar-derived (current week)');
    expect(HTML).toContain('.lb-src {'); // style retained for list-level badges
  });

  test('kilometre rate comes from the org setting, not a hardcode', () => {
    expect(HTML).not.toContain('ATO rate: $0.88/km');
    expect(HTML).not.toContain('const ATO_RATE  = 0.88');
    expect(HTML).toContain('Number(data.kilometreRate) || Number(window.ATO_RATE) || 0.88');
    expect(HTML).toContain('id="lb-claim-label"');
  });

  test('rows are clickable + keyboard-focusable and open the detail panel', () => {
    expect(HTML).toContain('class="lb-row" tabindex="0" role="button"');
    expect(HTML).toContain("onkeydown=\"if(event.key==='Enter'||event.key===' ')");
    expect(HTML).toContain('function lbOpenEntry(id, isRestore)');
    expect(HTML).toContain('id="modal-travel-entry"');
    expect(HTML).toContain('.lb-row:focus-visible');
  });

  test('travel breakdown uses explicit labels, one-leg shows one leg', () => {
    expect(HTML).toContain("row('Total travel'");
    expect(HTML).toContain("row('To appointment'");
    expect(HTML).toContain("row('From appointment'");
    expect(HTML).toContain("row('Travel to appointment'");
    expect(HTML).toContain("row('Travel from appointment'");
    // the ambiguous inline "15 + 20 min" cell format is gone
    expect(HTML).not.toContain("${t.toMinutes||0}${t.returnMinutes ? ' + ' + t.returnMinutes : ''} min");
  });

  test('simplified panel: editable addresses + short no-event message', () => {
    expect(HTML).toContain('id="lb-edit-from"');
    expect(HTML).toContain('id="lb-edit-to"');
    expect(HTML).toContain("lbSaveAddresses(");
    expect(HTML).toContain("'/api/travel/logbook/' + encodeURIComponent(id) + '/addresses'");
    expect(HTML).toContain('No linked calendar event is available for this trip.');
    const panel = HTML.slice(HTML.indexOf('function lbOpenEntry(id'), HTML.indexOf('async function lbSaveAddresses'));
    expect(panel).not.toContain('Appointment reference');
    expect(panel).not.toContain('Source system');
    expect(panel).not.toContain('Calculation details');
  });

  test('data comes from the role-scoped backend route with v2 cache', () => {
    expect(HTML).toContain("SploseSync.apiFetch('/api/travel/logbook?fy='");
    expect(HTML).toContain("cached._fy === fy && cached._v === 2");
    expect(HTML).toContain('practitioner_mapping_required');
    // the old direct support-items call is gone from the logbook
    expect(HTML).not.toContain("SploseSync.apiFetch('/api/splose/support-items')");
  });
});

// ── Resource Hub V1 (2026-08-06) ─────────────────────────────────────────────
describe('resource hub v1', () => {
  const view = () => HTML.slice(HTML.indexOf('<section class="view" id="view-resources">'),
                                HTML.indexOf('<!-- ============ ACCOUNTING TAB'));

  test('one live area; Therapy Store parked with no tab; AI Resource Studio removed', () => {
    // The Therapy Store is parked (9 Aug 2026) and, since 23 Dec 2026, shows no
    // "Coming soon" tab either. UI only: the store panel, the store/purchase JS
    // and the admin Purchasing queue all remain intact.
    const v = view();
    expect(v).toContain('>Hub</button>'); // R2: the Library panel became the full Hub
    // AI Resource Studio removed (19 Oct 2026, Antony): no tab, panel or route.
    expect(v).not.toContain('AI Resource Studio');
    expect(v).not.toContain('data-rh="ai"');
    expect(v).not.toContain('data-rh="store"');
    expect(v).not.toMatch(/Coming soon/i);
    expect(v.match(/class="rh-tab[ "]/g)).toHaveLength(1);
    // Kept for when the store returns.
    expect(v).toContain('id="rh-panel-store"');
    expect(v).toContain('id="modal-purchase"');
    expect(HTML).toContain('function rhLoadStore(');
    expect(HTML).toContain('data-tab="purchases"');
    // The Hub tab remains enabled and clickable
    expect(v).toMatch(/data-rh="shared"[^>]*onclick="rhSwitch\('shared'\)"/);
    expect(v).not.toMatch(/data-rh="shared"[^>]*\bdisabled\b/);
    // Programmatic guard: rhSwitch('store') is a quiet no-op
    expect(HTML).toContain("if (area === 'store') return;");
  });

  test('library has sections, search, filters, reset and saved view', () => {
    expect(HTML).toContain("{ key: 'saved',     label: 'My Saved Resources' }");
    expect(HTML).toContain("{ key: 'kits',      label: 'Starter Kits' }");
    expect(HTML).toContain("rhSection === 'saved' ? '&saved=1' : ''");
    expect(HTML).toContain('function rhResetFilters()');
    expect(HTML).toContain('function rhOpenResource(id)');
    expect(HTML).toContain("rhFeedback(");
    expect(HTML).toContain("rhReport(");
  });

  test('starter kits are guided workflows with per-user progress', () => {
    expect(HTML).toContain('var RH_KITS = [');
    expect(HTML).toContain("fetch('/api/resources/kits/progress'");
    expect(HTML).toContain('function rhToggleKitStep(kitKey, idx, on)');
  });

  test('AI Resource Studio is gone — no drafts endpoint or loader is referenced', () => {
    expect(HTML).not.toContain('/api/resources/ai-drafts');
    expect(HTML).not.toContain('function rhLoadDrafts');
    expect(HTML).not.toMatch(/fetch\(['"][^'"]*\/api\/(ai|generate|llm)\b/i);
  });

  test('store runs the local purchase workflow only — no accounting calls', () => {
    const v = view();
    expect(HTML).toContain("fetch('/api/purchases'");
    expect(HTML).toContain('function rhSavePurchase(alsoSubmit)');
    expect(HTML).toContain('function rhPurchaseAction(id, action)');
    expect(v).toContain('Tax treatment is an accounting-review field');
    expect(v).toContain('nothing is sent externally from this portal');
    expect(v).not.toMatch(/fetch\([^)]*xero/i);
  });

  test('submit flow keeps the client-privacy reminder; no emojis in hub', () => {
    const v = view();
    expect(v).toContain('Do not upload client-identifying information.');
    expect(HTML).toContain('function rhSubmitResource()');
    for (const e of ['★', '☆', '⚠ ', '📚', '🤖', '🛒']) expect(v).not.toContain(e);
    expect(HTML).toContain("(r.favourited ? 'Saved' : 'Save')");
  });

  test('owner-only moderation stays role-gated in UI (backend enforces separately)', () => {
    expect(HTML).toContain("function rhIsOwner() { return !!(window.APP_USER && window.APP_USER.role === 'owner'); }");
    expect(HTML).toContain("statusSel.style.display = rhIsOwner()");
  });
});

// ── Outlook-style calendar workspace (2026-08-06) ────────────────────────────
describe('calendar workspace redesign', () => {
  test('three-panel structure: sidebar + main, toolbar preserved with its help ids', () => {
    expect(HTML).toContain('class="cal-workspace"');
    expect(HTML).toContain('id="cal-sidebar"');
    expect(HTML).toContain('class="cal-main"');
    // toolbar anchors the help tours rely on are untouched
    for (const id of ['cal-view-tabs', 'cal-today', 'cal-week-label', 'cal-legend', 'cal-sync-strip', 'cal-add-event', 'calendar-grid']) {
      expect(HTML).toContain(`data-help="${id}"`);
    }
  });

  test('mini month drives the existing navigation API', () => {
    expect(HTML).toContain('function renderMiniCal(keepAnchor)');
    expect(HTML).toContain('function miniNav(delta)');
    expect(HTML).toContain("window.gotoWeekOf(ymd);");
    expect(HTML).toContain("switchToCalDay(new Date(ymd + 'T00:00:00Z'))");
    // week header re-render keeps it in sync
    expect(HTML).toContain("if (typeof renderMiniCal === 'function') { try { renderMiniCal(); } catch (_) {} }");
  });

  test('calendar visibility list is presentation-only CSS filtering', () => {
    expect(HTML).toContain('var CAL_VIS_CATS = [');
    expect(HTML).toContain("grid.classList.toggle('hide-cat-' + c.key");
    expect(HTML).toContain('.cal-grid.hide-cat-travel .travel-overlay { display: none !important; }');
    expect(HTML).toContain('All therapists (Master view)');
  });

  test('all-day row exists, hidden when empty, and >=23h events become chips', () => {
    expect(HTML).toContain('class="cal-grid view-week no-allday"');
    expect(HTML).toContain('class="allday-cell" data-day="mon" id="allday-mon"');
    expect(HTML).toContain('function addAllDayChip(day, opts)');
    expect(HTML).toContain('function clearAllDayChips()');
    expect(HTML).toContain('_spanMin >= 23 * 60');
    // chips open the existing detail panel — no new detail system
    expect(HTML).toContain("if (typeof openBlockDetail === 'function') openBlockDetail(id);");
  });

  test('week view shows the full Mon-Sun week by default; Settings can hide weekends', () => {
    expect(HTML).toContain('var showWeekends = s.showWeekends !== false; // full Mon-Sun week by default');
    // Weekends look the same as weekdays (owner, 4 Dec 2026): no tint on the columns or headers.
    expect(HTML).not.toMatch(/\.cal-(col|head)\[data-day="(sat|sun)"\][^{]*\{[^}]*background/);
    expect(HTML).toContain('Display Saturday and Sunday in week view'); // setting still there
  });

  test('settings load at boot with a parse-order retry (no silent no-op)', () => {
    expect(HTML).toContain('function loadSettingsWhenReady(attempt)');
    expect(HTML).toContain("if (document.readyState === 'loading' || (attempt || 0) < 40) setTimeout(function () { loadSettingsWhenReady(");
    // the old unguarded single-shot call must be gone
    expect(HTML).not.toContain("if (typeof loadUserSettings === 'function') loadUserSettings();\n");
  });

  test('sidebar collapses to a drawer on small screens', () => {
    expect(HTML).toContain('function toggleCalSidebar()');
    expect(HTML).toContain('id="btn-cal-sidebar"');
    expect(HTML).toContain('.cal-sidebar.open { transform: none; }');
  });
});

// ── Travel Logbook journey view (2026-08-06 second pass) ─────────────────────
describe('travel logbook journey view', () => {
  test('journey list replaces the technical table (no Source/Type columns)', () => {
    expect(HTML).toContain('class="lb-j-route"');
    const lbRenderer = HTML.slice(HTML.indexOf('function _renderLogbookFromData'), HTML.indexOf('function lbTravelBreakdownHtml'));
    expect(lbRenderer).not.toContain('<th>');
    expect(lbRenderer).not.toContain('lb-src'); // source label lives in the detail panel only
    expect(HTML).toContain("'Round trip · ' : hasTo ? 'To ' : hasFrom ? 'From '");
  });

  test('selected-journey side panel with modal fallback on small screens', () => {
    expect(HTML).toContain('id="lb-detail-side"');
    expect(HTML).toContain('id="lb-detail-content"');
    expect(HTML).toContain("window.matchMedia('(min-width: 901px)')");
    expect(HTML).toContain('window.__lbSelectedId = id;');
    // returning restores the selection
    expect(HTML).toContain('lbOpenEntry(window.__lbSelectedId, true);');
  });

  test('needs-review flag only when attention is needed; nothing invented', () => {
    expect(HTML).toContain('<span class="lb-j-review">Needs review</span>');
    expect(HTML).toContain("departs ~' + _lbFmtTime"); // estimated, tilde-marked
  });
});

// ── Design tokens (2026-08-06 visual system) ─────────────────────────────────
describe('design token system', () => {
  test('token scales exist and core components consume them', () => {
    expect(HTML).toContain('--radius-lg: 16px;');
    expect(HTML).toContain('--shadow-sm:');
    expect(HTML).toContain('--focus-ring:');
    expect(HTML).toContain('box-shadow: var(--focus-ring);');
    expect(HTML).toContain('--bg: #faf6f0;');
  });
});

// ── Calendar selection coordinate fix (2026-08-07) ───────────────────────────
describe('calendar drag-selection coordinate fix', () => {
  test('one conversion source of truth exists and uses the live grid constants', () => {
    expect((HTML.match(/function calYToMinutes/g) || []).length).toBe(1);
    expect(HTML).toContain('function calMinutesToY(minutesOfDay)');
    const fn = HTML.slice(HTML.indexOf('function calYToMinutes'), HTML.indexOf('function calYToMinutes') + 400);
    expect(fn).toContain('/ HOUR_PX) * 60 + START_H * 60');
    expect(fn).toContain('calSnapMin(raw)');
    expect(fn).toContain('Math.min(END_H * 60'); // clamped to the visible range
    // One 15-minute grid for every gesture: create, move, resize (2 Oct 2026).
    expect(HTML).toContain('return Math.round(minutes / SLOT_SNAP_MIN) * SLOT_SNAP_MIN;');
    expect(HTML).toContain('Math.min(END_H * 60 - drag.durationMin, calSnapMin(rawMinutes))');
    expect(HTML).toContain('let target = calSnapMin(resize.origStartMin + dMin);');
    expect(HTML).toContain('let targetEnd = calSnapMin(resize.origStartMin + resize.origDurMin + dMin);');
    expect(HTML).not.toMatch(/Math\.round\([^)]*\/ ?(15|SNAP)\) \* (15|SNAP)/);
  });

  test('pointer paths and the ghost block all consume the shared helpers', () => {
    // A click books the slot it is in (floor); drag ends still round (30 Sep 2026).
    expect(HTML).toContain("const startMinutes = calYToMinutes(col, e.clientY, 'floor');");
    // With the booking panel open the week grid stays live above the backdrop,
    // and dragging a new range keeps the form (30 Sep 2026: a drag hit the backdrop,
    // closed the panel and wiped the blue preview).
    expect(HTML).toContain('body.bsp-open #cal-grid { position: relative; z-index: 1091; }');
    // The grid callers say so themselves (10 Oct 2026): keepState injected on a
    // copy inside openBookingPanel was invisible to booking-route.js's open
    // hook, which then reset the chosen address to the client's first one.
    expect(HTML).toContain('openBookingPanel({ day: pending.day, date, startH, startM, endH: Math.floor(endMin / 60), endM: endMin % 60 });');
    // A plain click with a proposal open cancels it (23 Dec 2026).
    expect(HTML).toContain('if (_bspOpen) { closeBookingPanel(true); return; }');
    expect(HTML).toContain('openBookingPanel({ day: dragState.day, date: _dragDate, startH: _dragStartH, startM: _dragStartM, endH: _dragEndH, endM: _dragEndM, keepState: _bspOpen, fromDrag: true });');
    expect(HTML).not.toMatch(/opts = Object\.assign\(\{\}, opts, \{ keepState: true \}\)/);
    expect(HTML).toContain("document.body.classList.remove('bsp-open');");
    expect(HTML).toContain('const yPos = calMinutesToY(startMinutes);');
    expect(HTML).toContain('const hover = calYToMinutes(col, pointerClientY);');
    expect(HTML).toContain("dragState.block.style.top    = `${calMinutesToY(selStart)}px`;");
    // the 60px/hour era is over
    expect(HTML).not.toContain('// 60px per hour');
    expect(HTML).not.toContain('(dragState.startMinutes / 60) * 60');
  });

  test('upward drags produce the reversed range from the anchor slot', () => {
    expect(HTML).toContain('dragState.anchorMinutes = _calDragPending.dragAnchorMinutes;');
    expect(HTML).toContain('let selStart = Math.min(anchor, hover);');
    expect(HTML).toContain('let selEnd   = Math.max(anchor, hover);');
  });

  test('pointer-up is the final authority for the booked range (rAF-lag safe)', () => {
    const de = HTML.slice(HTML.indexOf('function handleDragEnd(event)'), HTML.indexOf('function handleDragEnd(event)') + 1400);
    expect(de).toContain('const hover = calYToMinutes(dragState.col, event.clientY);');
    expect(de).toContain('dragState.currentMinutes = selEnd - selStart');
  });

  test('no end-time midnight wrap; legacy duplicate handler stays a no-op', () => {
    expect(HTML).not.toContain('Math.floor(_dragEndMin / 60) % 24');
    const legacy = HTML.slice(HTML.indexOf('function attachCalendarSlotHandlers()'), HTML.indexOf('function attachCalendarSlotHandlers()') + 500);
    expect(legacy).toContain('Deliberately a no-op');
    expect(legacy).not.toContain('addEventListener');
  });

  test('text selection is suppressed on day columns during drags', () => {
    expect(HTML).toContain('-webkit-user-select: none; user-select: none; touch-action: pan-y;');
  });
});

// ── Calendar week layout + clean indicators (2026-08-07) ─────────────────────
describe('calendar clean status indicators', () => {
  test('event blocks carry no emoji or dollar-sign chips', () => {
    expect(HTML).not.toContain('.session.bill-full::after');
    expect(HTML).not.toContain('.session.bill-half::after');
    expect(HTML).not.toContain('.session.support::after');
    expect(HTML).not.toContain('>📍</span>');
    expect(HTML).not.toContain('>⚠</span>');
    expect(HTML).not.toContain("'🚗 ' + travelMin");
  });

  test('missing-address indicator is minimal, accessible and actionable', () => {
    expect(HTML).toContain('aria-label="Address required for travel calculation"');
    expect(HTML).toContain('title="Address required for travel calculation."');
    expect(HTML).toContain('Address required for travel calculation. ${locObj.missingReason');
    // valid addresses render a NORMAL tile (no chip at all)
    expect(HTML).toContain("addrClass = ' has-addr'; // valid address: the tile looks normal");
    // fixing the address removes the indicator
    expect(HTML).toContain('if (chip) chip.remove(); // fixed address: indicator disappears');
  });

  test('short events keep a minimum height and never spill', () => {
    // 21 Nov 2026 (C-17): the floor is in sessionTileHeight(), not CSS — a fixed
    // 8px drew 5- and 10-min tiles the same and overlapped the next slot.
    // Stage 3 tile anatomy (§7.8): compact tiles keep the 11 px title and 6 px insets.
    expect(HTML).toContain('.session.s-compact { padding: 0 6px; line-height: 1.2; min-height: 0; }');
    expect(HTML).toContain('return Math.max(px - 4, Math.min(px - 1, 8));');
  });

  test('booking-panel preview state survives the legacy-handler removal', () => {
    // The dead-handler cleanup once swallowed this top-level declaration,
    // breaking closeBookingPanel at runtime. Pin declaration + consumers.
    expect(HTML).toContain('const _previewBlocks = []; // { el, col }');
    expect(HTML.indexOf('const _previewBlocks')).toBeLessThan(HTML.indexOf('function clearPreviewBlocks()'));
  });
});

// ── Contextual Smart Booking + interaction pass (2026-08-07) ─────────────────
describe('contextual smart booking + interaction pass', () => {
  test('Smart Booking is no longer a top-level nav destination', () => {
    const roleNav = HTML.slice(HTML.indexOf('var ROLE_NAV = {'), HTML.indexOf('var ACCESS_DENIED_MESSAGE'));
    expect(roleNav).not.toContain("'book'");
    // contextual launch still works for booking-capable roles
    expect(HTML).toContain("(name === 'book' && window.APP_USER && window.APP_USER.role !== 'read_only')");
  });

  test('test/seed therapist records are excluded from the booking selector', () => {
    expect(HTML).toContain('var BSP_TEST_NAME_RE =');
    expect(HTML).toContain('!BSP_TEST_NAME_RE.test(t.displayName');
    expect(HTML).toContain('Booking for:');
  });

  test('booking is a single form with one Create action — the wizard is retired', () => {
    expect(HTML).toContain('id="create-booking-btn"');
    expect(HTML).toContain('function createBookingNow');
    // no stepper, no session-type step, no suggested-slots step, no confirm step
    expect(HTML).not.toContain('id="stepper"');
    expect(HTML).not.toContain('id="step-2"');
    expect(HTML).not.toContain('id="slot-suggestions"');
    expect(HTML).not.toContain('id="confirm-summary"');
  });

  test('contextual account panel behaves (focus return, Escape, outside click)', () => {
    expect(HTML).toContain('function toggleAccountMenu(forceOrEvent)');
    expect(HTML).toContain('trigger.focus(); // focus returns to the trigger on close');
    expect(HTML).toContain("toggleAccountMenu(false); }");
  });

  test('motion system with reduced-motion support', () => {
    expect(HTML).toContain('--ease-out: cubic-bezier');
    expect(HTML).toContain('@media (prefers-reduced-motion: reduce)');
    expect(HTML).toContain('transition-duration: 0.01ms !important;');
  });

  test('admin purchasing queue view exists and is nav-gated to admin', () => {
    expect(HTML).toContain('id="view-purchases"');
    expect(HTML).toContain('function admLoadPurchases()');
    const roleNav = HTML.slice(HTML.indexOf('var ROLE_NAV = {'), HTML.indexOf('var ACCESS_DENIED_MESSAGE'));
    const adminCfg = roleNav.slice(roleNav.indexOf('admin: {'), roleNav.indexOf('therapist:'));
    // Support Tickets (2026-08-09) joined the admin Operations group
    expect(adminCfg).toContain("['Operations', ['waitlist', 'purchases', 'support']]");
    const ownerCfg = roleNav.slice(roleNav.indexOf('owner: {'), roleNav.indexOf('admin: {'));
    expect(ownerCfg).not.toContain('purchases');
  });

  test('calendar/booking emoji sweep held', () => {
    expect(HTML).not.toContain('👁 Outlook-only');
    expect(HTML).not.toContain("owner: '👑'");
    expect(HTML).not.toContain('⚡ Auto-fit');
    expect(HTML).not.toContain('`✅ Synced');
    expect(HTML).not.toContain('📍 Cluster by region');
  });
});

// ── Snapshot Day V2 (2026-08-09): one unified To-Do-style work list ──────────
describe('snapshot day unified work list', () => {
  test('one list over both snapshot APIs — presentation unified, origin preserved', () => {
    expect(REPORTS).toContain("fetch('/api/snapshot/reminders'");
    expect(REPORTS).toContain("fetch('/api/snapshot/tasks'");
    expect(REPORTS).toContain('function buildSnapshotWorkHTML()');
    expect(REPORTS).toContain('return html_prefix + html;');
    expect(REPORTS).toContain('function swModel()'); // reminders + tasks merged for rendering only
    expect(REPORTS).toContain("kind === 'task' ? 'tasks/' : 'reminders/'"); // rows call their own endpoints
    expect(REPORTS).toContain('function swCompare('); // overdue → today → dated → undated ordering
  });

  test('quiet header + composer replace the + Reminder / + Task buttons', () => {
    expect(REPORTS).not.toContain('>+ Reminder</button>');
    expect(REPORTS).not.toContain('>+ Task</button>');
    expect(REPORTS).toContain("' remaining</span>");
    expect(REPORTS).toContain('id="sw-composer-input"');
    expect(REPORTS).toContain('swComposerKey(event)');
    expect(REPORTS).toContain("if (!text) { ev.target.blur(); __swFocus = null; return; }"); // Enter on empty never creates
    expect(REPORTS).toContain('function snapRenderWork()'); // surgical re-render keeps the caret
    expect(REPORTS).toContain('function swEditCommit'); // inline title editing (Enter saves, Escape restores)
    expect(REPORTS).toContain("opIcon('check'"); // icon-system check mark, never a literal character
  });

  test('delete is optimistic with toast undo; no prompt()/confirm() anywhere', () => {
    expect(REPORTS).toContain('function swDelete(');
    expect(REPORTS).toContain('function swUndoToast(');
    expect(REPORTS).toContain('function swRestore('); // hard-delete backend → Undo re-creates the row
    expect(REPORTS).not.toContain("prompt('Task:')");
    expect(REPORTS).not.toContain("prompt('Reminder title:')");
    expect(REPORTS).not.toContain("confirm('Delete this task?')");
    // the reminder-specific '+1h / Dismiss' inline controls are gone from list rows
    expect(REPORTS).not.toContain("'defer',{minutes:60})\">+1h</button>");
    expect(REPORTS).toContain('function snapReminderAct('); // dismiss/defer stay for the notification surface
  });

  test('completion + collapsible Completed section persist via API and localStorage', () => {
    expect(REPORTS).toContain("(done ? 'complete' : 'reopen')"); // completion circle uses the API lifecycle
    expect(REPORTS).toContain('__swPendingDone'); // ~800ms animation with cancel-on-second-click
    expect(REPORTS).toContain("localStorage.getItem('sw_completed_collapsed')");
    expect(REPORTS).toContain('function swToggleCompleted()');
  });

  test('snapshot/report panel emoji sweep held', () => {
    expect(REPORTS).not.toContain('🚗 Travel ·');
    expect(REPORTS).not.toContain('🗺 Travel Logbook');
    expect(REPORTS).not.toContain('⚠ No address');
  });
});

// ── Scheduler UI refinement (2026-08-07) ─────────────────────────────────────
describe('scheduler ui refinement', () => {
  test('brand is Opa with the organic pebble mark', () => {
    expect(HTML).toContain('<h1 class="brand-opa">Opa</h1>');
    expect(HTML).toContain('.brand-pebble {');
    expect(HTML).not.toContain('Opal Therapy <span class="sub">Scheduler</span>');
  });

  test('calendar toolbar hides integration clutter without removing the sync machinery', () => {
    expect(HTML).toContain('.cal-topbar .tz-label, .cal-topbar #cal-sync-strip { display: none !important; }');
    // the underlying controls still exist in the DOM (functionality intact)
    expect(HTML).toContain('id="cal-sync-strip"');
    expect(HTML).toContain('id="btn-outlook-only"');
  });

  test('Month and Day share the centred content frame; Scheduler uses full width', () => {
    expect(HTML).toContain('--cal-frame: 1060px;');
    expect(HTML).toContain('#month-scroll-area .month-section { max-width: var(--cal-frame) !important');
    expect(HTML).toContain('.cal-grid.view-day { max-width: 860px; margin: 0 auto; width: 100%; }');
    expect(HTML).not.toContain('#master-grid');
  });
});

// ── Calendar polish: separation + title recovery (2026-08-07) ────────────────
describe('calendar polish', () => {
  test('back-to-back events carry a real 4px separation gap', () => {
    expect(HTML).toContain('const px = min / 60 * HOUR_PX;\n  return Math.max(px - 4,'); // sessionTileHeight
    expect(HTML).not.toContain('* HOUR_PX - 2)');
    expect(HTML).not.toContain('box-shadow: 0 2px 0 0 var(--bg');
  });

  test('missing Outlook titles show a recovery state, never (No subject)', () => {
    expect(HTML).toContain('function scheduleTitleRecovery()');
    expect(HTML).toContain('Syncing title…');
    expect(HTML).toContain("'Untitled event'");
    expect(HTML).not.toContain('>(No subject)</em>');
    // bounded: one delta refresh per session, quiet failure toast
    expect(HTML).toContain('window.__titleRecoveryDone || __titleRecoveryPending');
    expect(HTML).toContain('Event title could not be synced from Outlook');
  });
});

// ── Playful-premium visual pass (2026-08-08) ─────────────────────────────────
describe('playful premium design pass', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');

  test('every served page loads the Plus Jakarta Sans typeface', () => {
    const pages = fs.readdirSync(FRONTEND).filter((f) => f.endsWith('.html'));
    for (const page of pages) {
      const html = fs.readFileSync(path.join(FRONTEND, page), 'utf8');
      expect(html).toContain('family=Plus+Jakarta+Sans');
    }
  });

  test('legacy purple brand and cyan accent are fully retired', () => {
    const pages = fs.readdirSync(FRONTEND).filter((f) => f.endsWith('.html'));
    for (const page of pages) {
      const html = fs.readFileSync(path.join(FRONTEND, page), 'utf8');
      expect(html).not.toContain('#5b6af0');
      expect(html).not.toContain('#00a8cc');
    }
  });

  test('token layer defines the dual-accent warm system', () => {
    expect(HTML).toContain('--accent: #0f7c6c;');
    expect(HTML).toContain('--accent-2: #d96f4e;');
    expect(HTML).toContain('--bg: #faf6f0;');
    expect(HTML).toContain('--now: var(--accent-2);');
  });

  test('keyboard focus is visible via a zero-specificity global rule', () => {
    expect(HTML).toContain(':focus-visible');
    expect(HTML).toContain('--focus-ring');
  });

  test('reduced motion support is retained', () => {
    expect(HTML).toContain('@media (prefers-reduced-motion: reduce)');
  });

  test('brand pebble has its living-cell idle motion', () => {
    expect(HTML).toContain('@keyframes pebbleMorph');
    expect(HTML).toContain('@keyframes pebbleDrift');
    expect(HTML).toContain('animation: pebbleMorph 8s ease-in-out infinite, pebbleSway 13s ease-in-out infinite;');
    expect(HTML).toContain('@keyframes pebbleSway');
  });
});

// ── Master Scheduler Phase 1 (2026-08-08) ────────────────────────────────────
describe('master scheduler phase 1', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const SCHED_JS  = fs.readFileSync(path.join(FRONTEND, 'scheduler.js'), 'utf8');
  const SCHED_CSS = fs.readFileSync(path.join(FRONTEND, 'scheduler.css'), 'utf8');

  test('scheduler assets are linked and the root container exists', () => {
    expect(HTML).toContain('<link rel="stylesheet" href="/scheduler.css?v=p10" />');
    expect(HTML).toContain('<script src="/scheduler.js?v=p12" defer></script>');
    expect(HTML).toContain('id="scheduler-root"');
  });

  test('the legacy master week grid is fully retired (no duplicate calendars)', () => {
    ['MASTER_CAL', 'loadMasterCalendar', 'initMasterTimeCol', 'mcol-mon', 'mch-mon',
     'master-grid', 'master-time-col'].forEach((sym) => {
      expect(HTML).not.toContain(sym);
    });
  });

  test('mode wiring delegates to OpalScheduler', () => {
    expect(HTML).toContain('window.OpalScheduler.open()');
    expect(HTML).toContain("window.OpalScheduler.nav('today')");
    expect(HTML).toContain('>Scheduler</button>');
  });

  test('scheduler uses only aggregated endpoints (never one request per therapist)', () => {
    expect(SCHED_JS).toContain('/api/calendar/master?startDate=');
    expect(SCHED_JS).toContain('/api/scheduler/availability?date=');
    expect(SCHED_JS).toContain('/api/scheduler/common-availability');
    expect((SCHED_JS.match(/fetch\(/g) || []).length).toBe(7); // master + availability x2 + common + finder + sdk-url + map-points
  });

  test('cross-therapist tiles use safe labels, never raw Outlook subjects', () => {
    expect(SCHED_JS).toContain('safeLabel(it.ev, mode)');
    expect(SCHED_JS).toContain("return TYPE_LABELS[ev.eventType] || 'Busy';");
    // '(No subject)' may appear only inside the placeholder DETECTOR, never as output
    expect(SCHED_JS).toContain('function isPlaceholderTitle');
  });

  test('scheduler visuals stay on design tokens and carry no emojis', () => {
    expect(SCHED_CSS).toContain('var(--accent');
    expect(SCHED_CSS).toContain('var(--c-therapy)');
    expect(SCHED_CSS).toContain('var(--now)');
    const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(EMOJI.test(SCHED_JS)).toBe(false);
    expect(EMOJI.test(SCHED_CSS)).toBe(false);
  });

  test('back-to-back blocks keep the 4px separation rule in the matrix too', () => {
    // horizontal geometry: block width is duration*PPM minus the 4px gap
    expect(SCHED_JS).toContain('* PPM - 4)');
  });
});

// ── Billable/non-billable booking picker (2026-08-08) ────────────────────────
describe('grouped booking-type picker', () => {
  test('billable + non-billable sections with collapsible groups', () => {
    expect(HTML).toContain('class="bk-section-label">Billable<');
    expect(HTML).toContain('>Non-billable<');
    for (const g of ['Direct services', 'Telehealth', 'NDIA Requested Reports', 'Non-face-to-face']) {
      expect(HTML).toContain('<summary>' + g + '</summary>');
    }
    // Provider travel is not a booking type (4 Oct 2026): travel comes from
    // the day's physical appointments and is moved on the calendar.
    expect(HTML).not.toContain('<summary>Provider travel</summary>');
    for (const leaf of ['Assessment Session', 'Initial Assessment / Consultation',
      'MDT Meeting', 'Telehealth Therapy Session', 'Therapy Session',
      'Functional Capacity Assessment (FCA)', 'Assistive Technology (AT)', 'Progress Report', 'Support Letter',
      'Case Noting', 'Resource Preparation', 'Emails', 'Phone Calls',
      'Professional development', 'Supervision', 'Lunch']) {
      expect(HTML).toContain('>' + leaf + '</button>');
    }
    // No "– Early Intervention Under 9" copy of each type, and no Early
    // Intervention switch either: age decides at invoicing (7 Dec 2026). MDU is gone.
    expect(HTML).not.toContain('Early Intervention Under 9</button>');
    expect(HTML).not.toContain('>MDU Meeting<');
    expect(HTML).not.toContain('id="bk-ei-toggle"');
    // Telehealth is its own group; reports are "NDIA Requested Reports" (3 Dec 2026).
    expect(HTML).toContain('<summary>Telehealth</summary>');
    expect(HTML).toContain('<summary>NDIA Requested Reports</summary>');
    expect(HTML).not.toContain('<summary>Requested reports</summary>');
    const tele = HTML.indexOf('id="bk-telehealth-services"');
    expect(HTML.indexOf("data-leaf=\"telehealth\"", tele)).toBeGreaterThan(tele);
    expect(HTML.slice(HTML.indexOf('id="bk-direct-services"'), tele)).not.toContain('data-leaf="telehealth"');
    expect(HTML).not.toContain('toggleBookingEarlyIntervention');
    // Picking a client shows "Early intervention" / "DOB unknown" from the age rule.
    expect(HTML).toContain('bookingEiIndicate(p, card);');
    const ind = HTML.slice(HTML.indexOf('function bookingEiIndicate'), HTML.indexOf('function bookingIsEarlyIntervention'));
    expect(ind).toContain("'/api/early-intervention/clients/'");
    expect(ind).toContain("'Early intervention' : 'DOB unknown'");
    // A booking never carries the old flag.
    expect(HTML).toContain("function bookingEiFields() { return {}; }");
    expect(HTML).toContain('function selectBookingLeaf');
    expect(HTML).toContain('selectBookingCat(leaf.cat)'); // rides the existing category plumbing
  });

  test('Swap type changes the same event in place, and early intervention is a per-client override (7 Dec 2026)', () => {
    const start = HTML.indexOf('var BD_SWAP_KINDS');
    const body = HTML.slice(start, HTML.indexOf('async function __bspFinishSwap', start));
    // A dropdown of the plain Smart Booking types → Confirm → the server swaps THIS event.
    expect(body).toContain('id="bd-swap-kind"');
    expect(body).toContain('>Confirm</button>');
    expect(body).toContain('/swap-type`');
    for (const g of ['Direct services', 'Telehealth', 'NDIA Requested Reports', 'Non-face-to-face', 'Non-billable']) {
      expect(body).toContain("'" + g + "'");
    }
    // Never Smart Booking, never a new appointment, never the old EI switch.
    expect(body).not.toContain('openPrefilled');
    expect(body).not.toContain('__bspSwap');
    expect(body).not.toContain('setBookingEarlyIntervention');
    expect(body).not.toContain('bd-swap-ei');
    expect(body).not.toMatch(/method: 'DELETE'/);
    expect(body).not.toContain("'/api/outlook/events'");
    // Early intervention: a tick per client → "Confirm the change" → stored on the event.
    expect(body).toContain('Confirm the change');
    expect(body).toContain('/early-intervention`');
    expect(body).toContain("method: 'PUT'");
    expect(HTML).toContain('if (document.getElementById(\'bd-ei-row\')) bdLoadEi(id);');
  });

  test('client rules: required for direct services and reports, optional for non-face-to-face', () => {
    const start = HTML.indexOf('var BOOKING_LEAVES = {');
    const leaves = HTML.slice(start, HTML.indexOf('\n};', start));
    const rule = (id) => (leaves.match(new RegExp("'" + id + "':\\s*\\{[^}]*client: '(\\w+)'")) || [])[1];
    expect(rule('mdu')).toBeUndefined();
    for (const id of ['assessment', 'assessment-ei', 'initial', 'initial-ei', 'mdt', 'telehealth', 'telehealth-ei', 'therapy', 'therapy-ei',
      'fca', 'at-report', 'progress-report', 'support-letter']) expect(rule(id)).toBe('required');
    for (const id of ['case-noting', 'resource-prep', 'emails', 'phone-calls']) expect(rule(id)).toBe('optional');
    for (const id of ['pd', 'supervision', 'lunch']) expect(rule(id)).toBe('none');
    // Each non-face-to-face leaf names itself — none rides the case-noting form.
    expect(leaves).toContain("'resource-prep':   { cat: 'custom'");
    expect(leaves).toContain("'case-noting':     { cat: 'custom'");
    // The panel enforces it before anything is sent; the server checks again.
    expect(HTML).toContain("if (rule === 'required' && !bookingClientFor())");
    expect(HTML).toContain('id="bk-client-none"');
  });

  test('one click, one booking', () => {
    const start = HTML.indexOf('async function createBookingNow()');
    const body = HTML.slice(start, HTML.indexOf('/* ---------- Step 4', start));
    expect(body).toContain('if (BOOKING_STATE.submitting) return;');
    expect(body).toContain('BOOKING_STATE.requestId = newBookingRequestId();');
    // Q-02 (21 Nov 2026): the id is kept while the form is unchanged, so a
    // retry after a lost answer is deduped; an edit or a save replaces it.
    expect(body).toContain('if (!BOOKING_STATE.requestId || BOOKING_STATE.requestFp !== _fp) {');
    expect(body).not.toContain('BOOKING_STATE.requestId = null;');
    expect(HTML).toMatch(/function resetWizard\(\) \{\s+\/\/ Saved[^\n]*\n\s+BOOKING_STATE\.requestId = null;/);
    // A create with no answer says it may have saved — never "not saved".
    expect(HTML).toContain("showToast('May not have saved', BOOKING_UNKNOWN_MSG, 'warn');");
    expect(HTML).not.toContain("showToast('Appointment not saved', oErr.message || 'network error', 'warn');");
    // Q-03: an HTML error page is read as no body, never a parser error.
    expect(HTML).not.toContain('const oResult = await oResp.json();');
    // Q-04: one dirty-tracking listener, however often the panel opens.
    expect(HTML).toContain("addEventListener('input', _bspMarkDirty);");
    expect(HTML).not.toContain("addEventListener('input', () => { _bspDirty = true; }");
    expect(body).toMatch(/if \(btn\) btn\.disabled = true;\s+try \{\s+await confirmBooking\(\);/);
    // Both save paths send the request id the server dedupes on.
    expect((HTML.match(/requestId: BOOKING_STATE\.requestId/g) || []).length).toBe(2);
    // A new booking starts clean — no title or type from the last one.
    expect(HTML).toMatch(/function resetWizard\(\) \{[\s\S]{0,600}BOOKING_STATE\.serviceType = null;[\s\S]{0,600}'custom-name'/);
  });

  test('a new booking remembers nothing from the last one', () => {
    const start = HTML.indexOf('function resetWizard() {');
    const body = HTML.slice(start, HTML.indexOf('\n}\n', start));
    // No client (the stored one came back through getSelectedPatient's fallback),
    // no case, no travel chain, no location, and no booking type pre-picked.
    for (const s of ['BOOKING_STATE.selectedPatient = null;', 'BOOKING_STATE.selectedCaseId = null;',
      'BOOKING_STATE.chainAfter = null;', "_loc.value = ''", '_uns.checked = false', 'selectBookingCat(null);']) {
      expect(body).toContain(s);
    }
    expect(body).not.toContain("selectBookingCat('client')");
    // Create needs a booking type — never a silent "therapy" default.
    expect(HTML).toContain('if (!cat || !currentBookingLeaf()) {');
    // A fresh panel is for your own calendar, at 9:00 for an hour, no day picked.
    // No "Booking for" picker: your own calendar, unless the Scheduling
    // Assistant handed over a therapist (shown read-only).
    expect(HTML).toMatch(/if \(!opts\.keepState\) \{\s+_bspHandoffTherapistId = opts\.forTherapistId \|\| null;\s+_bspSelectedTherapist = null;/);
    const strip = HTML.slice(HTML.indexOf('function renderBspTherapistStrip() {'), HTML.indexOf('function selectBspTherapist('));
    expect(strip).toContain("if (!_bspSelectedTherapist) { strip.style.display = 'none';");
    expect(strip).not.toContain('bsp-t-chip');
    expect(strip).not.toContain('<select');
    expect(HTML).toMatch(/No slot clicked — a fresh form[\s\S]{0,200}startEl\.value = '09:00'[\s\S]{0,200}\.bsp-day-chip\.active/);
    // Add-a-stop and Book Another pick no booking type for the therapist.
    const TRAVEL = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/current/travel.js'), 'utf8');
    expect(TRAVEL).not.toContain('firstClientLeaf');
  });

  // 19 Nov 2026 — leaving the address field fills the route line / MMM zone
  // above the button; inside the scrolling form it dropped ~116 px mid-click
  // and the release landed on text. It is pinned in a footer now.
  test('Create appointment is pinned in a footer outside the scrolling booking form', () => {
    const init = HTML.slice(HTML.indexOf('function initBookingPanel() {'), HTML.indexOf('function openBookingPanel('));
    expect(init).toContain("foot.id = 'bsp-footer';");
    expect(init).toMatch(/closest\('\.step-actions'\)/);
    expect(init).toContain('panel.appendChild(foot);');
    expect(HTML).toMatch(/\.bsp-footer \{\s*flex-shrink: 0;/);
    expect(HTML).toMatch(/\.bsp-footer #create-booking-btn \{ user-select: none;/);
  });

  test('a move that can happen applies at once — only a blocked move opens the review', () => {
    const src = HTML.slice(HTML.indexOf('function openMoveImpact('), HTML.indexOf('function closeImpactModal()'));
    const run = (impact) => {
      const calls = { commit: 0, toasts: [], modal: false, notes: [] };
      const doc = { getElementById: () => ({ style: {}, classList: { add: () => { calls.modal = true; } }, set textContent(v) {}, set innerHTML(v) {}, set className(v) {} }) };
      const fn = new Function('SESSIONS', 'commitMove', 'showToast', 'document', 'window', 'TYPE_LABEL', 'DAY_LABEL', 'fmtTime', 'fmtMin', 'sessionKindLabel',
        'var escapeHtml = (v) => String(v); var pendingMove, drag; var __commit = commitMove; commitMove = function () { __commit(pendingMove); };' + src + '; return openMoveImpact;');
      const open = fn({ s1: { day: 'thu', startH: 20, startM: 0, endH: 20, endM: 19, type: 'therapy' } },
        (pm) => { calls.commit++; calls.notes.push(pm && pm.notes); }, (t, sub) => calls.toasts.push([t, sub]), doc, {}, {}, {}, () => '', () => '', () => 'Therapy Session');
      open('s1', 'thu', 1200, 30, impact);
      return calls;
    };
    const warn = run({ verdict: 'warn', impacts: [{ sev: 'warn', ttl: 'Outside working hours', sub: '…' }] });
    expect([warn.commit, warn.modal]).toEqual([1, false]);
    // 21 Nov 2026 (audit U-13): no "Moved" before the server has it — the
    // notes ride on the move and the save's own toast carries them.
    expect(warn.toasts).toEqual([]);
    expect(warn.notes[0]).toEqual(['Outside working hours']);
    expect(run({ verdict: 'ok', impacts: [] })).toMatchObject({ commit: 1, modal: false });
    const blocked = run({ verdict: 'blocker', impacts: [{ sev: 'blocker', ttl: 'Overlaps 8:00pm', sub: '…' }] });
    expect([blocked.commit, blocked.modal]).toEqual([0, true]);
  });

  test('the proposed block shows the client picked now, not the first one it drew', () => {
    expect(HTML).toContain('function refreshProposedClientLabel()');
    // A card click and "No client" both relabel the proposal.
    expect((HTML.match(/refreshProposedClientLabel\(\);/g) || []).length).toBeGreaterThanOrEqual(2);
    const label = HTML.slice(HTML.indexOf('function _proposedClientName()'), HTML.indexOf('function renderCalendarPreviewBlocks('));
    const fn = new Function('getSelectedPatient', 'calProposedLabel', 'document', label + '; return { name: _proposedClientName, refresh: refreshProposedClientLabel };');
    let picked = { first: 'Noah', last: 'Mathew' };
    const block = { dataset: { startMin: '1020', durationMin: '60' }, innerHTML: '' };
    const api = fn(() => picked, (st, dur, who) => st + '/' + dur + '/' + who, { querySelectorAll: () => [block] });
    api.refresh();
    expect(block.innerHTML).toBe('1020/60/Noah Mathew');
    picked = { first: 'Tiffany', last: 'Marchese' };
    api.refresh();
    expect(block.innerHTML).toBe('1020/60/Tiffany Marchese');
    // Only the booking panel's own client list counts as "selected".
    expect(HTML).toContain("document.querySelector('#patient-list .patient-card.selected')");
  });

  test('direct services map to Splose services without showing billing codes', () => {
    expect(HTML).toContain('function directLeafForService(title)');
    expect(HTML).toContain('refreshDirectServiceAvailability()');
    // Live Splose names never become button labels.
    const start = HTML.indexOf('async function loadSploseServices()');
    const body = HTML.slice(start, HTML.indexOf('function refreshDirectServiceAvailability', start));
    expect(body).not.toContain('box.innerHTML');
    // Splose names map to the right leaf; Early Intervention never lands on the plain one.
    const fnSrc = HTML.slice(HTML.indexOf('function directLeafForService(title)'), HTML.indexOf('/* Fill each direct-service leaf'));
    const directLeafForService = new Function(fnSrc + '; return directLeafForService;')();
    expect(directLeafForService('Therapy Session (Early Intervention - Under 9) (Occupational Therapy)')).toBe('therapy-ei');
    expect(directLeafForService('Therapy Session (Occupational Therapy)')).toBe('therapy');
    expect(directLeafForService('Telehealth Therapy Session (Under 9)')).toBe('telehealth-ei');
    expect(directLeafForService('Telehealth Session')).toBe('telehealth');
    expect(directLeafForService('Initial Assessment / Consultation')).toBe('initial');
    expect(directLeafForService('Initial Assessment - Early Intervention')).toBe('initial-ei');
    expect(directLeafForService('Assessment Session')).toBe('assessment');
    expect(directLeafForService('MDT Meeting')).toBe('mdt');
    expect(directLeafForService('MDU Meeting')).toBe('mdt');
    expect(directLeafForService('Provider Travel')).toBeNull();
    // Appointment services since 23 Dec 2026, never a direct session.
    for (const n of ['Functional Capacity Assessment', 'Assessment Report', 'Case Management', 'Case Noting and Documentation', 'Resource Preparation', 'Support Letter']) {
      expect(directLeafForService(n)).toBeNull();
    }
    expect(directLeafForService('Initial Assessment/Consultation')).toBe('initial');
  });

  test('a non-client booking is classified by its leaf and shows once', () => {
    const start = HTML.indexOf('async function confirmBooking()');
    const body = HTML.slice(start, HTML.indexOf('// ── Client session path', start));
    // Resource preparation is a support activity, not Admin / Case noting.
    expect(body).toContain("'resource-prep': ['Report Writing', 'report']");
    expect(body).toContain('categories: [outlookCategory]');
    expect(body).toContain('type: tileType');
    expect(body).not.toContain("type: 'admin'");
    // The optimistic tile carries the saved row and the Outlook stamp, so the
    // reload's __clearOutlookTiles sweep replaces it instead of duplicating it.
    expect(body).toContain('dbId: newDbId, outlookId');
    expect(body).toContain('SESSIONS[_optId].outlookSynced = true');
    expect(body).toContain("dataset.outlookTile = '1'");
  });
});

// ── Master Scheduler Phase 2: availability layer (2026-08-08) ────────────────
describe('master scheduler phase 2 availability', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const SCHED_JS  = fs.readFileSync(path.join(FRONTEND, 'scheduler.js'), 'utf8');
  const SCHED_CSS = fs.readFileSync(path.join(FRONTEND, 'scheduler.css'), 'utf8');

  test('the availability engine drives the matrix itself — always loaded, engine-derived paint', () => {
    expect(SCHED_JS).toContain('function loadAvailability');
    expect(SCHED_JS).toContain('trackPaint(');           // engine segments -> row paint
    expect(SCHED_JS).toContain('slotVerdict(');          // engine segments -> proposed-slot status
    expect(SCHED_JS).not.toContain('SCHED.overlay');     // the optional-overlay era is retired
  });

  test('availability visuals are calm opal tints, not bright green fills', () => {
    expect(SCHED_CSS).toContain('rgba(15, 124, 108, 0.07)'); // common-free wash stays calm
    expect(SCHED_CSS).not.toMatch(/#(00ff00|0f0|4ade80|22c55e)/i);
    expect(SCHED_CSS).toContain('.sm-row.sch-notworking .sm-track'); // not-working rows stay muted
    expect(SCHED_CSS).toContain('.sm-paint-leave');                  // leave keeps its own pattern
  });

  test('default-hours honesty badge and capacity are wired', () => {
    expect(SCHED_JS).toContain("availabilityConfidence === 'default'");
    expect(SCHED_JS).toContain('default hours');
    expect(SCHED_JS).toContain('capacity.availableMin');
  });

  test('common availability highlights the matrix header, server-verified', () => {
    expect(SCHED_JS).toContain('function fetchCommon');            // canonical server intersection
    expect(SCHED_JS).toContain('commonFreeWindows');               // instant client-side mirror
    expect(SCHED_JS).toContain('function jumpToMinute');
    expect(SCHED_JS).toContain('minDurationMin: SCHED.common.minDur');
  });

  test('backend engine and routes exist with privacy-safe payload mapping', () => {
    const ENGINE = fs.readFileSync(path.join(__dirname, '..', 'availability-engine.js'), 'utf8');
    const ROUTES = fs.readFileSync(path.join(__dirname, '..', 'scheduler-routes.js'), 'utf8');
    expect(ENGINE).toContain('function computeDayAvailability');
    expect(ENGINE).toContain('function intersectAvailability');
    expect(ENGINE).toContain('function isEventBlockingAvailability');
    expect(ROUTES).toContain('requireMasterCalendarAccess');
    // the segment mapping exposes times/types/ids only — no content field access
    expect(ROUTES).toContain('startMin: s.startMin, endMin: s.endMin, type: s.type,');
    expect(ROUTES).not.toMatch(/\.title\b|client_name/);
  });
});

// ── Master Scheduler Phase 3: quick availability finder (2026-08-08) ─────────
describe('master scheduler phase 3 finder', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const SCHED_JS  = fs.readFileSync(path.join(FRONTEND, 'scheduler.js'), 'utf8');
  const ROUTES = fs.readFileSync(path.join(__dirname, '..', 'scheduler-routes.js'), 'utf8');

  test('availability search consumes the canonical engine — no frontend availability math', () => {
    expect(ROUTES).toContain('engine.classifyCandidate');
    expect(ROUTES).toContain('engine.rangeWindows');
    expect(ROUTES).toContain('engine.nearestAlternatives');
    expect(ROUTES).toContain('/api/scheduler/find-availability'); // capability preserved server-side
    // the matrix itself is now the finder result: toolbar start/duration + band
    expect(SCHED_JS).toContain('/api/scheduler/candidates');
    // stale responses can never overwrite newer criteria
    expect(SCHED_JS).toContain('if (gen !== f.gen) return;');
  });

  test('results are factual — no fit tiers, scores or geographic claims', () => {
    for (const banned of ['Best Fit', 'Good Fit', 'Poor Fit', 'best choice', 'close to client', '% match']) {
      expect(SCHED_JS).not.toContain(banned);
    }
  });

  test('view-calendar and schedule actions integrate with existing surfaces', () => {
    expect(SCHED_JS).toContain('sm-cand');       // candidate cards drive the matrix selection
    expect(SCHED_JS).toContain('jumpToMinute');  // picking a result scrolls + flashes the row
    expect(SCHED_JS).toContain('openBookingPanel(tid ? { forTherapistId: tid } : {})'); // hands the therapist to the panel
    expect(SCHED_JS).toContain('sch-req-slot'); // requested slot emphasised on the time scale
  });

  test('unavailable reasons stay content-free', () => {
    expect(SCHED_JS).toContain("'Busy until '");
    expect(ROUTES).toContain("busy: 'Busy'");
  });
});

// ── Master Scheduler Phase 4: enhanced focus mode (2026-08-08) ───────────────
describe('master scheduler phase 4 focus mode', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const SCHED_JS  = fs.readFileSync(path.join(FRONTEND, 'scheduler.js'), 'utf8');
  const SCHED_CSS = fs.readFileSync(path.join(FRONTEND, 'scheduler.css'), 'utf8');

  test('focus header: capacity language is scheduling, never performance', () => {
    expect(SCHED_JS).toContain('sch-fh-stats');
    expect(SCHED_JS).toContain("'</strong> clinical</span>'");
    expect(SCHED_JS).toContain("'</strong> available</span>'");
    expect(SCHED_JS).toContain('Next available ');
    expect(SCHED_JS).toContain('No further availability today');
    for (const banned of ['productivity', 'performance', 'efficiency rating', 'utilisation score']) {
      expect(SCHED_JS.toLowerCase()).not.toContain(banned);
    }
  });

  test('gaps are actionable cards fed by the canonical engine', () => {
    expect(SCHED_JS).toContain('sch-avl-card');
    expect(SCHED_JS).toContain('+ Add appointment');
    expect(SCHED_JS).toContain('snap15(clicked)'); // click-within-gap snapping
    expect(SCHED_JS).toContain("'Buffer time'");   // buffers explained in slot verdicts
    expect(SCHED_CSS).toContain('.sch-avl-card');
  });

  test('therapist details are a contextual inspector over the live matrix', () => {
    expect(SCHED_JS).toContain("openInspector('therapist'");  // row click opens the drawer
    expect(SCHED_JS).toContain('function loadWeekCapacity');  // week capacity strip retained
    expect(SCHED_JS).toContain('buildTherapistInspector');
  });

  test('friendly non-working/leave states in focus', () => {
    expect(SCHED_JS).toContain("isn't scheduled to work this day.");
    expect(SCHED_JS).toContain(' is on leave this day.');
  });
});

// ── Master Scheduler Phases 5+6: map + footprints (2026-08-08) ───────────────
describe('master scheduler phases 5-6 map', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const SCHED_JS  = fs.readFileSync(path.join(FRONTEND, 'scheduler.js'), 'utf8');
  const ROUTES = fs.readFileSync(path.join(__dirname, '..', 'scheduler-routes.js'), 'utf8');
  const GEO = fs.readFileSync(path.join(__dirname, '..', 'geo.js'), 'utf8');

  test('map SDK is lazy-loaded via the server-side key proxy only', () => {
    expect(SCHED_JS).toContain("fetch('/api/maps/sdk-url'");
    expect(SCHED_JS).not.toMatch(/key=AIza/);
    expect(SCHED_JS).toContain("m.sdk === 'ready'"); // calendar never blocks on the SDK
  });

  test('map payload is allowlist-built at suburb precision', () => {
    expect(GEO).toContain('function buildSchedulerMapPoint');
    expect(GEO).toContain("precision: 'suburb'");
    expect(ROUTES).toContain('/api/scheduler/map-points');
    expect(ROUTES).toContain('requireMasterCalendarAccess');
    expect(ROUTES).toContain('telehealth += 1');
  });

  test('footprints are derived daily, clustered, and never stored', () => {
    expect(SCHED_JS).toContain('function clusterPoints');
    expect(SCHED_JS).toContain('function convexHull');
    expect(SCHED_JS).toContain('dedupSuburbPoints');
    expect(SCHED_JS).toContain('if (cluster.length < 3) return;'); // 1-2 points: markers only
    expect(SCHED_JS).not.toContain('therapist_daily_footprints');
    expect(SCHED_JS).toContain('Operating areas');
  });

  test('cross-highlighting both directions + viewport respect', () => {
    expect(SCHED_JS).toContain('mapEmphasiseEvent');
    expect(SCHED_JS).toContain('mapHighlightTiles');
    expect(SCHED_JS).toContain('m.userMoved = true');
    expect(SCHED_JS).toContain('View on calendar');
  });
});

// ── Master Scheduler Phases 7+8: candidates + travel (2026-08-08) ────────────
describe('master scheduler phases 7-8 candidates', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const SCHED_JS  = fs.readFileSync(path.join(FRONTEND, 'scheduler.js'), 'utf8');
  const ROUTES = fs.readFileSync(path.join(__dirname, '..', 'scheduler-routes.js'), 'utf8');
  const GEO = fs.readFileSync(path.join(__dirname, '..', 'geo.js'), 'utf8');

  test('deterministic tiers with explanations — no percentages, no AI', () => {
    expect(ROUTES).toContain('scorer.scoreCandidate');
    expect(ROUTES).toContain('travelFeas.evaluateTravelFeasibility');
    expect(SCHED_JS).toContain("best: 'Best fit'");
    expect(SCHED_JS).not.toMatch(/\d+% match/);
    expect(SCHED_JS).not.toContain('internalScore'); // score stays server-side
  });

  test('two-stage cost model: routes only for the viable shortlist', () => {
    expect(ROUTES).toContain('ROUTE_STAGE_LIMIT');
    expect(GEO).toContain('function travelMinutesBetween');
    expect(GEO).toContain('_routeCache');
    expect(GEO).toContain('WA Australia'); // suburb strings only to the provider
  });

  test('travel infeasibility is a hard slot exclusion with alternatives', () => {
    expect(ROUTES).toContain("feas.status === 'travel_infeasible'");
    expect(ROUTES).toContain('findFeasibleAlternative');
    expect(SCHED_JS).toContain('Not practical for this location');
    expect(SCHED_JS).toContain('Closest feasible option');
  });

  test('temporary client marker is visually distinct and never persisted', () => {
    expect(SCHED_JS).toContain('mapShowClientPoint');
    expect(SCHED_JS).toContain('not yet booked');
    expect(SCHED_JS).toContain('m.clientMarker.setMap(null)');
  });
});

// ── Outlook-only calendar mirror (2026-08-09) ────────────────────────────────
// Directive: the app and Outlook mirror each other; Splose serves patient/
// client data only and neither feeds nor receives calendar events by default.
describe('outlook-only booking mirror', () => {
  const booking = () => HTML.slice(
    HTML.indexOf('async function confirmBooking()'),
    HTML.indexOf('function resetWizard()'));

  test('confirmBooking never writes to Splose — no Splose endpoints in the booking flow', () => {
    expect(booking()).not.toContain('/api/splose/appointments');
    expect(booking()).not.toContain('/api/splose/busy-times');
    expect(booking()).not.toContain("'Saving to Splose…'");
  });

  test('client sessions use the imported-event conventions (title + category)', () => {
    expect(booking()).toContain('`Client Appointment — ${_patName}`');
    expect(booking()).toContain("'Client Appointments'");
    expect(booking()).toContain("'Creating appointment…'");
  });

  test('no fake Splose reference IDs or false "Written to Splose" claims in the modal', () => {
    expect(booking()).not.toContain('Written to Splose');
    expect(booking()).not.toContain('Math.random()*89999');
  });

  test('Splose scheduling-ID hard-blocks are gone; patient selection is still required', () => {
    expect(booking()).not.toContain('Practitioner or location not configured');
    expect(booking()).not.toContain('No Splose service mapped');
    expect(booking()).not.toContain("Patient's active case hasn't loaded yet");
    expect(booking()).toContain("showToast('No patient selected'");
  });
});

describe('splose calendar decoupling (patients only)', () => {
  test('loadSploseAppointmentsIntoSessions is a no-op unless the backend flag enables it', () => {
    expect(HTML).toContain('window.SPLOSE_CALENDAR_SYNC_ENABLED = false;');
    expect(HTML).toContain("if (window.SPLOSE_CALENDAR_SYNC_ENABLED !== true) return; // Splose: patients only");
  });

  test('header pill reports the honest patients-only state and reads the backend flag', () => {
    expect(HTML).toContain("parts.push('Splose: patients only');");
    expect(HTML).toContain('sp.calendarSyncEnabled === true');
  });

  test('legacy sendToSplose path is gated off with an honest message', () => {
    const fn = HTML.slice(HTML.indexOf('async function sendToSplose()'), HTML.indexOf('function resetAutoFit()'));
    expect(fn).toContain("showToast('Splose calendar sync is off'");
    expect(fn.indexOf('Splose calendar sync is off')).toBeLessThan(fn.indexOf('/api/splose/appointments'));
  });

  test('settings integration card no longer claims Splose syncs the calendar', () => {
    expect(HTML).not.toContain("sloseLastSync.textContent = 'Syncing every 90 seconds'");
    expect(HTML).toContain('Patient data only — calendar sync is Outlook-only');
  });
});

// ── Free-time/gap overlay removed from the calendar (2026-08-09) ─────────────
// Antony's directive: the green hatched "Free window / Idle gap" bands and
// cards crowded the calendar — gone completely. Travel-leg indicators stay.
describe('free-time gap overlay removed', () => {
  test('no gap overlay is rendered and its machinery is gone', () => {
    // Both halves of the surface — the machinery must not come back by moving
    // between the shell and the travel module.
    for (const SRC of [HTML, TRAVEL]) {
      expect(SRC).not.toContain('function renderGapOverlay');
      expect(SRC).not.toContain("el.className = 'gap-overlay'");
      expect(SRC).not.toContain('dismissGapOverlay');
      expect(SRC).not.toContain('isGapDismissed');
      expect(SRC).not.toContain('GAP_DISMISSED_KEY');
      expect(SRC).not.toContain('gap-qa-btn');
    }
    // the render dispatch explicitly skips gap segments
    expect(TRAVEL).toContain('FREE-TIME/GAP OVERLAY REMOVED');
  });

  test('the hatched gap CSS is gone (travel-overlay CSS remains)', () => {
    expect(HTML).not.toContain('.gap-overlay {');
    expect(HTML).not.toContain('.gap-overlay:hover');
    expect(HTML).not.toContain('.gap-overlay.smart {');
    expect(HTML).toContain('.travel-overlay {');
  });

  test('travel-leg indicators still render on the calendar', () => {
    expect(TRAVEL).toContain("el.className = 'travel-overlay ' + seg.kind + (seg.moved ? ' moved' : '') + (seg.tight ? ' tight' : '');");
    expect(TRAVEL).toContain('function renderSegmentOverlay');
    expect(TRAVEL).toContain('openTravelPanel(seg)');
    // the shell still loads the module that draws them, ahead of reports.js
    expect(HTML).toMatch(/<script src="\/travel\.js\?v=\d+" defer><\/script>/);
    expect(HTML.indexOf('/travel.js?v=')).toBeLessThan(HTML.indexOf('/reports.js?v='));
  });

  test('gap segments are still computed for the Snapshot report and suggestions', () => {
    expect(TRAVEL).toContain('function computeDayTravelSegments');
    expect(TRAVEL).toContain("segs.push({ day, kind: 'gap', fromLoc: {}, toLoc: {},");
    // reports.js reads them from here — the cross-module contract
    expect(REPORTS).toContain('computeDayTravelSegments(');
  });
});

// ── Event delete: travel-block cascade + styled confirmation (2026-08-09) ────
// Deleting a calendar event also deletes the travel blocks that belong to it.
// Both entry points (detail drawer + right-click menu) share one flow with a
// styled in-app confirmation — browser confirm()/alert() are gone from it.
describe('event delete cascade UX', () => {
  test('styled confirmation modal exists with a danger action and cascade line', () => {
    expect(HTML).toContain('id="modal-del-event"');
    expect(HTML).toContain('id="del-event-cascade"');
    expect(HTML).toContain('function openDeleteEventModal(');
    expect(HTML).toContain('function closeDeleteEventModal(');
    expect(HTML).toContain('background:var(--danger,#c2412e);');
  });

  test('no browser confirm()/alert() anywhere in the delete flow', () => {
    const flow = HTML.slice(
      HTML.indexOf('function ctxDeleteEvent('),
      HTML.indexOf('// ── Location section builder'));
    expect(flow.length).toBeGreaterThan(1000); // slice sanity
    expect(flow).not.toContain('window.confirm');
    expect(flow).not.toMatch(/\bconfirm\(/);
    expect(flow).not.toMatch(/\balert\(/);
  });

  test('both entry points delegate to the shared flow', () => {
    expect(HTML).toContain(`onclick="bdDeleteEvent('\${id}')"`);   // drawer footer button
    expect(HTML).toContain(`onclick="ctxDeleteEvent('\${id}')"`);  // right-click menu item
    const ctx = HTML.slice(HTML.indexOf('function ctxDeleteEvent('), HTML.indexOf('function ctxDeleteEvent(') + 200);
    expect(ctx).toContain('deleteEventFlow(id)');
    const bd = HTML.slice(HTML.indexOf('function bdDeleteEvent('), HTML.indexOf('function bdDeleteEvent(') + 300);
    expect(bd).toContain('deleteEventFlow(id)');
  });

  test('cascade count comes from a dryRun preview and is stated before deletion', () => {
    expect(HTML).toContain('?dryRun=1');
    expect(HTML).toContain('will also be removed.');
    expect(HTML).toContain('travelBlocksDeleted');
  });

  test('confirmed deletes are optimistic with a quiet toast (cascade counted)', () => {
    expect(HTML).toContain('function performDeleteEvent(');
    expect(HTML).toContain("'Event deleted'");
    expect(HTML).toContain('Event deleted (with ');
    expect(HTML).toContain('function __removeSessionTile(');
  });

  test('travel blocks pushed to Outlook carry their appointment linkage', () => {
    expect(HTML).toContain('relatedEventId,');
    expect(HTML).toContain('SESSIONS[seg.toSessionId] || SESSIONS[seg.fromSessionId]');
  });
});

// ── Support popup: floating window + voice dictation (2026-08-09) ────────────
// Support is a top-level launcher tab for EVERY role; clicking it opens a
// floating, draggable window (NOT a modal — the page behind stays fully
// interactive) with a New-issue form and the user's own tickets. The
// /api/support/* contract is unchanged.
describe('support popup', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const SP_JS = fs.readFileSync(path.join(FRONTEND, 'supportpop.js'), 'utf8');
  const SP_CSS = fs.readFileSync(path.join(FRONTEND, 'supportpop.css'), 'utf8');

  test('assets are linked next to the Opa assets', () => {
    expect(HTML).toContain('<link rel="stylesheet" href="/supportpop.css?v=2" />');
    expect(HTML).toContain('<script src="/supportpop.js?v=1" defer></script>');
  });

  test('Support launcher tab exists for every role and never routes through switchTab', () => {
    const at = HTML.indexOf('id="tab-support-pop"');
    expect(at).toBeGreaterThan(-1);
    const btn = HTML.slice(HTML.lastIndexOf('<button', at), HTML.indexOf('</button>', at));
    expect(btn).toContain('window.SupportPop && window.SupportPop.toggle()');
    expect(btn).not.toContain('data-tab='); // launcher, not a view tab
    // role gating: the default-deny loop targets .tab[data-tab] only, and
    // applyNavRoleVisibility re-asserts the launcher explicitly for all roles
    expect(HTML).toContain("var supLauncher = document.getElementById('tab-support-pop');");
    expect(HTML).toContain("if (supLauncher) supLauncher.style.display = '';");
    // shared tab wiring skips launcher buttons without data-tab
    expect(HTML).toContain("tabs.forEach(t => { if (t.dataset.tab) t.addEventListener('click', () => switchTab(t.dataset.tab)); });");
    // the admin/owner Support Tickets CENTRE view is untouched
    expect(HTML).toContain('data-tab="support"');
    expect(HTML).toContain("if (name === 'support' && typeof supOpenCentre === 'function') supOpenCentre();");
  });

  test('popup is a floating window: draggable, resizable, persisted — no page-dimming layer', () => {
    expect(SP_JS).toContain('function supClampRect(rect, vp)');
    expect(SP_JS).toContain('function supDefaultRect(vp)');
    expect(SP_JS).toContain('var SUP_MIN_W = 360, SUP_MIN_H = 420;');
    expect(SP_JS).toContain("localStorage.setItem('support.window.x'");
    expect(SP_JS).toContain("localStorage.setItem('support.window.height'");
    expect(SP_JS).toContain("panel.setAttribute('role', 'dialog');");
    expect(SP_JS).toContain("if (e.key === 'Escape') SupportPop.close();");
    expect(SP_JS).toContain('setPointerCapture');
    expect(SP_JS).not.toMatch(/backdrop/i); // never a modal
    expect(SP_CSS).not.toMatch(/backdrop/i);
    expect(SP_CSS).toContain('z-index: 1150;'); // above header/drawers, below Opa (1500+)
    expect(SP_CSS).toContain('min-width: 360px; min-height: 420px;');
    expect(SP_CSS).toContain('#supportpop.sp-mobile'); // <700px bottom-sheet
    expect(SP_JS).toContain('function isMobile() { return vp().w < 700; }');
    // a hidden/0x0 viewport must never destroy the saved position
    expect(SP_JS).toContain('if (w < 200 || h < 200)');
  });

  test('account-menu entries and the Resource Hub bridge route into the popup', () => {
    expect(HTML).toContain('if (window.SupportPop && window.SupportPop.openReport) { window.SupportPop.openReport(prefill); return; }');
    expect(HTML).toContain('if (window.SupportPop && window.SupportPop.openMyTickets) { window.SupportPop.openMyTickets(ticketId); return; }');
    // account menu still goes through the stable OpalSupport bridge
    expect(HTML).toContain('onclick="toggleAccountMenu();window.OpalSupport.openReport()"');
    expect(HTML).toContain('onclick="toggleAccountMenu();window.OpalSupport.openMyTickets()"');
  });

  test('My tickets rendering is shared with the drawer, not duplicated', () => {
    expect(HTML).toContain('window.supMySetCtx = function (ctx)');
    expect(HTML).toContain('function supMyEls()');
    expect(HTML).toContain('window.supMySetCtx(null); // legacy drawer opener renders into the drawer');
    expect(SP_JS).toContain('global.supMySetCtx({ body: body, title: el(\'sp-mine-title\'), back: el(\'sp-mine-back\') });');
    expect(SP_JS).toContain('global.supMyShowDetail(ticketId)');
    expect(SP_JS).toContain('global.supMyShowList()');
  });

  test('screenshot precheck + upload exist once and both surfaces use them', () => {
    expect(HTML).toContain('window.supPrecheckScreenshot = function (file)');
    expect(HTML).toContain('window.supUploadScreenshot = async function (ticketId, file)');
    expect(HTML).toContain('var precheckError = window.supPrecheckScreenshot(file);');
    expect(SP_JS).toContain('global.supPrecheckScreenshot(file)');
    expect(SP_JS).toContain('global.supUploadScreenshot(d.ticket.id, file)');
  });

  test('New-issue form keeps the exact report contract and privacy notice', () => {
    expect(SP_JS).toContain("global.supApi('/api/support/tickets', { method: 'POST', body: {");
    expect(SP_JS).toContain('expectedBehaviour:');
    expect(SP_JS).toContain('reportedPriority:');
    expect(SP_JS).toContain('technicalContext: technicalContext');
    expect(SP_JS).toContain('global.createIssueContext()');
    expect(SP_JS).toContain('Please do not include participant names, clinical information or other sensitive personal information in technical support tickets.');
    expect(SP_JS).toContain("'Thanks — ticket ' + d.ticket.ticket_number + ' has been created.'");
  });

  test('voice dictation is feature-detected, en-AU, honest, and never auto-submits', () => {
    expect(SP_JS).toContain('global.SpeechRecognition || global.webkitSpeechRecognition || null');
    expect(SP_JS).toContain("rec.lang = 'en-AU';");
    expect(SP_JS).toContain('rec.continuous = true;');
    expect(SP_JS).toContain('rec.interimResults = true;');
    // unsupported browsers render no mic buttons at all
    expect(SP_JS).toContain("if (!SR) return ''; // unsupported browser: no mic buttons at all");
    expect(SP_JS).toContain('Voice input is not available in this browser — you can type as normal.');
    expect(SP_JS).toContain("Voice dictation uses your browser's speech service.");
    // dictation edits the field only; the recogniser callbacks never submit
    const onresult = SP_JS.slice(SP_JS.indexOf('rec.onresult'), SP_JS.indexOf('rec.onerror'));
    expect(onresult.length).toBeGreaterThan(100);
    expect(onresult).not.toContain('submitReport');
    // mic stops on close and on submit
    expect(SP_JS).toContain('stopVoice(); // closing the window always ends dictation');
    expect(SP_JS).toContain('stopVoice(); // submitting always ends dictation; submission is manual only');
  });
});

/**
 * CASE NOTES (portal review surface for Opa-mobile case-note drafts).
 *
 * These guards pin the clinical-safety properties of the surface, not its
 * looks. Every one of them corresponds to a rule the backend also enforces
 * (backend/case-note-routes.js) or a promise the privacy doc makes
 * (docs/mobile/CASE_NOTE_AI_PRIVACY.md): own rows only, drafts stay drafts,
 * server-composed metadata is never presented as editable or AI-authored,
 * and no note content is ever logged.
 */
describe('case notes review surface', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const CN_JS = fs.readFileSync(path.join(FRONTEND, 'casenotes.js'), 'utf8');
  const CN_CSS = fs.readFileSync(path.join(FRONTEND, 'casenotes.css'), 'utf8');
  // Comment-stripped copy: the file's header comment names the banned things
  // in order to forbid them ("no approve", "no console.*"), so the affordance
  // guards below read the executable code only.
  const CN_CODE = CN_JS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

  test('assets are linked next to the other extracted asset pairs', () => {
    expect(HTML).toContain('<link rel="stylesheet" href="/casenotes.css?v=4" />');
    expect(HTML).toContain('<script src="/casenotes.js?v=6" defer></script>');
  });

  test('nav tab + view mount exist and are wired the same way as other tabs', () => {
    expect(HTML).toContain('data-tab="casenotes"');
    expect(HTML).toContain('<section class="view" id="view-casenotes">');
    expect(HTML).toContain('<div id="cn-root"></div>');
    expect(HTML).toContain("if (name === 'casenotes' && window.CaseNotes && typeof window.CaseNotes.open === 'function') window.CaseNotes.open();");
  });

  test('ROLE_NAV gives Case Notes to treating clinicians only (therapist + owner)', () => {
    const nav = HTML.slice(HTML.indexOf('var ROLE_NAV = {'), HTML.indexOf('var ACCESS_DENIED_MESSAGE'));
    expect(nav).toContain("owner: {\n    primary: ['profile', 'calendar', 'casenotes', 'resources'],");
    expect(nav).toContain("therapist: { primary: ['profile', 'calendar', 'casenotes', 'logbook', 'resources', 'onboarding', 'timesheets'] },");
    // non-clinical admin and read_only must NOT get it. (Admin's primary
    // list gained 'resources' for the R2 hub + induction — a deliberate
    // change; the invariant guarded HERE is casenotes access, not the
    // exact primary list.)
    const adminBlock = nav.slice(nav.indexOf('admin: {'), nav.indexOf('therapist: {'));
    expect(adminBlock).toContain("primary: ['profile', 'calendar', 'resources'],");
    expect(nav).toContain("read_only: { primary: ['profile', 'calendar', 'resources', 'onboarding'] },");
    expect(adminBlock).not.toContain('casenotes');
    const readOnlyBlock = nav.slice(nav.indexOf('read_only: {'));
    expect(readOnlyBlock).not.toContain('casenotes');
  });

  test('own rows only — no cross-user, therapist-filtered or admin listing', () => {
    // the list call carries no query string at all: there is no user filter
    // to send, and the server 404s anything that is not yours
    expect(CN_JS).toContain("var API_BASE = '/api/mobile/case-note-drafts';");
    expect(CN_JS).toContain('await api(API_BASE)');
    expect(CN_JS).not.toMatch(/case-note-drafts[^'"`\n]*\?/);
    for (const param of ['userId', 'user_id', 'therapistId', 'therapist_id', 'therapistProfileId', 'allUsers', 'scope=']) {
      expect(CN_JS).not.toContain(param);
    }
    // no admin/owner listing wording anywhere on the surface
    for (const wording of ['all drafts', 'All drafts', 'All Drafts', 'everyone', 'team drafts', "team's drafts",
      'other therapists', 'practice drafts', 'all clinicians']) {
      expect(CN_JS).not.toContain(wording);
      expect(HTML.slice(HTML.indexOf('id="view-casenotes"'), HTML.indexOf('id="view-purchases"'))).not.toContain(wording);
    }
    // and no new endpoint was invented — only the five documented routes
    const paths = CN_JS.match(/\/api\/[a-z0-9/\-{}$'+ .()]*/gi) || [];
    for (const p of paths) expect(p.startsWith('/api/mobile/case-note-drafts')).toBe(true);
  });

  test('only the note is editable — metadata never sits in a field', () => {
    // the PATCH body is the note, with the stored plan carried unchanged
    expect(CN_JS).toContain('var sent = { noteBody: noteBody, plan: cnNormalisePlan(S.edits.plan) };');
    expect(CN_JS).toContain("await api(draftPath(S.draft.id), { method: 'PATCH', body: sent });");
    expect(CN_JS).toContain("S.edits = draft\n      ? { noteBody: draft.noteBody == null ? '' : String(draft.noteBody), plan: (draft.plan || []).map(String) }");

    // the one <textarea> built by this file is the note — Identify, Session
    // details and Plan are sections of it, not separate fields or panels
    const fields = CN_CODE.match(/<(textarea|input)[^>]*/g) || [];
    expect(fields.length).toBe(1);
    expect(CN_CODE).not.toContain('Generated sections as stored');
    expect(CN_CODE).not.toContain('data-cn="plan-add"');
    for (const f of fields) {
      expect(f).toMatch(/data-cn-input="note"/);
      for (const banned of ['clientName', 'clientAddress', 'serviceLine', 'sessionDateLabel', 'identify', 'sessionDetails', 'transcript']) {
        expect(f).not.toContain(banned);
      }
    }
    // metadata/narrative/transcript render through read-only sinks
    expect(CN_JS).toContain('cnMetaRows(draft.header)');
    expect(CN_JS).toContain("'<span class=\"cn-meta-value\">' + esc(r.value)");
    expect(CN_JS).toContain("esc(draft.transcript || '')");
    expect(CN_JS).toContain('<pre class="cn-tx-text">');
    // ...and are labelled as appointment metadata, not AI authorship
    expect(CN_JS).toContain('These details come from the linked client record in Splose, or from the linked appointment in your calendar. They are not written by the AI and cannot be edited here.');
    expect(CN_CSS).toContain('.cn-readonly-tag');
    expect(CN_CSS).toContain('.cn-editable-tag');
  });

  test('copy and PDF are reads — the PDF is made from the SAVED note only', () => {
    expect(CN_JS).toContain('data-cn="copy"');
    expect(CN_JS).toContain('data-cn="pdf"');
    // copy takes the editor text; the PDF refuses unsaved edits rather than
    // printing something different from what is stored
    const pdf = CN_JS.slice(CN_JS.indexOf('async function downloadPdf()'), CN_JS.indexOf('function showMsg()'));
    expect(pdf).toContain("if (isDirty()) {");
    expect(pdf).toContain("fetch(draftPath(S.draft.id) + '/pdf', { credentials: 'include' })");
    expect(pdf).not.toMatch(/method:/);
  });

  test('transcript is labelled honestly and stays read-only', () => {
    expect(CN_JS).toContain('Transcript — what was recorded');
    expect(CN_JS).not.toMatch(/<textarea[^>]*transcript/i);
    expect(CN_CSS).toContain('.cn-transcript.open .cn-tx-body { display: block; }'); // narrow-width collapse
  });

  test('drafts stay drafts — no approve / send / finalise affordance anywhere', () => {
    const CN_VIEW = HTML.slice(HTML.indexOf('id="view-casenotes"'), HTML.indexOf('id="view-purchases"'));
    for (const banned of ['Approve', 'approve', 'Send to Splose', 'send to Splose', 'Finalise', 'finalise',
      'Finalize', 'Sign off', 'sign off', 'Mark documented', 'Publish', 'Submit note']) {
      expect(CN_CODE).not.toContain(banned);
      expect(CN_VIEW).not.toContain(banned);
    }
    // the only writes are the three review actions
    const methods = CN_CODE.match(/method: '[A-Z]+'/g) || [];
    expect(new Set(methods)).toEqual(new Set(["method: 'PATCH'", "method: 'POST'", "method: 'DELETE'"]));
  });

  test('honest draft-only status line is present on the surface', () => {
    expect(CN_JS).toContain("var STATUS_LINE = 'Draft — saved in Opal only. Nothing is sent to Splose or Outlook.';");
    expect(CN_JS).toContain('esc(STATUS_LINE)');
  });

  test('empty state names both ways a draft gets here — the composer and the mobile app', () => {
    expect(CN_JS).toContain("var EMPTY_STATE = 'No case-note drafts yet. Start one with New case note, or dictate in the Opa mobile app — either way it appears here for review.';");
  });

  test('the review surface only offers the way INTO the composer — it grows no capture field of its own', () => {
    // New case note opens the week's workspace (14 Nov 2026), else the composer.
    expect(CN_JS).toContain('data-cnw="open"');
    expect(CN_JS).toContain('(global.CaseNotesWorkspace');
    expect(CN_JS).toContain('data-cnc="open"');
    expect(CN_JS).toContain(': global.CaseNotesCompose');
    expect(CN_CODE).not.toMatch(/SpeechRecognition|names-check|\/generate'/);
  });

  test('fail-closed regeneration is surfaced honestly and fabricates nothing', () => {
    expect(CN_JS).toContain("var GENERATION_OFF = 'Note generation is not enabled yet — you can still edit and save.';");
    expect(CN_JS).toContain("if (r.code === 'generation_unavailable') text = text + ' ' + GENERATION_OFF;");
    // the failure path only sets a message — it never writes note text
    const regen = CN_JS.slice(CN_JS.indexOf('async function regenerate()'), CN_JS.indexOf('function archiveAsk()'));
    const failBranch = regen.slice(regen.indexOf('if (!r.ok) {'), regen.indexOf('adoptDraft(r.caseNoteDraft)'));
    expect(failBranch).not.toContain('S.edits.noteBody =');
    expect(failBranch).toContain('setMsg(');
  });

  test('save surfaces 409 and 400 truthfully', () => {
    expect(CN_JS).toContain("var NOT_EDITABLE = 'This note is no longer editable';");
    expect(CN_JS).toContain('if (r.status === 409) {');
    expect(CN_JS).toContain('await loadList(true);');
    expect(CN_JS).toContain("setMsg('error', r.error);"); // 400: the server's own message
  });

  test('keystrokes made during a save are not overwritten by the server copy', () => {
    expect(CN_JS).toContain('var typedDuringSave = cnIsDirty(sent, S.edits);');
    expect(CN_JS).toContain('if (typedDuringSave) {\n      S.edits = pending;');
    expect(CN_JS).toContain('Saved — but you kept typing while it saved, so those newer edits are still unsaved.');
  });

  test('archive uses the styled danger-confirm modal, never a browser confirm()', () => {
    expect(HTML).toContain('<div class="modal-backdrop" id="modal-cn-archive"');
    expect(HTML).toContain('id="cn-archive-confirm"');
    expect(HTML).toContain('data-cn="archive-confirm"');
    expect(CN_JS).toContain("var backdrop = el('modal-cn-archive');");
    expect(CN_JS).toContain("backdrop.classList.add('show');");
    expect(CN_JS).not.toMatch(/\bconfirm\s*\(/);
    expect(CN_JS).not.toMatch(/\bprompt\s*\(/);
    expect(CN_JS).not.toMatch(/\balert\s*\(/);
  });

  test('no clinical content is ever logged or put in a URL', () => {
    expect(CN_CODE).not.toMatch(/console\s*\./);
    expect(CN_CODE).not.toMatch(/localStorage|sessionStorage/);
    // ids only in URLs — the note/transcript never travel in a query string
    expect(CN_JS).toContain("function draftPath(id) { return API_BASE + '/' + encodeURIComponent(id); }");
  });

  test('unsaved-changes guard is inline, not a browser dialog', () => {
    expect(CN_JS).toContain("S.guard = { kind: 'select', id: id };");
    expect(CN_JS).toContain("S.guard = { kind: 'leave', tab: tab.dataset.tab };");
    expect(CN_JS).toContain('data-cn="guard-keep"');
    expect(CN_JS).toContain('data-cn="guard-discard"');
    expect(CN_JS).not.toContain('beforeunload');
    expect(CN_JS).not.toContain('onbeforeunload');
  });

  test('clinical content is deliberately kept out of the Cmd+Z undo manager', () => {
    expect(CN_JS).not.toMatch(/pushUndo|undoStack|registerUndo/);
    expect(CN_JS).toContain('Deliberately NOT integrated with the global Cmd+Z undo manager');
  });

  test('accessibility basics: real buttons, tied labels, headings, focus styles', () => {
    expect(CN_JS).not.toMatch(/<a [^>]*data-cn=/);          // actions are buttons, not links
    expect(CN_JS).toContain('<label for="cn-note">Note</label>');
    expect(CN_JS).toContain('role="status" aria-live="polite"');
    expect(CN_JS).toContain('aria-current="');
    expect(CN_CSS).toContain('.cn-item:focus-visible');
    expect(CN_CSS).toContain('.cn-note:focus-visible');
  });
});

/**
 * CASE NOTES COMPOSER (casenotes-compose.js) — starting a note in the portal.
 * The clinical promises here are the phone's, restated for a browser:
 * dictation is on-device or absent, names are checked before generation, the
 * only generation path is the governed one the mobile app already uses, and
 * no transcript text is logged, stored or put in a URL.
 */
describe('case notes composer', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const CNC_JS = fs.readFileSync(path.join(FRONTEND, 'casenotes-compose.js'), 'utf8');
  const CNC_CSS = fs.readFileSync(path.join(FRONTEND, 'casenotes.css'), 'utf8');
  const CNC_CODE = CNC_JS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

  test('asset is linked after the review surface and has its own mount', () => {
    expect(HTML).toMatch(/<script src="\/casenotes\.js\?v=\d+" defer><\/script>\n<script src="\/casenotes-compose\.js\?v=\d+" defer><\/script>/);
    expect(HTML).toContain('<div id="cnc-root" hidden></div>');
  });

  test('no new endpoint — only the caseload picker and the governed draft routes', () => {
    const paths = CNC_CODE.match(/'\/api\/[^']*'/g) || [];
    expect(new Set(paths)).toEqual(new Set(["'/api/mobile/clients'", "'/api/mobile/case-note-drafts'"]));
    expect(CNC_CODE).toContain("DRAFTS_API + '/names-check'");
    expect(CNC_CODE).toContain("DRAFTS_API + '/generate'");
    // no model door, no legacy stateless route, no cross-user parameter
    for (const banned of ['/api/mobile/ai/', '/api/ai', '/api/opa', 'bedrock', 'anthropic', 'userId', 'user_id', 'therapistId']) {
      expect(CNC_CODE).not.toContain(banned);
    }
    // the note is linked to a CLIENT from the caller's own caseload, by id
    expect(CNC_CODE).toContain('linkedClientId: C.client.id');
  });

  test('dictation is on-device or not at all — never a cloud speech fallback', () => {
    expect(CNC_CODE).toContain('rec.processLocally = true;');
    expect(CNC_CODE).toContain("if (rec.processLocally !== true) throw new Error('not_local');");
    expect(CNC_CODE).toContain("Ctor.available({ langs: [CNC_LANGS[i]], processLocally: true })");
    expect(CNC_CODE).toContain("if (!cncCanRequireOnDevice(Ctor)) { C.dictation = 'unavailable';");
    // every construction of the engine sits behind the capability check
    expect((CNC_CODE.match(/new Ctor\(\)/g) || []).length).toBe(1);
    const start = CNC_CODE.slice(CNC_CODE.indexOf('function startDictation()'), CNC_CODE.indexOf('rec = new Ctor();'));
    expect(start).toContain('!cncCanRequireOnDevice(Ctor)');
    // no audio capture or upload of any kind
    for (const banned of ['getUserMedia', 'MediaRecorder', 'AudioContext', 'FormData', 'Blob(']) {
      expect(CNC_CODE).not.toContain(banned);
    }
  });

  test('silence is a pause, not a finish — and a live microphone never outlives the screen', () => {
    expect(CNC_CODE).toContain('rec.continuous = true;');
    expect(CNC_CODE).toContain("if (code === 'no-speech' || code === 'aborted') return;");
    expect(CNC_CODE).toContain('try { startedAt = Date.now(); rec.start(); }');   // restart on engine-initiated end
    expect(CNC_CODE).toContain("if (tab && tab.dataset.tab !== 'casenotes') stopDictation();");
    expect(CNC_CODE).toContain("doc.addEventListener('visibilitychange', function () { if (doc.hidden) stopDictation(); });");
  });

  test('names are checked before anything is generated, and an edit withdraws the check', () => {
    const gen = CNC_CODE.slice(CNC_CODE.indexOf('async function generate()'), CNC_CODE.indexOf('function clientHtml()'));
    expect(gen).toContain('if (!C.names || !readyToCheck()) return;');
    expect(gen).toContain('if (d.undecided.length) {');
    expect(CNC_CODE).toContain('if (C.names) { C.names = null; C.decisions = {}; renderNames(); }');
    // a stale answer (text or client changed while the check was in flight) is dropped
    expect(CNC_CODE).toContain('if (sentText !== C.transcript || !C.client || sentClient !== C.client.id)');
  });

  test('a failed generation keeps the transcript and is never retried automatically', () => {
    const gen = CNC_CODE.slice(CNC_CODE.indexOf('async function generate()'), CNC_CODE.indexOf('function clientHtml()'));
    const fail = gen.slice(gen.indexOf('if (!r.ok) {'), gen.indexOf('var id = r.draftId'));
    expect(fail).toContain('setMsg(');
    expect(fail).not.toMatch(/C\.transcript\s*=|reset\(|generate\(|api\(/);
    // success hands over to the review surface — drafts stay drafts
    expect(gen).toContain('await global.CaseNotes.reload();');
    expect(gen).toContain('global.CaseNotes.select(id);');
    for (const banned of ['Approve', 'approve', 'Finalise', 'finalise', 'Send to Splose', 'Sign off', 'Publish', '/review']) {
      expect(CNC_CODE).not.toContain(banned);
    }
  });

  test('no clinical content is ever logged, stored in the browser, or put in a URL', () => {
    expect(CNC_CODE).not.toMatch(/console\s*\./);
    expect(CNC_CODE).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
    expect(CNC_CODE).not.toMatch(/\?[a-zA-Z]+=/);                 // no query strings at all
    expect(CNC_CODE).not.toContain('encodeURIComponent');          // nothing is ever built into a path
    expect(CNC_CODE).not.toMatch(/\b(confirm|prompt|alert)\s*\(/);
    // untrusted values reach the DOM through esc() or textContent only
    expect(CNC_CODE).toContain("esc(c.fullName)");
    expect(CNC_CODE).toContain("esc(c.word)");
    expect(CNC_CODE).toContain("host.textContent = C.interim ? '… ' + C.interim : '';");
  });

  test('accessibility basics: real buttons, tied labels, live status, focus styles', () => {
    expect(CNC_JS).not.toMatch(/<a [^>]*data-cnc=/);
    expect(CNC_JS).toContain('<label class="cn-sr-only" for="cnc-search">Search your clients</label>');
    expect(CNC_JS).toContain('<label for="cnc-transcript">');
    expect(CNC_JS).toContain('id="cnc-msg" role="status" aria-live="polite"');
    expect(CNC_JS).toContain('aria-pressed="');
    expect(CNC_CSS).toContain('.cnc-result:focus-visible');
    expect(CNC_CSS).toContain('.cnc-transcript:focus-visible');
    expect(CNC_CSS).toContain('@media (prefers-reduced-motion: reduce) { .cnc-dot { animation: none; } }');
  });
});

describe('fca report builder', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const FCA_JS = fs.readFileSync(path.join(FRONTEND, 'fca.js'), 'utf8');
  const FCA_CSS = fs.readFileSync(path.join(FRONTEND, 'fca.css'), 'utf8');
  // Comment-stripped copy: the header comment names the banned things in order
  // to forbid them ("no '|| fallback'", "no console.*"), so the affordance
  // guards below read the executable code only.
  const FCA_CODE = FCA_JS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

  test('assets are linked next to the other extracted asset pairs', () => {
    // ?v= is cache-busting and changes whenever the asset does. Assert that the
    // pair is linked the same way as its neighbours, not which revision it is on.
    expect(HTML).toMatch(/<link rel="stylesheet" href="\/fca\.css\?v=\d+" \/>/);
    expect(HTML).toMatch(/<script src="\/fca\.js\?v=\d+" defer><\/script>/);
  });

  test('the wizard and the hub entry point have their own mounts', () => {
    expect(HTML).toContain('<div id="fca-hub-entry" hidden></div>');
    expect(HTML).toContain('<div id="fca-root" hidden></div>');
    // The entry card is a SIBLING of #rh2-root: resourcehub.js rebuilds that
    // subtree wholesale and would otherwise wipe the card away.
    //
    // It must come AFTER #rh2-root. That element renders the Resource Hub
    // navigation followed by the destination content, so a card placed before
    // it appears between the top-level tabs and the hub navigation — which is
    // the layout bug this ordering exists to prevent.
    expect(HTML.indexOf('id="fca-hub-entry"')).toBeGreaterThan(HTML.indexOf('id="rh2-root"'));
    // The overlay is a direct child of <body>. Inside #view-resources it would
    // sit under display:none whenever another tab is active, and a fixed
    // overlay in a display:none ancestor never paints.
    expect(HTML.indexOf('id="fca-root"')).toBeGreaterThan(HTML.lastIndexOf('</script>'));
    // A direct child of <body>: nothing but sibling full-screen surfaces and
    // whitespace/comments may sit between it and </body>. The assessment
    // surface joined it there for the same reason.
    const tail = HTML.slice(HTML.indexOf('<div id="fca-root" hidden></div>'));
    expect(tail).toMatch(/<\/body>/);
    expect(tail.replace(/<!--[\s\S]*?-->/g, '')).toMatch(
      /<div id="fca-root" hidden><\/div>\s*(?:<div id="assessment-root" class="assess-root" hidden><\/div>\s*)?<\/body>/);
  });

  test('the Resource Hub carries a prominent "Create a new FCA report" action', () => {
    expect(FCA_JS).toContain('Create a new FCA report');
    expect(FCA_JS).toContain('data-fca="start"');
    expect(FCA_JS).toContain('fca-btn-primary fca-entry-cta');
    // …plus the resumable list of the therapist's own drafts.
    expect(FCA_JS).toContain('Your reports in progress');
    expect(FCA_JS).toContain("api(API + '/drafts')");
    expect(FCA_JS).toContain('data-fca="draft-open"');
  });

  // ── The manifest is the single source of truth ──────────────────────────
  test('the preview is built from draft.manifest, never from a local list', () => {
    expect(FCA_JS).toContain('function fcaPreviewModel(draft)');
    expect(FCA_JS).toContain('if (!manifest || !Array.isArray(manifest.sections)) return base;');
    // Not ready = say so. Never reconstruct a section list locally.
    expect(FCA_JS).toContain('The preview appears once the report has been composed on the server.');
  });

  test('no template section list is duplicated in the front end', () => {
    // Every section tag, label and description arrives from GET /api/fca/template.
    // A literal template tag here would be a second source of truth that could
    // silently disagree with the document the generator produces.
    expect(FCA_CODE).not.toContain('OPAL_SECTION_');
    expect(FCA_CODE).not.toContain('OPAL_CLIENT_');
    expect(FCA_CODE).not.toContain('OPAL_THERAPIST_');
    expect(FCA_CODE).not.toContain('OPAL_REPORT_');
    expect(FCA_JS).toContain('templateSections()');
  });

  // ── Required sections cannot be unchecked ───────────────────────────────
  test('required sections render checked, disabled and visibly locked', () => {
    expect(FCA_JS).toContain("(locked ? ' disabled aria-disabled=\"true\"' : '')");
    expect(FCA_JS).toContain('Required by the Opal template — this section cannot be removed');
    expect(FCA_JS).toContain('aria-label="Required section, cannot be removed"');
    expect(FCA_JS).toContain('Always included');
    expect(FCA_JS).toContain('Required report framework');
    // The toggle refuses required tags even if the DOM is tampered with.
    expect(FCA_JS).toContain("if (meta && meta.required === true) return; // required sections never move");
    // Clearing optional selections keeps every required tag.
    expect(FCA_JS).toContain("return s.required === true; })");
    expect(FCA_CSS).toContain('.fca-secitem-locked');
  });

  // ── Source attribution: the contract labels, exactly ────────────────────
  test('source badges use the contract labels and nothing else', () => {
    expect(FCA_JS).toContain("splose: 'Splose',");
    expect(FCA_JS).toContain("client_profile: 'Opal client profile',");
    expect(FCA_JS).toContain("report_override: 'Entered for this report',");
    // What Opal ISSUES rather than looks up — the document id, date, version
    // and status. Reporting those as "Missing" was never a fact.
    expect(FCA_JS).toContain("server: 'Generated by Opal',");
    expect(FCA_JS).toContain("missing: 'Missing',");
    // An origin the server does not name is Missing, never an assumption.
    expect(FCA_JS).toContain("return FCA_SOURCE_LABELS[k] ? k : 'missing';");
    // Badges are rendered from the manifest's own scalarSources.
    expect(FCA_JS).toContain('m.scalarSources && typeof m.scalarSources === \'object\' ? m.scalarSources : {}');
    expect(FCA_JS).toContain('fcaEsc(f.sourceLabel)');
    FCA_CSS.match(/\.fca-badge-[a-z_]+/g).forEach((sel) => {
      expect(['.fca-badge-splose', '.fca-badge-client_profile',
        '.fca-badge-report_override', '.fca-badge-server',
        '.fca-badge-missing']).toContain(sel);
    });
  });

  test('missing is an unmistakable state, never a guessed value', () => {
    expect(FCA_JS).toContain("'<span class=\"fca-missing\">' + icn('alert') + ' No value</span>'");
    expect(FCA_JS).toContain('value: (missing || isExcluded) ? null : String(raw),');
    // The badge still carries the exact contract label for a missing field.
    expect(FCA_JS).toContain("missing: 'Missing',");
    expect(FCA_JS).toContain('Nothing here is guessed.');
    expect(FCA_CSS).toContain('.fca-missing');
  });

  // ── Blank or exclude: the two honest options, in both builders ──────────
  test('the blank-or-exclude note is worded exactly as agreed', () => {
    /* eslint-disable-next-line global-require */
    const fca = require('../../frontend/current/fca.js');
    expect(fca.FCA_BLANK_OR_EXCLUDE_NOTE).toBe(
      'If we do not hold this information, you can leave it blank and complete '
      + 'it in Word after downloading — or exclude it so nothing is inserted.'
    );
    // Rendered, not merely defined — and as a quiet inline note rather than an
    // alarming callout.
    expect(FCA_JS).toContain('fcaEsc(FCA_BLANK_OR_EXCLUDE_NOTE)');
    expect(FCA_JS).toContain('class="fca-inline-note"');
    expect(FCA_CSS).toContain('.fca-inline-note');
  });

  test('every field row carries a keyboard-reachable Exclude control', () => {
    expect(FCA_JS).toContain('data-fca-check="exclude"');
    expect(FCA_JS).toContain('>Exclude<');
    // A real checkbox with a real <label for>, not a styled div.
    expect(FCA_JS).toContain("type=\"checkbox\" id=\"' + fcaEsc(exId)");
    expect(FCA_JS).toContain("<label for=\"' + fcaEsc(exId)");
    expect(FCA_CSS).toContain('.fca-exclude input:focus-visible');
  });

  test('an excluded row de-emphasises, states the effect, and disables its input', () => {
    expect(FCA_JS).toContain('Excluded — nothing will be inserted');
    expect(FCA_JS).toContain('fca-field-excluded');
    expect(FCA_JS).toContain("f.excluded ? ' disabled' : ''");
    expect(FCA_CSS).toContain('.fca-field-excluded');
    expect(FCA_CSS).toContain('text-decoration: line-through');
  });

  test('exclusion is read from the server manifest, never computed locally', () => {
    expect(FCA_JS).toContain('function fcaExcludedSet(manifest)');
    expect(FCA_JS).toContain('m.excludedTags) ? m.excludedTags : []');
    // The PATCH sends the whole set; the server's manifest is what renders.
    expect(FCA_JS).toContain('queuePatch({ excludedFields: next });');
  });

  // ── Save back to the client profile ─────────────────────────────────────
  test('the save-to-profile action exists and is worded exactly as contracted', () => {
    expect(FCA_JS).toContain("Save eligible changes to the client\\'s report profile");
    expect(FCA_JS).toContain("'/save-to-profile'");
    expect(FCA_JS).toContain("method: 'POST', body: { fields: fields },");
  });

  test('saving to the profile is explicit — never automatic, never on Next', () => {
    // The ONLY caller is the button's own click action.
    expect(FCA_JS).toContain("if (a === 'profile-save') { saveToProfile(); return; }");
    expect(FCA_CODE).toContain('async function saveToProfile()');
    // Exactly one call site in the whole file (the declaration excluded).
    expect((FCA_CODE.match(/(?<!function\s)saveToProfile\(\)/g) || []).length).toBe(1);
    // It is not reachable from navigation, autosave or generation.
    expect(FCA_CODE).not.toMatch(/function goStep[\s\S]{0,400}saveToProfile/);
    expect(FCA_CODE).not.toMatch(/function flushPatch[\s\S]{0,600}saveToProfile/);
    expect(FCA_CODE).not.toMatch(/async function generate\(\)[\s\S]{0,600}saveToProfile/);
    // Ticking a box sends nothing on its own.
    expect(FCA_JS).toContain('data-fca-check="profile-pick"');
    // The button is dead until something is actually ticked.
    expect(FCA_JS).toContain("(S.profileBusy || !picked ? ' disabled' : '')");
  });

  test('it states plainly that report-specific fields are excluded', () => {
    expect(FCA_JS).toContain('<strong>Report-specific values are never saved:</strong>');
    ['report date', 'document ID', 'version', 'status', 'reviewer',
      'authorised recipients', 'referral reason', 'conclusions'].forEach((phrase) => {
      expect(FCA_JS).toContain(phrase);
    });
  });

  test('only server-declared eligible fields the therapist entered are offered', () => {
    expect(FCA_JS).toContain('S.template.profileEligibleTags');
    // …and never a field the therapist has excluded: there is nothing to save.
    expect(FCA_JS).toContain("if (f.profileEligible && f.source === 'report_override' && !f.missing && !f.excluded) out.push(f);");
  });

  test('the server\'s answer is reported honestly, including refusals', () => {
    expect(FCA_JS).toContain('savedFields: Array.isArray(r.savedFields) ? r.savedFields : []');
    expect(FCA_JS).toContain('rejected: Array.isArray(r.rejected) ? r.rejected : []');
    expect(FCA_JS).toContain('<strong>Not saved:</strong>');
    expect(FCA_JS).toContain('The server saved nothing and reported no reason.');
  });

  // ── Never fabricate, never leak ─────────────────────────────────────────
  test('no fabricated-value fallbacks anywhere in the builder', () => {
    // The only string-literal '||' defaults in the whole file are an HTTP verb
    // and an empty string. A client field never falls back to invented text.
    const fallbacks = FCA_CODE.match(/\|\|\s*['"][^'"]*['"]/g) || [];
    expect(fallbacks.sort()).toEqual(["|| ''", "|| 'GET'"]);
    expect(FCA_CODE).not.toMatch(/\|\|\s*['"](Unknown|N\/A|Not provided|None|TBC|-{1,2})['"]/i);
  });

  test('no client data is logged, stored or put in a URL', () => {
    expect(FCA_CODE).not.toMatch(/console\s*\./);
    expect(FCA_CODE).not.toMatch(/localStorage|sessionStorage/);
    expect(FCA_CODE).not.toMatch(/analytics|gtag|dataLayer/);
    // Only opaque ids ever travel in a path; the search term is the sole query
    // parameter and it is encoded.
    expect(FCA_JS).toContain("api(API + '/clients?q=' + encodeURIComponent(query))");
    expect(FCA_JS).toContain("'/drafts/' + encodeURIComponent(S.draft.id)");
  });

  test('nothing downloads by itself — one gesture starts a download, and only one', () => {
    // The rule has always been that a clinical document never leaves the portal
    // without the therapist asking for it. The last step now asks in one press
    // instead of two, so the guard pins the PATH rather than banning the verb:
    // exactly one activation exists, it lives in startDownload, and only
    // downloadDocument — the handler for the Download Word document button —
    // can reach it.
    expect(FCA_JS).toContain('Download Word document');
    expect(FCA_JS).toContain('Download the Word document again');

    const activations = FCA_CODE.match(/\.click\(\)/g) || [];
    expect(activations.length).toBe(1);
    const startDownload = FCA_CODE.slice(FCA_CODE.indexOf('function startDownload('));
    expect(startDownload.slice(0, startDownload.indexOf('\n  }'))).toContain('link.click();');

    // startDownload is called from exactly one place, and that place is the
    // Download action's own handler.
    const calls = FCA_CODE.match(/(?<!function )startDownload\(/g) || [];
    expect(calls.length).toBe(1);
    const downloadFn = FCA_CODE.slice(
      FCA_CODE.indexOf('async function downloadDocument()'),
      FCA_CODE.indexOf('function startDownload(')
    );
    expect(downloadFn).toContain('startDownload(r.documentId)');
    expect(FCA_CODE).toContain("if (a === 'download') { downloadDocument(); return; }");

    // No render, save, navigation or preview path may reach it.
    ['function render(', 'function paintSections(', 'async function flushPatch(',
      'function goStep(', 'async function runExactPreview(', 'function ensureExactPreview(']
      .forEach((fn) => {
        const start = FCA_CODE.indexOf(fn);
        expect(start).toBeGreaterThan(-1);
        expect(FCA_CODE.slice(start, start + 2500)).not.toContain('startDownload(');
      });

    expect(FCA_CODE).not.toMatch(/window\.location\s*=/);
    expect(FCA_CODE).not.toMatch(/location\.href\s*=/);
  });

  // ── Accessibility ───────────────────────────────────────────────────────
  test('accessibility basics: labels, live regions, keyboard reordering', () => {
    expect(FCA_JS).toContain('role="status" aria-live="polite"');
    expect(FCA_JS).toContain('aria-current="step"');
    expect(FCA_JS).toContain('<label class="fca-sr-only" for="fca-q">Search clients by name</label>');
    // Reordering is not mouse-only: the buttons and the drag share setOrder().
    expect(FCA_JS).toContain('data-fca="move-up"');
    expect(FCA_JS).toContain('data-fca="move-down"');
    expect(FCA_JS).toContain('Drag to reorder, or use the move buttons');
    expect(FCA_CSS).toContain(':focus-visible');
    expect(FCA_CSS).toContain('.fca-sr-only');
  });

  test('progress is saved as the therapist works, and survives a failure', () => {
    expect(FCA_JS).toContain('patchTimer = setTimeout(flushPatch, 600);');
    expect(FCA_JS).toContain('Your progress is saved as you go');
    // A failed save keeps the work and offers a retry.
    expect(FCA_JS).toContain('data-fca="retry-save"');
    expect(FCA_JS).toContain('pendingPatch = Object.assign({}, body, pendingPatch || {});');
    // Retry re-applies the change it is retrying, rather than re-sending an
    // edit the rollback has already undone.
    expect(FCA_JS).toMatch(/function retryPatch\(\)[\s\S]{0,400}applyPatchLocally\(pendingPatch\)/);
  });

  test('a failed save rolls back the section list — and nothing the therapist typed', () => {
    // The panel must not show an ordering the report does not have, or the
    // download would disagree with the screen. Typed prose is a different
    // matter: a sentence is expensive to lose and a tick is not.
    const rollback = FCA_CODE.slice(FCA_CODE.indexOf('function rollbackSectionEdit('));
    const body = rollback.slice(0, rollback.indexOf('\n  }'));
    expect(body).toContain('S.confirmed.selectedSections');
    expect(body).toContain('S.confirmed.sectionOrder');
    expect(body).toContain('S.confirmed.customSections');
    expect(body).not.toContain('S.overrides');
    expect(body).not.toContain('scalarOverrides');
    expect(body).not.toContain('excludedFields');
    // Scoped to structural patches only.
    expect(FCA_CODE).toMatch(/function patchTouchesSections\(body\)[\s\S]{0,400}selectedSections/);
    expect(FCA_JS).toContain('That change could not be saved');
  });
});

describe('Resource Hub layout hierarchy', () => {
  test('no page-specific panel renders between the top-level tabs and the hub navigation', () => {
    // The shared header is: heading -> top-level tabs -> #rh2-root (which
    // renders the hub nav, then content). Anything mounted before #rh2-root
    // lands in the gap between the tabs and the nav.
    const tabs = HTML.indexOf('data-rh="shared"');        // last top-level tab (Therapy Store removed 23 Dec 2026)
    const root = HTML.indexOf('id="rh2-root"');
    expect(tabs).toBeGreaterThan(-1);
    expect(root).toBeGreaterThan(tabs);

    const between = HTML.slice(tabs, root);
    // Only the tab strip's own closing markup and comments may sit here.
    expect(between).not.toMatch(/id="fca-hub-entry"/);
    expect(between).not.toMatch(/id="letter-hub-entry"/);
  });
});

describe('progress note letter builder', () => {
  const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
  const LTR_JS = fs.readFileSync(path.join(FRONTEND, 'letter.js'), 'utf8');
  const LTR_CSS = fs.readFileSync(path.join(FRONTEND, 'letter.css'), 'utf8');
  // Comment-stripped copy: the header comment names the banned things in order
  // to forbid them ("no console.*", "not one '|| fallback'"), so the guards
  // below read the executable code only.
  const LTR_CODE = LTR_JS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

  test('assets are linked next to the other extracted asset pairs', () => {
    // See the FCA equivalent: the revision number is not part of the contract.
    expect(HTML).toMatch(/<link rel="stylesheet" href="\/letter\.css\?v=\d+" \/>/);
    expect(HTML).toMatch(/<script src="\/letter\.js\?v=\d+" defer><\/script>/);
  });

  test('the wizard and the hub entry point have their own mounts', () => {
    expect(HTML).toContain('<div id="letter-hub-entry" hidden></div>');
    expect(HTML).toContain('<div id="letter-root" hidden></div>');
    // The entry card sits beside the FCA card, both AFTER #rh2-root so neither
    // renders above the Resource Hub navigation.
    expect(HTML.indexOf('id="fca-hub-entry"')).toBeLessThan(HTML.indexOf('id="letter-hub-entry"'));
    expect(HTML.indexOf('id="letter-hub-entry"')).toBeGreaterThan(HTML.indexOf('id="rh2-root"'));
    // The overlay is a direct child of <body>: inside #view-resources it would
    // sit under display:none whenever another tab is active, and a fixed
    // overlay in a display:none ancestor never paints.
    expect(HTML.indexOf('id="letter-root"')).toBeGreaterThan(HTML.lastIndexOf('</script>'));
  });

  test('the Resource Hub carries the "Create progress note letter" action beside the FCA one', () => {
    expect(LTR_JS).toContain('Create progress note letter');
    expect(LTR_JS).toContain('data-ltr="start"');
    expect(LTR_JS).toContain('ltr-btn-primary ltr-entry-cta');
    // …plus the resumable list of the therapist's own letter drafts.
    expect(LTR_JS).toContain('Your letters in progress');
    expect(LTR_JS).toContain("api(API + '/drafts')");
    expect(LTR_JS).toContain('data-ltr="draft-open"');
    expect(LTR_JS).toContain("var API = '/api/letters';");
  });

  test('the wizard is five steps and Back never discards input', () => {
    expect(LTR_JS).toContain("{ n: 1, label: 'Participant' }");
    expect(LTR_JS).toContain("{ n: 2, label: 'Addressee' }");
    expect(LTR_JS).toContain("{ n: 3, label: 'Letter details' }");
    expect(LTR_JS).toContain("{ n: 4, label: 'Sections' }");
    expect(LTR_JS).toContain("{ n: 5, label: 'Review' }");
    // ONE state object; going Back only changes S.step.
    expect(LTR_JS).toContain('Your progress is saved as you go');
    expect(LTR_CODE).toMatch(/function goStep\(n\) \{[\s\S]{0,200}S\.step = n;/);
  });

  // ── The manifest is the single source of truth ──────────────────────────
  test('the preview is built from draft.manifest, never from a local block list', () => {
    expect(LTR_JS).toContain('function ltrPreviewModel(draft)');
    expect(LTR_JS).toContain('if (!manifest || !Array.isArray(manifest.sections)) return base;');
    expect(LTR_JS).toContain('The preview appears once the letter has been composed on the server.');
    // renderPreview reads the model and nothing else.
    expect(LTR_CODE).toMatch(/function renderPreview\(\) \{\s*var m = ltrPreviewModel\(S\.draft\);/);
  });

  test('no template block list or merge tag is duplicated in the front end', () => {
    // Every block tag, label and description arrives from
    // GET /api/letters/template; every scalar tag arrives in the manifest. A
    // literal here would be a second source of truth that could silently
    // disagree with the document the generator produces.
    // (The only 'OPAL_' anywhere in the file is one worked example inside a
    // comment explaining how labels are derived — never executable code.)
    expect(LTR_CODE).not.toContain('OPAL_');
    expect((LTR_JS.match(/OPAL_/g) || []).length).toBe(1);
    expect(LTR_JS).toContain('templateSections()');
    // Even the 'portal' source split is done by DERIVED tag group, not by a
    // hard-coded tag prefix string.
    expect(LTR_JS).toContain("return ltrTagGroup(tag) === 'organisation' ? 'portal_organisation' : 'portal_therapist';");
  });

  // ── Required blocks cannot be unchecked ─────────────────────────────────
  test('the two required blocks render checked, disabled and visibly locked', () => {
    expect(LTR_JS).toContain("(locked ? ' disabled aria-disabled=\"true\"' : '')");
    expect(LTR_JS).toContain('Required by the Opal letter template — this section cannot be removed');
    expect(LTR_JS).toContain('aria-label="Required section, cannot be removed"');
    expect(LTR_JS).toContain('Always included');
    expect(LTR_JS).toContain('These sections are the letter itself and cannot be removed.');
    // The toggle refuses required tags even if the DOM is tampered with…
    expect(LTR_JS).toContain('if (meta && meta.required === true) return; // required blocks never move');
    // …and every selection that leaves this file is re-armoured first.
    expect(LTR_JS).toContain('var safe = ltrEnforceRequired(tags, templateSections());');
    expect(LTR_CSS).toContain('.ltr-blockitem-locked');
  });

  test('toggling a template block never drops the therapist\'s custom content', () => {
    // Custom blocks live in customSections, not selectedSections. Reading the
    // selection for them made ticking an unrelated template block silently
    // remove custom content from the manifest — and therefore from the letter.
    expect(LTR_JS).toContain("if (s.kind === 'custom') return;");
    expect(LTR_JS).toContain('customSections, NOT by selectedSections');
  });

  // ── Source attribution: the six contract labels ─────────────────────────
  test('source badges use the six contract labels and nothing else', () => {
    expect(LTR_JS).toContain("splose: 'Splose',");
    expect(LTR_JS).toContain("client_profile: 'Opal client profile',");
    expect(LTR_JS).toContain("portal_therapist: 'Therapist profile',");
    expect(LTR_JS).toContain("portal_organisation: 'Organisation settings',");
    expect(LTR_JS).toContain("report_override: 'Entered for this letter',");
    expect(LTR_JS).toContain("missing: 'Missing',");
    // 'server' is the documented superset member and reads as Opal's own.
    expect(LTR_JS).toContain("server: 'Generated by Opal',");
    // An origin the server does not name is Missing, never an assumption.
    expect(LTR_JS).toContain("return LTR_SOURCE_LABELS[k] ? k : 'missing';");
    // Badges are rendered from the manifest's own scalarSources.
    expect(LTR_JS).toContain("m.scalarSources && typeof m.scalarSources === 'object' ? m.scalarSources : {}");
    expect(LTR_JS).toContain('ltrEsc(f.sourceLabel)');
    LTR_CSS.match(/\.ltr-badge-[a-z_]+/g).forEach((sel) => {
      expect(['.ltr-badge-splose', '.ltr-badge-client_profile', '.ltr-badge-portal_therapist',
        '.ltr-badge-portal_organisation', '.ltr-badge-report_override',
        '.ltr-badge-server', '.ltr-badge-missing']).toContain(sel);
    });
  });

  test('missing is an unmistakable state, never a guessed value', () => {
    expect(LTR_JS).toContain("'<span class=\"ltr-missing\">' + icn('alert') + ' No value</span>'");
    expect(LTR_JS).toContain('value: (missing || isExcluded) ? null : String(raw),');
    expect(LTR_JS).toContain('nothing here is guessed');
    expect(LTR_CSS).toContain('.ltr-missing');
  });

  // ── Blank or exclude: the two honest options, in both builders ──────────
  test('the blank-or-exclude note is worded exactly as agreed, and identically', () => {
    /* eslint-disable-next-line global-require */
    const ltr = require('../../frontend/current/letter.js');
    /* eslint-disable-next-line global-require */
    const fca = require('../../frontend/current/fca.js');
    expect(ltr.LTR_BLANK_OR_EXCLUDE_NOTE).toBe(
      'If we do not hold this information, you can leave it blank and complete '
      + 'it in Word after downloading — or exclude it so nothing is inserted.'
    );
    // The same promise about the same thing — two wordings would read as two
    // different rules.
    expect(ltr.LTR_BLANK_OR_EXCLUDE_NOTE).toBe(fca.FCA_BLANK_OR_EXCLUDE_NOTE);
    expect(LTR_JS).toContain('ltrEsc(LTR_BLANK_OR_EXCLUDE_NOTE)');
    expect(LTR_JS).toContain('class="ltr-inline-note"');
    expect(LTR_CSS).toContain('.ltr-inline-note');
  });

  test('every merged-value row carries a keyboard-reachable Exclude control', () => {
    expect(LTR_JS).toContain('data-ltr-check="exclude"');
    expect(LTR_JS).toContain('>Exclude<');
    expect(LTR_JS).toContain("type=\"checkbox\" id=\"' + ltrEsc(exId)");
    expect(LTR_JS).toContain("<label for=\"' + ltrEsc(exId)");
    expect(LTR_CSS).toContain('.ltr-exclude input:focus-visible');
  });

  test('an excluded row de-emphasises, states the effect, and disables its input', () => {
    expect(LTR_JS).toContain('Excluded — nothing will be inserted');
    expect(LTR_JS).toContain('ltr-field-excluded');
    expect(LTR_CSS).toContain('.ltr-field-excluded');
    expect(LTR_CSS).toContain('text-decoration: line-through');
  });

  test('exclusion is read from the server, never computed locally', () => {
    expect(LTR_JS).toContain('function ltrExcludedSet(manifest)');
    expect(LTR_JS).toContain('m.excludedTags) ? m.excludedTags : []');
    // The addressing preview honours exclusions through the SERVER's own
    // field-name restatement, so this file still names no merge tag.
    expect(LTR_JS).toContain('function ltrExcludedFields(draft)');
    expect(LTR_JS).toContain('d.excludedLetterFields');
    expect(LTR_JS).toContain('queuePatch({ excludedFields: next });');
  });

  test('an excluded value never blocks generation', () => {
    expect(LTR_JS).toContain('!exField.recipientName');
    expect(LTR_JS).toContain('!exField.subject');
    expect(LTR_JS).toContain('!exField.letterDate');
    // A template-required scalar the server reported missing is skipped too.
    expect(LTR_JS).toContain('if (!excluded[String(t)]) missing[String(t)] = true;');
  });

  // ── Australian dates ────────────────────────────────────────────────────
  test('dates are Australian on entry and in the letter — never US order', () => {
    expect(LTR_JS).toContain('placeholder="dd/mm/yyyy"');
    expect(LTR_JS).toContain('Australian order — day, then month, then year.');
    expect(LTR_JS).toContain('for example 03/04/2026 for 3 April 2026');
    // Day-first parse: day is capture 1, month is capture 2.
    expect(LTR_JS).toContain('var d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);');
    expect(LTR_JS).toContain("return ltrPad2(p.day) + '/' + ltrPad2(p.month) + '/' + p.year;");
    // Nothing in this file may format a date through the viewer's locale — a
    // browser set to en-US would otherwise print an Australian clinical letter
    // in US order with nothing on screen saying which reading was meant.
    expect(LTR_CODE).not.toMatch(/toLocaleDateString|toLocaleString|toLocaleTimeString/);
    expect(LTR_JS).not.toContain('mm/dd/yyyy');
    expect(LTR_JS).not.toContain("'en-US'");
  });

  // ── Saving a recipient to the profile is explicit ───────────────────────
  test('the save-recipient action exists and is worded exactly as contracted', () => {
    expect(LTR_JS).toContain("Save this recipient to the participant\\'s report profile");
    expect(LTR_JS).toContain("'/save-recipient-to-profile'");
    expect(LTR_JS).toContain("method: 'POST', body: { target: S.saveTarget },");
  });

  test('it is never automatic — the button is the only caller', () => {
    expect(LTR_JS).toContain("if (a === 'save-recipient') { saveRecipientToProfile(); return; }");
    expect(LTR_CODE).toContain('async function saveRecipientToProfile()');
    // Exactly one call site in the whole file (the declaration excluded).
    expect((LTR_CODE.match(/(?<!function\s)saveRecipientToProfile\(\)/g) || []).length).toBe(1);
    // Not reachable from navigation, autosave or generation.
    expect(LTR_CODE).not.toMatch(/function goStep[\s\S]{0,400}saveRecipientToProfile/);
    expect(LTR_CODE).not.toMatch(/function flushPatch[\s\S]{0,600}saveRecipientToProfile/);
    expect(LTR_CODE).not.toMatch(/async function generate\(\)[\s\S]{0,600}saveRecipientToProfile/);
    // And the step says plainly that nothing else is kept.
    expect(LTR_JS).toContain('<strong>Letter-specific edits are not saved to the participant\\\'s report profile</strong>');
  });

  test('every contact offered is labelled with the source Opal holds it under', () => {
    expect(LTR_JS).toContain("support_coordinator: 'Support coordinator',");
    expect(LTR_JS).toContain("nominee: 'Nominee',");
    expect(LTR_JS).toContain("referrer: 'Referrer',");
    expect(LTR_JS).toContain("saved_contact: 'Saved contact',");
    expect(LTR_JS).toContain("'/clients/' + encodeURIComponent(id) + '/contacts'");
    expect(LTR_JS).toContain('ltrContactSourceLabel(c.source)');
    expect(LTR_JS).toContain('Enter a custom recipient');
  });

  test('the salutation is suggested but never overwrites what the therapist typed', () => {
    expect(LTR_JS).toContain('function ltrSuggestSalutation(recipient)');
    expect(LTR_JS).toContain('if (!S.salutationTouched && (opts && opts.suggest)) {');
    expect(LTR_JS).toContain("if (kind === 'recip-salutation') { S.salutationTouched = true;");
    expect(LTR_JS).toContain('The salutation is suggested from the recipient\\\'s name and stays yours to change.');
  });

  // ── Generation is blocked, confirmed, and never automatic ───────────────
  test('required missing values block generation with a clear message', () => {
    expect(LTR_JS).toContain('function ltrBlockingIssues(draft, template)');
    expect(LTR_JS).toContain('<strong>This letter cannot be generated yet.</strong>');
    expect(LTR_JS).toContain("(issues.length || S.generating ? ' disabled aria-disabled=\"true\"' : '')");
    // The guard is enforced in the action too, not only in the markup.
    expect(LTR_JS).toContain('if (blockingIssues().length) return;');
    expect(LTR_CSS).toContain('.ltr-note-block');
  });

  test('generation is confirmed, and nothing downloads by itself', () => {
    expect(LTR_JS).toContain('<strong>Generate this letter now?</strong>');
    expect(LTR_JS).toContain("if (a === 'generate-confirm') { S.confirming = true; render(); return; }");
    expect(LTR_JS).toContain('Download the Word document');
    expect(LTR_CODE).not.toMatch(/\.click\(\)/);
    expect(LTR_CODE).not.toMatch(/window\.location\s*=/);
  });

  test('the document id is issued by Opal, shown once, and changed in one place', () => {
    // It is ISSUED — never "Missing" — but it is a default, not a decree: a
    // practice that numbers its own correspondence overrides it like any other
    // value. This slot displays it; the merged-values list is the one editor,
    // because two editors for one value on one screen is a way to lose an edit.
    expect(LTR_JS).toContain('readonly aria-readonly="true"');
    expect(LTR_JS).toContain('Issued by Opal when this draft was created');
    expect(LTR_JS).toContain('To use your own reference, change it under');
    expect(LTR_JS).toContain("server: 'Generated by Opal',");
    // Only an EXCLUDED row is uneditable now — there is nothing to type into a
    // field that will not be inserted.
    expect(LTR_JS).toContain('editable: !isExcluded,');
  });

  // ── Custom content stays letter-sized and reorderable by keyboard ───────
  test('custom content is optional, capped and fully keyboard reorderable', () => {
    expect(LTR_JS).toContain('Add custom content');
    expect(LTR_JS).toContain('Keep it letter-sized — this is a page, not a report.');
    expect(LTR_JS).toContain('var LTR_CUSTOM_LABEL_MAX = 120;');
    expect(LTR_JS).toContain('var LTR_CUSTOM_GUIDANCE_MAX = 600;');
    // Reordering is buttons only — there is no mouse-only drag path to miss.
    expect(LTR_JS).toContain('data-ltr="custom-up"');
    expect(LTR_JS).toContain('data-ltr="custom-down"');
    expect(LTR_JS).toContain('data-ltr="custom-edit"');
    expect(LTR_JS).toContain('data-ltr="custom-remove"');
    expect(LTR_CODE).not.toMatch(/draggable="true"/);
  });

  // ── Never fabricate, never leak ─────────────────────────────────────────
  test('no fabricated-value fallbacks anywhere in the builder', () => {
    const fallbacks = LTR_CODE.match(/\|\|\s*['"][^'"]*['"]/g) || [];
    fallbacks.forEach((f) => {
      expect(f).toMatch(/\|\|\s*['"](GET|)['"]/);
    });
    expect(LTR_CODE).not.toMatch(/\|\|\s*['"](Unknown|N\/A|Not provided|None|TBC|-{1,2})['"]/i);
    // A value Opal does not hold says so, in words.
    expect(LTR_JS).toContain("' Not held</span>'");
  });

  test('no participant data is logged, stored, analysed or put in a URL', () => {
    expect(LTR_CODE).not.toMatch(/console\s*\./);
    expect(LTR_CODE).not.toMatch(/localStorage|sessionStorage/);
    expect(LTR_CODE).not.toMatch(/analytics|gtag|dataLayer/);
    // Only opaque ids ever travel in a path; the search term is the sole query
    // parameter and it is encoded.
    expect(LTR_JS).toContain("api(API + '/clients?q=' + encodeURIComponent(query))");
    expect(LTR_JS).toContain("'/drafts/' + encodeURIComponent(S.draft.id)");
  });

  // ── Accessibility ───────────────────────────────────────────────────────
  test('accessibility basics: real labels, live regions, keyboard operation', () => {
    expect(LTR_JS).toContain('role="status" aria-live="polite"');
    expect(LTR_JS).toContain('aria-current="step"');
    expect(LTR_JS).toContain('<label class="ltr-sr-only" for="ltr-q">Search participants by name</label>');
    expect(LTR_JS).toContain('class="ltr-sr-only" for="ltr-cc-n-');
    expect(LTR_JS).toContain('role="dialog" aria-modal="true" aria-labelledby="ltr-title"');
    expect(LTR_JS).toContain('aria-describedby="ltr-date-help"');
    expect(LTR_CSS).toContain(':focus-visible');
    expect(LTR_CSS).toContain('.ltr-sr-only');
  });

  test('the preview is a right-side pane on desktop and a drawer when narrow', () => {
    expect(LTR_JS).toContain('data-ltr="preview-toggle"');
    expect(LTR_JS).toContain('aria-controls="ltr-preview"');
    expect(LTR_CSS).toContain('.ltr-body-split { display: grid;');
    expect(LTR_CSS).toContain('@media (max-width: 900px)');
    expect(LTR_CSS).toContain('.ltr-preview-open { display: block; }');
  });

  test('the preview covers every part of the letter the therapist can change', () => {
    ['ltr-doc-letterhead', 'ltr-doc-date', 'ltr-doc-to', 'ltr-doc-subject',
      'ltr-doc-ref', 'ltr-doc-sal', 'ltr-doc-blocks', 'ltr-doc-sign',
      'ltr-doc-cc'].forEach((cls) => {
      expect(LTR_JS).toContain(cls);
      expect(LTR_CSS).toContain('.' + cls);
    });
    // A CC that will not appear is stated as removed, not shown greyed out.
    expect(LTR_JS).toContain('No CC line will appear — the whole line is removed from the letter.');
    // The multiline address becomes one preview line per typed line, matching
    // the w:br the template writes.
    expect(LTR_JS).toContain("m.recipient.address.split(/\\r?\\n/)");
  });

  test('progress is saved as the therapist works, and survives a failure', () => {
    expect(LTR_JS).toContain('patchTimer = setTimeout(flushPatch, 600);');
    expect(LTR_JS).toContain('data-ltr="retry-save"');
    expect(LTR_JS).toContain('pendingPatch = Object.assign({}, body, pendingPatch || {});');
    // Typing repaints the preview only — it never re-renders the field the
    // caret is sitting in.
    expect(LTR_JS).toContain('if (typingNow()) { paintSave(); paintPreview(); return; }');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   IN-APP BROWSER BACK / FORWARD (navigation.js)

   The portal is a single-page app served from one static file. Before this
   module, Back left the site entirely and the user lost their place. These
   guards pin the properties that make the feature safe rather than merely
   working — a regression in any of them is either a trapped user, an
   infinite popstate loop, or a module that hard-fails a page it is loaded on.
   ═══════════════════════════════════════════════════════════════════════════ */
describe('in-app Back/Forward navigation module', () => {
  const NAV_PATH = path.join(__dirname, '..', '..', 'frontend', 'current', 'navigation.js');
  const NAV_JS = fs.readFileSync(NAV_PATH, 'utf8');
  const nav = require('../../frontend/current/navigation.js');

  test('the module exists and exports the pure route helpers for node', () => {
    expect(fs.existsSync(NAV_PATH)).toBe(true);
    for (const fn of ['encodeRoute', 'decodeRoute', 'normaliseRoute', 'routesEqual', 'pushOrReplace']) {
      expect(typeof nav[fn]).toBe('function');
    }
    // Exported BEFORE the DOM is touched, like casenotes.js / supportpop.js.
    const exportIdx = NAV_JS.indexOf('module.exports = helpers');
    const domIdx = NAV_JS.indexOf('var doc = global.document;');
    expect(exportIdx).toBeGreaterThan(0);
    expect(domIdx).toBeGreaterThan(exportIdx);
  });

  test('requiring it in node is a no-op — it never touches a DOM that is not there', () => {
    expect(() => require('../../frontend/current/navigation.js')).not.toThrow();
    expect(NAV_JS).toContain("if (!global || !global.document || !global.history ||");
    expect(NAV_JS).toContain("typeof global.history.pushState !== 'function') return;");
  });

  // Every inline <script> in the shell must parse. One SyntaxError (10 Oct
  // 2026: a merge declared `const _loc` twice in resetWizard) kills the whole
  // main script and leaves the page stuck on its raw default layout.
  test('every inline script in the shell parses', () => {
    const vm = require('vm');
    const SHELL = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'current', 'mockup_v3.html'), 'utf8');
    const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
    let m, n = 0;
    while ((m = re.exec(SHELL))) {
      const line = SHELL.slice(0, m.index).split('\n').length;
      expect(() => new vm.Script(m[1], { filename: 'mockup_v3.html inline@' + line })).not.toThrow();
      n++;
    }
    expect(n).toBeGreaterThan(5);
  });

  // No flash of the raw shell (every tab, Smart Booking open) on load: the
  // shell starts cloaked and only the settled boot route reveals it — with a
  // timeout so the page can never stay hidden.
  test('the boot cloak is lifted after the start screen is restored, always', () => {
    const SHELL = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'current', 'mockup_v3.html'), 'utf8');
    expect(SHELL).toContain('html.shell-booting nav.tabs, html.shell-booting .view { visibility: hidden; }');
    expect(SHELL).toContain("html.classList.add('shell-booting');");
    expect(SHELL).toContain('setTimeout(window.revealShell, 7000);');
    expect(NAV_JS).toMatch(/try \{ bootRestoreRoute\(\); \}\n    finally \{[\s\S]{0,200}global\.revealShell\(\);/);
  });

  // ── ANTI-TRAP ─────────────────────────────────────────────────────────────
  test('the user is never trapped on the page', () => {
    // onbeforeunload would let the app veto leaving — never acceptable here.
    expect(NAV_JS).not.toMatch(/onbeforeunload/i);
    expect(NAV_JS).not.toMatch(/beforeunload/i);
    // No sentinel/dummy entry pushed at boot to "absorb" the first Back.
    expect(NAV_JS).not.toMatch(/pushState\([^)]*sentinel/i);
    expect(NAV_JS).not.toMatch(/sentinel|__trap|dummyEntry|absorbBack/i);
    // The classic trap is re-pushing from inside the popstate handler.
    expect(NAV_JS).not.toMatch(/popstate[\s\S]{0,400}?history\.pushState/);
    // history.forward() would fight the user's own Back press.
    expect(NAV_JS).not.toContain('history.forward()');
    // Boot writes with replaceState (adds no entry), never pushState.
    expect(NAV_JS).toContain('never clobber the arrival hash');
    expect(NAV_JS).toContain("if (!prev) return 'replace';");
  });

  test('pushOrReplace adds no entry at boot and no duplicate on re-render', () => {
    expect(nav.pushOrReplace(null, { tab: 'calendar' })).toBe('replace');
    expect(nav.pushOrReplace({ tab: 'calendar' }, { tab: 'calendar' })).toBe('replace');
    expect(nav.pushOrReplace({ tab: 'calendar' }, { tab: 'profile' })).toBe('push');
  });

  // ── ANTI-LOOP ─────────────────────────────────────────────────────────────
  test('re-entrancy and double-fire guards are present', () => {
    expect(NAV_JS).toContain('NAV.restoring++');
    expect(NAV_JS).toContain('NAV.restoring--');
    expect(NAV_JS).toContain('} finally {');
    expect(NAV_JS).toContain('if (NAV.restoring) return;');   // restoration never pushes
    expect(NAV_JS).toContain('NAV.inNav');                    // switchTab's own overlay closes
    expect(NAV_JS).toContain('NAV.lastBackAt');               // back() throttle
    expect(NAV_JS).toContain('NAV.current = baseOf(NAV.current);'); // demote before back()
    // The hashchange net must bail out when it agrees with popstate, or the
    // two listeners feed each other.
    expect(NAV_JS).toContain('if (routesEqual(next, NAV.current)) return;');
  });

  // ── HISTORY API, NOT hashchange-only ──────────────────────────────────────
  test('it uses pushState/replaceState and popstate, not hashchange alone', () => {
    expect(NAV_JS).toContain('hist.pushState(');
    expect(NAV_JS).toContain('hist.replaceState(');
    expect(NAV_JS).toContain("addEventListener('popstate'");
    // hashchange may exist as a secondary net, but popstate must be the primary.
    const popIdx = NAV_JS.indexOf("addEventListener('popstate'");
    const hashIdx = NAV_JS.indexOf("addEventListener('hashchange'");
    expect(popIdx).toBeGreaterThan(0);
    if (hashIdx !== -1) expect(popIdx).toBeLessThan(hashIdx);
  });

  test('routing is hash-based — a refresh can never 404 on a static file', () => {
    expect(NAV_JS).toContain("var out = '#' + s.tab;");
    // No path-style pushState that the server would have to route.
    expect(NAV_JS).not.toMatch(/pushState\([^)]*['"]\/(?!\*)/);
  });

  // ── SELF-INSTALLING, TYPEOF-GUARDED HOOKS ─────────────────────────────────
  test('every global it hooks is typeof-guarded and degrades to a no-op', () => {
    expect(NAV_JS).toContain("function isFn(v) { return typeof v === 'function'; }");
    // Core page globals go through hookGlobalFn, which refuses a non-function.
    expect(NAV_JS).toContain('if (!isFn(orig)) return false;');
    // Module namespaces go through hookMethod, which refuses a missing module.
    expect(NAV_JS).toContain("if (!ns || !isFn(ns[method])) return false;");
    for (const g of ['switchTab', 'setCalendarMode', 'switchCalendarView',
      'openBookingPanel', 'closeBookingPanel', 'openBlockDetail', 'closeBlockDetail']) {
      expect(NAV_JS).toContain("hookGlobalFn('" + g + "'");
    }
    for (const [ns, m] of [['RH2', 'nav'], ['RH2', 'openDetail'],
      ['CaseNotes', 'select'], ['SupportPop', 'open'], ['SupportPop', 'close']]) {
      expect(NAV_JS).toContain("hookMethod('" + ns + "', '" + m + "'");
    }
    // Optional modules are existence-checked before any hook is attempted.
    expect(NAV_JS).toContain('if (global.RH2) {');
    expect(NAV_JS).toContain('if (global.CaseNotes) {');
    expect(NAV_JS).toContain('if (global.SupportPop) {');
    expect(NAV_JS).toContain("if (!global[nsName]) { done = false; return; }");
  });

  test('restoration goes through the app\'s own functions, not raw DOM writes', () => {
    expect(NAV_JS).toContain('if (isFn(global.switchTab)) { try { global.switchTab(t.tab); } catch (e) {} }');
    expect(NAV_JS).toContain('global.setCalendarMode(mode)');
    expect(NAV_JS).toContain('global.RH2.nav(');
    expect(NAV_JS).toContain('global.CaseNotes.select(t.id)');
  });

  // ── RBAC + the existing view guards ───────────────────────────────────────
  test('RBAC is resolved through the app\'s own allow-list, quietly', () => {
    expect(NAV_JS).toContain('global.NAV_ALLOWED_TABS');
    expect(NAV_JS).toContain('global.navAllowedTabs(global.APP_USER.role)');
    expect(NAV_JS).toContain('if (!tabAllowed(target.tab)) {');
    expect(NAV_JS).toContain("target = normaliseRoute({ tab: DEFAULT_TAB });");
    // A denied restore must not scold the user for a hash they did not type.
    expect(NAV_JS).not.toContain('showToast');
  });

  test('a restored calendar view sets __viewManuallySet so late settings cannot stomp it', () => {
    expect(NAV_JS).toContain('global.__viewManuallySet = true;');
  });

  test('no localStorage/sessionStorage is touched — existing state is untouched', () => {
    expect(NAV_JS).not.toContain('localStorage');
    expect(NAV_JS).not.toContain('sessionStorage');
  });

  // ── OVERLAYS AS HISTORY STEPS ─────────────────────────────────────────────
  test('overlays push an entry and consume it again on a normal close', () => {
    expect(NAV_JS).toContain("openOverlay('booking'");
    expect(NAV_JS).toContain("openOverlay('event'");
    expect(NAV_JS).toContain("openOverlay('support'");
    expect(NAV_JS).toContain("openOverlay('modal'");
    expect(NAV_JS).toContain("closeOverlay('booking')");
    expect(NAV_JS).toContain("closeOverlay('event')");
    expect(NAV_JS).toContain('hist.back()');
    // Restoration closes overlays first, then applies the view.
    expect(NAV_JS).toContain('closeOverlays(target);');
    const closeIdx = NAV_JS.indexOf('closeOverlays(target);');
    const applyIdx = NAV_JS.indexOf('applyBase(target);');
    expect(closeIdx).toBeLessThan(applyIdx);
  });

  test('generic .modal-backdrop/.modal overlays are observed per element, not on body', () => {
    expect(NAV_JS).toContain("qa('.modal-backdrop[id], .modal[id]')");
    expect(NAV_JS).not.toMatch(/observe\(\s*doc\.body/);
  });

  // ── WIZARD ESCAPE HATCH ───────────────────────────────────────────────────
  test('an optional pushStep hook is offered rather than hacking wizard internals', () => {
    expect(NAV_JS).toContain('pushStep: function (name, step)');
    expect(NAV_JS).toContain('global.OpalNav = {');
  });

  test('the route grammar covers every navigable surface', () => {
    expect(nav.encodeRoute(nav.decodeRoute('#calendar/scheduler'))).toBe('#calendar/scheduler');
    expect(nav.encodeRoute(nav.decodeRoute('#resources/detail/r1'))).toBe('#resources/detail/r1');
    expect(nav.encodeRoute(nav.decodeRoute('#casenotes/d1'))).toBe('#casenotes/d1');
    expect(nav.encodeRoute(nav.decodeRoute('#fca/step-2'))).toBe('#fca/step-2');
    expect(nav.encodeRoute(nav.decodeRoute('#letter/step-3'))).toBe('#letter/step-3');
    // Garbage is safe.
    expect(nav.encodeRoute(nav.decodeRoute('#wibble'))).toBe('#calendar');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   SHELL BOOT (10 Oct 2026) — a signed-in user is never bounced to /login
   initAuth used to run the whole post-sign-in bootstrap in one try whose
   catch went to /login. login.html saw the live session and sent the user
   straight back, so any boot-time error became a / ↔ /login reload loop (the
   calendar-standalone merge's SyntaxError set it off via loadProfileView).
   These run the real initAuth / loadUserSettings / applyUserSettings /
   navigation.js source in a vm with stubbed browser globals.
   ═══════════════════════════════════════════════════════════════════════════ */
describe('shell boot: auth phase, boot phase, settings and the cloak', () => {
  const vm = require('vm');
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const sliceBetween = (src, from, to) => {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a);
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    return src.slice(a, b);
  };

  const INIT_AUTH = sliceBetween(HTML, '(async function initAuth()', '/* ── Logout helper');
  const OWNER = { id: 'u-1', name: 'Olive Owner', role: 'owner', permissions: [] };
  const okMe = (body) => ({ ok: true, status: 200, json: async () => body });

  function runInitAuth({ me = okMe(OWNER), fetchError = null, readyState = 'complete', globals = {} } = {}) {
    const timers = [];
    const errors = [];
    const replace = jest.fn();
    const store = new Map();
    const sandbox = Object.assign({
      console: { log() {}, warn() {}, error: (...a) => errors.push(a.map(String).join(' ')) },
      fetch: () => (fetchError ? Promise.reject(fetchError) : Promise.resolve(me)),
      location: { pathname: '/', replace },
      document: {
        readyState,
        body: { classList: { add() {} } },
        getElementById: () => null,
        addEventListener() {},
      },
      sessionStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimeout() {},
      applyReadOnlyGuards() {},
    }, globals);
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(INIT_AUTH, sandbox, { filename: 'mockup_v3.html initAuth' });
    const tick = (rounds) => {
      for (let i = 0; i < rounds && timers.length; i++) timers.splice(0).forEach((t) => t.fn());
    };
    return { sandbox, timers, errors, replace, tick };
  }

  test('a boot-step error after sign-in is logged and never sends the user to /login', async () => {
    const initMasterCalendarAccess = jest.fn();
    const loadUserSettings = jest.fn();
    const t = runInitAuth({ globals: {
      // The exact historical trigger: profile.js calling a shell function the
      // dead inline script never defined.
      loadProfileView: () => { throw new ReferenceError('loadSetupStatusCard is not defined'); },
      initMasterCalendarAccess, loadUserSettings,
    } });
    await flush();
    expect(t.replace).not.toHaveBeenCalled();
    expect(t.errors.join('\n')).toContain('Shell boot step failed (profile preload)');
    // ...and the steps after it still ran: role gating is not skipped.
    expect(initMasterCalendarAccess).toHaveBeenCalledTimes(1);
    expect(loadUserSettings).toHaveBeenCalledTimes(1);
    expect(t.sandbox.APP_USER).toEqual(OWNER);
    expect(typeof t.sandbox.currentUserCan).toBe('function');
  });

  test('role gating throwing does not skip settings, and still does not navigate', async () => {
    const loadUserSettings = jest.fn();
    const t = runInitAuth({ globals: {
      initMasterCalendarAccess: () => { throw new TypeError('boom'); },
      loadUserSettings,
    } });
    await flush();
    expect(t.replace).not.toHaveBeenCalled();
    expect(t.errors.join('\n')).toContain('Shell boot step failed (role gating)');
    expect(loadUserSettings).toHaveBeenCalledTimes(1);
  });

  test('a real auth failure still goes to /login', async () => {
    const t401 = runInitAuth({ me: { ok: false, status: 401, json: async () => ({}) } });
    await flush();
    expect(t401.replace).toHaveBeenCalledWith('/login?next=%2F');
    const tNet = runInitAuth({ fetchError: new TypeError('Failed to fetch') });
    await flush();
    expect(tNet.replace).toHaveBeenCalledWith('/login');
  });

  test('a 200 with no readable user does not bounce (login.html would send it straight back)', async () => {
    const initMasterCalendarAccess = jest.fn();
    const t = runInitAuth({
      me: { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } },
      globals: { initMasterCalendarAccess },
    });
    await flush();
    expect(t.replace).not.toHaveBeenCalled();
    expect(t.sandbox.APP_USER).toBeNull();
    expect(initMasterCalendarAccess).not.toHaveBeenCalled();
  });

  test('nothing after APP_USER is set can navigate', () => {
    const boot = INIT_AUTH.slice(INIT_AUTH.indexOf('// ── Boot phase'));
    expect(boot.length).toBeGreaterThan(1000);
    expect(boot).not.toMatch(/location\.(replace|assign|href)|location\s*=/);
    expect(HTML).not.toContain("console.error('Auth check error:', err);\n    window.location.replace('/login');\n  }\n})();");
  });

  test('the gating and settings pollers outlast a slow parse, and still cap once parsed', async () => {
    const t = runInitAuth({ readyState: 'loading' });
    await flush();
    // 60 polls (6 s) with the shell still parsing: well past the old 40 cap.
    t.tick(60);
    expect(t.timers.length).toBe(3);
    t.sandbox.initMasterCalendarAccess = jest.fn();
    t.sandbox.loadUserSettings = jest.fn();
    t.tick(1);
    expect(t.sandbox.initMasterCalendarAccess).toHaveBeenCalledTimes(1);
    expect(t.sandbox.loadUserSettings).toHaveBeenCalledTimes(1);
    // Parsed: the remaining poller (reports.js snapshot) stops at its cap.
    t.sandbox.document.readyState = 'complete';
    t.tick(50);
    expect(t.timers.length).toBe(0);

    const parsed = runInitAuth({ readyState: 'complete' });
    await flush();
    parsed.tick(45);
    expect(parsed.timers.length).toBe(0);
  });

  test('profile.js no longer calls the shell card unguarded', () => {
    expect(PROFILE).toContain("if (typeof loadSetupStatusCard === 'function') loadSetupStatusCard();");
    expect(PROFILE).not.toMatch(/function loadProfileView\(\) \{\n  loadSetupStatusCard\(\);/);
  });

  // ── applyUserSettings: the removed showGaps (finding 19) ───────────────
  const APPLY_SETTINGS = sliceBetween(HTML, 'function applyUserSettings(s, os) {', '// Apply at boot if APP_SETTINGS already loaded');

  test('applyUserSettings runs to the end — no reference to the removed showGaps', () => {
    expect(APPLY_SETTINGS).not.toMatch(/\bshowGaps\b/);
    const debug = jest.fn();
    const setCalendarMode = jest.fn();
    const calView = { classList: { contains: (c) => c === 'active' } };
    const sandbox = {
      console: { debug },
      document: { querySelectorAll: () => [], getElementById: (id) => (id === 'view-calendar' ? calView : null) },
      requestAnimationFrame() {},
      setCalendarMode,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(APPLY_SETTINGS, sandbox, { filename: 'mockup_v3.html applyUserSettings' });
    // It threw a ReferenceError here, so a successful save reported
    // 'Could not save' and every boot logged '[Settings] Load failed'.
    expect(() => sandbox.applyUserSettings({ timeFormat: '12', calendarDefaultView: 'day' }, {})).not.toThrow();
    expect(setCalendarMode).toHaveBeenCalledWith('day');
    expect(debug).toHaveBeenCalledWith('[Settings] Applied:', expect.any(Object));
  });

  // ── loadUserSettings: one settled signal, success or failure ───────────
  const LOAD_SETTINGS = sliceBetween(HTML, 'async function loadUserSettings() {', '// ── Save user settings');

  function settingsSandbox(fetchImpl) {
    const order = [];
    const sandbox = {
      console: { warn: () => order.push('warn') },
      fetch: fetchImpl,
      document: { getElementById: () => null },
      Event: function Event(type) { this.type = type; },
      dispatchEvent: (ev) => order.push('event:' + ev.type),
      _setv() {}, _setb() {},
      applyUserSettings: () => order.push('apply'),
      checkIntegrationStatuses: () => order.push('integrations'),
      applySettingsRoleVisibility() {},
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(LOAD_SETTINGS, sandbox, { filename: 'mockup_v3.html loadUserSettings' });
    return { sandbox, order };
  }

  test('the first settings load fires opal:settings-settled once — after applying, on success', async () => {
    const s = settingsSandbox(async () => ({ ok: true, json: async () => ({ settings: { calendarDefaultView: 'day' }, orgSettings: {} }) }));
    await s.sandbox.loadUserSettings();
    expect(s.order).toEqual(['apply', 'event:opal:settings-settled', 'integrations']);
    expect(s.sandbox.__settingsSettled).toBe(true);
    // The Settings tab reloads settings; that is not a second boot signal.
    await s.sandbox.loadUserSettings();
    expect(s.order.filter((x) => x.startsWith('event:'))).toHaveLength(1);
  });

  test('...and on failure too, so the cloak never waits on a dead request', async () => {
    const s = settingsSandbox(async () => { throw new TypeError('Failed to fetch'); });
    await s.sandbox.loadUserSettings();
    expect(s.order).toEqual(['warn', 'event:opal:settings-settled', 'integrations']);
  });

  // ── navigation.js: a no-hash landing waits (bounded) for settings ─────
  const NAV_SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'current', 'navigation.js'), 'utf8');

  function bootNav({ hash = '', settled = false, ready = true } = {}) {
    const timers = [];
    const listeners = {};
    const hist = { pushState: jest.fn(), replaceState: jest.fn(), back: jest.fn() };
    const g = {
      console: { log() {}, warn() {}, error() {} },
      document: {
        querySelector: (sel) => (sel === '.tab.active[data-tab]' ? { dataset: { tab: 'calendar' } } : null),
        querySelectorAll: () => [],
      },
      history: hist,
      location: { hash },
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
      APP_USER: ready ? { role: 'owner' } : null,
      NAV_ALLOWED_TABS: ready ? ['calendar', 'profile', 'settings'] : null,
      switchTab() {},
      setCalendarMode(m) { g.__calendarMode = m; },
      __calendarMode: 'week',
      __settingsSettled: settled,
      revealShell: jest.fn(),
    };
    g.window = g;
    vm.createContext(g);
    vm.runInContext(NAV_SRC, g, { filename: 'navigation.js' });
    const fire = (type) => (listeners[type] || []).splice(0).forEach((fn) => fn({ type }));
    const runTimers = (pred) => timers.splice(0).forEach((t) => { if (!pred || pred(t)) t.fn(); });
    return { g, hist, timers, fire, runTimers };
  }

  test('no hash: the cloak stays until settings settle, then the saved view is recorded with replaceState', () => {
    const n = bootNav();
    expect(n.g.revealShell).not.toHaveBeenCalled();
    expect(n.timers.some((t) => t.ms === 1500)).toBe(true);
    // The settings load applies the saved default under the cloak...
    n.g.setCalendarMode('day');
    expect(n.hist.pushState).not.toHaveBeenCalled();
    expect(n.hist.replaceState).not.toHaveBeenCalled();
    // ...then settles: reveal once, canonical URL is the real mode, no push.
    n.fire('opal:settings-settled');
    expect(n.g.revealShell).toHaveBeenCalledTimes(1);
    expect(n.hist.replaceState).toHaveBeenCalledWith({ opalNav: '#calendar/day' }, '', '#calendar/day');
    expect(n.hist.pushState).not.toHaveBeenCalled();
    n.runTimers((t) => t.ms === 1500);   // the bound firing late is a no-op
    expect(n.g.revealShell).toHaveBeenCalledTimes(1);
  });

  test('no hash: the wait is bounded — no signal still reveals after 1.5 s', () => {
    const n = bootNav();
    expect(n.g.revealShell).not.toHaveBeenCalled();
    n.runTimers((t) => t.ms === 1500);
    expect(n.g.revealShell).toHaveBeenCalledTimes(1);
  });

  test('no wait when settings already settled, or when the URL carries a hash', () => {
    expect(bootNav({ settled: true }).g.revealShell).toHaveBeenCalledTimes(1);
    const withHash = bootNav({ hash: '#calendar/week' });
    expect(withHash.g.revealShell).toHaveBeenCalledTimes(1);
    expect(withHash.timers.some((t) => t.ms === 1500)).toBe(false);
  });

  test('the 6 s never-ready fallback reveals at once, without a further settings wait', () => {
    const n = bootNav({ ready: false });
    for (let i = 0; i < 61; i++) n.runTimers((t) => t.ms === 100);
    expect(n.g.revealShell).toHaveBeenCalledTimes(1);
  });
});

// ── Smart Booking review fixes (10 Oct 2026) ─────────────────────────────────
describe('Smart Booking review fixes (10 Oct 2026)', () => {
  const { JSDOM } = require('jsdom');
  const fnSrc = (head) => {
    const at = HTML.indexOf(head);
    expect(at).toBeGreaterThan(-1);
    return HTML.slice(at, HTML.indexOf('\n}\n', at) + 2);
  };

  // Two global showToast declarations: the later (msg, isError) one won, so a
  // two-line success ("X added" / "Saved in the portal calendar") rendered as
  // a red error and its subtitle — or a refused booking's reason — vanished.
  test('showToast is declared once and takes both calling shapes', () => {
    expect(HTML.match(/function showToast\(/g)).toHaveLength(1);
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window;
    w.eval(fnSrc('function showToast('));
    const RED = 'rgb(194, 65, 46)';
    // News goes to the hidden read-out region (7 Dec 2026: no black box on screen);
    // a failure is the red, visible toast.
    const show = (...args) => {
      // Each call on its own: the last toast faded, nothing read out yet.
      const t0 = w.document.getElementById('admin-toast'); if (t0) t0.style.opacity = '0';
      const s0 = w.document.getElementById('admin-toast-sr'); if (s0) s0.textContent = '';
      w.showToast(...args);
      const t = w.document.getElementById('admin-toast');
      const sr = w.document.getElementById('admin-toast-sr');
      const red = t.style.background === RED && t.style.opacity === '1';
      if (red) { const sub = t.querySelector('div'); return { text: t.childNodes[0].textContent, sub: sub ? sub.textContent : '', red: true, z: t.style.zIndex }; }
      return { said: sr ? sr.textContent : '', red: false, shown: t.style.opacity === '1' && t.style.background !== RED };
    };
    try {
      expect(show('Ann Smith added', 'Saved in the portal calendar'))
        .toEqual({ said: 'Ann Smith added. Saved in the portal calendar', red: false, shown: false });
      expect(show('Appointment not saved', 'Overlaps another booking', 'warn'))
        .toMatchObject({ sub: 'Overlaps another booking', red: true });
      expect(show('Error', 'Could not remove document.', 'error')).toMatchObject({ red: true });
      expect(show('Employees', 'Loaded', 'info')).toMatchObject({ said: 'Employees. Loaded', red: false, shown: false });
      // The boolean shape (onboarding, interview, undo, suspend…) is unchanged:
      // never a "true" subtitle.
      expect(show('Could not undo', true)).toEqual({ text: 'Could not undo', sub: '', red: true, z: '99999' });
      expect(show('Saved', false)).toMatchObject({ said: 'Saved', red: false });
      expect(show('Welcome', '', 'info')).toMatchObject({ said: 'Welcome', red: false });
      // A later failure never keeps the previous one's second line.
      show('First', 'a second line', 'warn');
      expect(show('Second', true)).toMatchObject({ text: 'Second', sub: '' });
    } finally { w.close(); }
  });

  // A client tile was stamped data-outlook-tile but marked outlookSynced only
  // when Outlook took it; the reload sweep removed the tile and kept the entry,
  // leaving a detached copy for travel legs, move-undo and the day report.
  test('the reload sweep drops a stamped tile and its registry entry together', () => {
    const dom = new JSDOM('<!doctype html><body><div id="day-tue"></div></body>', { runScripts: 'outside-only' });
    const w = dom.window;
    try {
      w.eval('var SESSIONS = {}; var DAY_DATA = { tue: { sessions: [1] } }; var __ALL_DAYS = ["tue"];' + fnSrc('function __clearOutlookTiles() {'));
      w.eval(`
        const col = document.getElementById('day-tue');
        const tile = (stamp) => { const el = document.createElement('div'); if (stamp) el.dataset.outlookTile = '1'; col.appendChild(el); return el; };
        SESSIONS.opt  = { type: 'therapy', outlookSynced: false, dbId: 9, element: tile(true) };  // the old client-path state
        SESSIONS.sync = { type: 'therapy', outlookSynced: true, dbId: 8, element: tile(true) };
        SESSIONS.local = { type: 'therapy', element: tile(false) };                               // not a saved row: untouched
        __clearOutlookTiles();`);
      expect(Object.keys(w.SESSIONS)).toEqual(['local']);
      expect(w.document.querySelectorAll('#day-tue > div')).toHaveLength(1);
    } finally { w.close(); }
  });

  // The live grid (z 1091) lets a tile be dragged while the booking panel is
  // open; a blocked drop's review (inline z 89 / 90) opened hidden beneath it.
  test('a blocked-move review opens above the open booking panel', () => {
    const z = (re) => { const m = HTML.match(re); expect(m).not.toBeNull(); return Number(m[1]); };
    const grid = z(/body\.bsp-open #cal-grid \{ position: relative; z-index: (\d+); \}/);
    const panel = z(/#booking-side-panel \{[^}]*?z-index: (\d+);/);
    const back = z(/body\.bsp-open #impact-backdrop \{ z-index: (\d+) !important; \}/); // the inline z-index needs !important
    const modal = z(/body\.bsp-open #impact-modal\s+\{ z-index: (\d+); \}/);
    expect(HTML).toContain('<div class="modal-backdrop" id="impact-backdrop" style="z-index:89;"></div>');
    expect(back).toBeGreaterThan(Math.max(grid, panel));
    expect(modal).toBeGreaterThan(back);
    expect(modal).toBeLessThan(9700); // portal dialogs (dialog.css) still sit above it
  });
});

// ── Failure toasts keep their red (10 Oct 2026) ──────────────────────────────
// The one showToast reads a string second argument as a subtitle, so a
// failure is red only when it says so (kind 'warn'/'error'). The module
// wrappers must forward that kind, and their failure calls must pass it.
describe('failure toasts pass their kind through the module wrappers', () => {
  const FE = path.join(__dirname, '..', '..', 'frontend', 'current');
  for (const file of ['resourcehub.js', 'templates.js']) {
    test(file + ': the wrapper forwards kind and every failure call passes \'warn\'', () => {
      const src = fs.readFileSync(path.join(FE, file), 'utf8');
      expect(src).toContain('function toast(title, msg, kind) {');
      expect(src).toContain('global.showToast(title, msg, kind);');
      const failures = src.split('\n').filter((l) => /[^.\w]toast\('(?:Could not|Not |Check failed|Download failed|Preview rebuild failed|Missing|Too large|Clients unavailable)/.test(l));
      expect(failures.length).toBeGreaterThan(5);
      failures.forEach((l) => expect(l).toMatch(/'warn'\);/));
    });
  }
});

describe('side-by-side layout follows the tiles (11 Oct 2026)', () => {
  // A tile that left (a cancelled booking, a reload, a move) or was hidden by a
  // filter kept its neighbour at half width beside an empty space.
  const { JSDOM } = require('jsdom');
  const code = HTML.slice(HTML.indexOf('function __overlapTiles(col)'), HTML.indexOf('(function paintWeek() {'));
  function env() {
    const dom = new JSDOM('<style>.cal-grid.hide-x .session.x{display:none}</style><div id="cal-grid" class="cal-grid"><div class="cal-col" id="day-mon"></div></div>', { runScripts: 'outside-only' });
    dom.window.eval(code);
    const col = dom.window.document.getElementById('day-mon');
    const mk = (top, h, cls) => { const e = dom.window.document.createElement('div'); e.className = 'session ' + (cls || ''); e.style.top = top + 'px'; e.style.height = h + 'px'; col.appendChild(e); return e; };
    const tick = () => new Promise((r) => setTimeout(r, 0));
    return { dom, col, mk, tick };
  }
  // jsdom drops calc() widths; a shared lane is marked by right: auto, a solo tile by
  // the tile's 3 px insets (Stage 3 §7.8 / C-18; was 4 px).
  const half = (el) => el.style.right === 'auto';
  const full = (el) => el.style.left === '3px' && el.style.right === '3px';

  test('a neighbour that leaves gives the full width back, with no explicit re-layout call', async () => {
    const { mk, tick } = env();
    const a = mk(100, 200); const b = mk(150, 100);
    await tick();
    expect(half(a)).toBe(true);
    b.remove(); await tick();
    expect(full(a)).toBe(true);
  });

  test('a tile hidden by a filter takes no lane; shown again, both share', async () => {
    const { dom, mk, tick } = env();
    const a = mk(100, 200); mk(150, 100, 'x');
    await tick();
    dom.window.document.getElementById('cal-grid').classList.add('hide-x'); await tick();
    expect(full(a)).toBe(true);
    dom.window.document.getElementById('cal-grid').classList.remove('hide-x'); await tick();
    expect(half(a)).toBe(true);
  });

  test('a tile moved away from its neighbour frees it', async () => {
    const { mk, tick } = env();
    const a = mk(100, 50); const b = mk(120, 50);
    await tick();
    expect(half(a)).toBe(true);
    b.style.top = '400px'; await tick();
    expect(full(a)).toBe(true);
    expect(full(b)).toBe(true);
  });
});

describe('right-click (two-finger click) closes any open side panel (12 Oct / 28 Nov 2026)', () => {
  const { JSDOM } = require('jsdom');
  const start = HTML.indexOf('const SIDE_PANELS = [');
  const listEnd = HTML.indexOf('(function oneSidePanelAtATime()', start);
  const rcStart = HTML.indexOf('const RIGHT_CLICK_CLOSES = ');
  const code = HTML.slice(start, listEnd) + HTML.slice(rcStart, HTML.indexOf('function clearPanelPrefill() {', rcStart));
  function env(openId) {
    const dom = new JSDOM(
      '<div id="booking-side-panel"><input id="in-panel"></div><aside id="detail-drawer"><span id="in-drawer"></span></aside>' +
      '<div id="travel-panel"></div><div id="cp-overlay" style="display:none"></div><div id="cp-panel"></div>' +
      '<div id="cal-grid"><div class="session" id="tile"></div><div class="travel-overlay" id="leg"></div></div>',
      { runScripts: 'outside-only' });
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    w.__closed = []; w.__menu = 0;
    const shut = (id, cls) => () => { w.__closed.push(id); $(id).classList.remove(cls); };
    Object.assign(w, {
      closeBookingPanel: shut('booking-side-panel', 'open'), closeBlockDetail: shut('detail-drawer', 'show'),
      closeTravelPanel: shut('travel-panel', 'open'),
      closeClientProfile: () => { w.__closed.push('cp-panel'); $('cp-overlay').style.display = 'none'; },
    });
    ['tile', 'leg'].forEach((id) => $(id).addEventListener('contextmenu', () => { w.__menu++; }));
    if (openId === 'cp-panel') $('cp-overlay').style.display = 'block';
    else if (openId) $(openId).classList.add(openId === 'detail-drawer' ? 'show' : 'open');
    w.eval(code);
    const rc = (id) => { const ev = new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }); $(id).dispatchEvent(ev); return ev.defaultPrevented; };
    return { w, rc };
  }
  test.each(['booking-side-panel', 'detail-drawer', 'travel-panel', 'cp-panel'])('outside the open %s: closes it, and no menu opens', (id) => {
    const { w, rc } = env(id);
    expect(rc('leg')).toBe(true);
    expect([w.__closed, w.__menu]).toEqual([[id], 0]);
  });
  test('right-clicking the grid with the travel panel open closes it', () => {
    const { w, rc } = env('travel-panel');
    rc('tile');
    expect(w.__closed).toEqual(['travel-panel']);
  });
  test('inside the panel, or with no panel open, right-click is untouched', () => {
    const a = env('booking-side-panel');
    expect(a.rc('in-panel')).toBe(false);
    expect(a.w.__closed).toEqual([]);
    const d = env('detail-drawer');
    expect(d.rc('in-drawer')).toBe(false);
    const b = env(null);
    b.rc('tile');
    expect([b.w.__closed, b.w.__menu]).toEqual([[], 1]);
  });
  test('reuses the one-at-a-time list rather than declaring a second', () => {
    expect(HTML.match(/const SIDE_PANELS = \[/g)).toHaveLength(1);
    expect(HTML).toContain('const RIGHT_CLICK_CLOSES = SIDE_PANELS.concat(');
  });
});

describe('repeat rule is read where it is used (12 Oct 2026)', () => {
  // "Can't find variable: _repeatRuleNow": the non-client save used a const
  // declared in createBookingNow, a different function, and threw after saving.
  test('each repeat-rule const is declared inside confirmBooking, before its use', () => {
    const start = HTML.indexOf('async function confirmBooking()');
    const body = HTML.slice(start, HTML.indexOf('\nfunction ', start + 30));
    for (const name of ['_repeatRuleNow', '_repeatRule']) {
      const use = body.indexOf('afterBooked(newDbId, ' + name + ')');
      const decl = body.indexOf('const ' + name + ' =');
      expect(use).toBeGreaterThan(0);
      expect(decl).toBeGreaterThan(0);
      expect(decl).toBeLessThan(use);
    }
    const cbn = HTML.slice(HTML.indexOf('async function createBookingNow()'), HTML.indexOf('async function confirmBooking()'));
    expect(cbn).not.toMatch(/_repeatRule/);
  });
});

describe('one side panel at a time (12 Oct 2026)', () => {
  // Travel Details opened on top of New Appointment: two side panels at once.
  const { JSDOM } = require('jsdom');
  const start = HTML.indexOf('const SIDE_PANELS = [');
  const code = HTML.slice(start, HTML.indexOf('/* Sheet focus (Q-06', start));
  function env() {
    const ids = ['booking-side-panel', 'detail-drawer', 'travel-panel', 'notif-panel', 'help-panel', 'sup-my-panel', 'inv-detail-panel', 'ndis-detail-panel', 'ct-detail-panel'];
    const dom = new JSDOM(ids.map((id) => `<div id="${id}"></div>`).join('') + '<aside id="people-panel" hidden></aside><button id="ppl-close"></button>', { runScripts: 'outside-only' });
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    const shut = (id, cls) => () => $(id).classList.remove(cls);
    Object.assign(w, {
      closeBookingPanel: shut('booking-side-panel', 'open'), closeBlockDetail: shut('detail-drawer', 'show'),
      closeTravelPanel: shut('travel-panel', 'open'), closeNotificationsPanel: shut('notif-panel', 'open'),
      closeHelpPanel: shut('help-panel', 'open'), supCloseMyTickets: shut('sup-my-panel', 'open'),
      closeInvDetail: shut('inv-detail-panel', 'open'), closeNDISDetail: shut('ndis-detail-panel', 'open'),
      closeContactDetail: shut('ct-detail-panel', 'open'),
    });
    $('ppl-close').addEventListener('click', () => { $('people-panel').hidden = true; });
    w.eval(code);
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const open = () => ['booking-side-panel', 'detail-drawer', 'travel-panel', 'notif-panel', 'people-panel']
      .filter((id) => (id === 'people-panel' ? !$(id).hidden : $(id).classList.contains(id === 'detail-drawer' ? 'show' : 'open')));
    return { $, flush, open };
  }
  test('opening Travel Details closes New Appointment', async () => {
    const { $, flush, open } = env();
    $('booking-side-panel').classList.add('open'); await flush();
    $('travel-panel').classList.add('open'); await flush();
    expect(open()).toEqual(['travel-panel']);
  });
  test('whichever opens last stays — event details, notifications, the people panel', async () => {
    const { $, flush, open } = env();
    $('detail-drawer').classList.add('show'); await flush();
    $('notif-panel').classList.add('open'); await flush();
    expect(open()).toEqual(['notif-panel']);
    $('people-panel').hidden = false; await flush();
    expect(open()).toEqual(['people-panel']);
    $('booking-side-panel').classList.add('open'); await flush();
    expect(open()).toEqual(['booking-side-panel']);
  });
  test('opening two in the same moment still leaves one', async () => {
    const { $, flush, open } = env();
    $('booking-side-panel').classList.add('open');
    $('detail-drawer').classList.add('show');
    await flush();
    expect(open()).toHaveLength(1);
  });
});
