/* ═══════════════════════════════════════════════════════════════════════════
   REFERRAL PROGRAM — portal module

   One IIFE, one global (window.Referrals), no build step. Renders into
   <div id="rf-root"> inside <section id="view-referrals">.

   One set of people and organisations. The view buttons are filters over it,
   not separate lists, so somebody who reached out AND is an existing
   relationship appears in both.

   What to draw is decided by `can` from /api/referrals/meta. That is honesty
   about what is available, never the boundary: every route checks again.

   Restricted (Splose-derived) results live only in memory for this screen.
   They are never cached, and never sent anywhere from here.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

(function (global) {

  // ── Pure helpers (exported for node tests before any DOM access) ───────────

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Only http(s) ever becomes a link: a source address is somebody else's text. */
  function safeUrl(v) { return /^https?:\/\//i.test(String(v || '')) ? String(v) : ''; }

  function fmtDate(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
    if (!m) return '';
    return Number(m[3]) + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m[2] - 1] + ' ' + m[1];
  }

  /** Quoted CSV or pasted spreadsheet cells (tabs) → array of rows. */
  function parseTable(text) {
    var src = String(text || '').replace(/^\uFEFF/, '');
    var delim = src.split(/\r?\n/)[0].indexOf('\t') >= 0 ? '\t' : ',';
    var rows = [], row = [], cell = '', quoted = false;
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (quoted) {
        if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
      } else if (ch === '"' && cell === '') quoted = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim(); }); });
  }

  var IMPORT_LABELS = {
    name: 'Contact name', organisation: 'Organisation', role: 'Business role', email: 'Business email',
    phone: 'Business phone', website: 'Website', branch: 'Branch', specialty: 'Specialty', reached_out_on: 'Date they reached out',
  };

  /**
   * First guess at what a column is. In a waitlist export a bare "Name",
   * "Email" or "Phone" is most likely the PARTICIPANT's, so those stay out
   * until a person says otherwise.
   */
  function guessColumn(header, kind) {
    var h = String(header || '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (/participant|client|patient|ndis|birth|dob|diagnos|disab|address|note|guardian|parent|family|goal|plan (start|end)/.test(h)) return '';
    var business = /contact|referr|coordinator|business|work|organisation|company/.test(h);
    if (/organisation|organization|company|employer|agency/.test(h) && !/email|phone|website/.test(h)) return 'organisation';
    if (/role|position|job title|contact type|relationship/.test(h)) return 'role';
    if (/website|^url$|web address/.test(h)) return 'website';
    if (/branch|office name/.test(h)) return 'branch';
    if (/special|focus/.test(h)) return 'specialty';
    if (/reached out|enquiry date|date received|contacted us/.test(h)) return 'reached_out_on';
    if (kind === 'waitlist' && !business) return '';
    if (/email/.test(h)) return 'email';
    if (/phone|mobile|telephone/.test(h)) return 'phone';
    if (/name|^contact$|^referrer$|^coordinator$/.test(h)) return 'name';
    return '';
  }

  /** Build rows holding ONLY the mapped columns. The rest never leave the browser. */
  function mapRows(table, mapping) {
    return table.slice(1).map(function (r) {
      var out = {};
      mapping.forEach(function (field, i) {
        var v = (r[i] || '').trim();
        if (field && v && !out[field]) out[field] = v;
      });
      return out;
    }).filter(function (r) { return Object.keys(r).length; });
  }

  /**
   * Town positions come from their public coordinates. The Perth-area panel is
   * a diagram: it shows which area is which, and draws no boundary because the
   * practice has not defined one.
   */
  var MAP = {
    outline: '297,28 284,26 257,6 236,16 216,40 189,58 200,78 176,70 175,90 160,110 135,128 110,136 81,144 45,164 29,166 22,190 20,228 14,254 29,284 38,306 45,336 58,368 56,400 45,416 76,430 99,432 133,410 169,408 198,408 212,384 245,374 297,364',
    spots: {
      kununurra: [292, 45, 'end', -14, 4], halls_creek: [273, 100, 'start', 14, 4],
      derby: [200, 74, 'middle', 4, -14], broome: [175, 92, 'end', -14, 4], fitzroy_crossing: [233, 92, 'middle', -8, 26],
      north_of_river: [420, 236, 'start', 16, 4], central_perth: [420, 282, 'start', 16, 4],
      south_of_river: [420, 328, 'start', 16, 4], peel: [420, 384, 'start', 16, 4], wheatbelt: [546, 236, 'middle', 0, 28],
    },
  };

  /** An Opal-served mark that is missing may only mean Splose was not read in full. */
  function zonesWarning(z) {
    return z && !z.complete ? 'Splose returned only part of the client list, so some Opal-served regions may be missing.' : '';
  }
  function searchLine(s) {
    if (!s || s.status === 'ok') return '';
    return (s.status === 'partial' ? 'Part of the search did not complete: ' : 'No search was completed: ') + (s.reason || '');
  }

  function queueNotice(shown, total) {
    return total > shown ? 'Showing the newest ' + shown + ' of ' + total + '. The rest appear as you decide these.' : '';
  }

  /** What each place held, in one line a person can act on. */
  function fillLine(r) {
    var held = (r.updated || 0) + (r.alreadySeen || 0);
    // A waitlist row with no referrer is not somebody who was left out.
    var out = Object.keys(r.left || {}).reduce(function (n, k) { return k === 'noReferrer' ? n : n + r.left[k]; }, (r.withheld || 0) + (r.unusable || 0));
    return (r.queued ? r.queued + (held ? ' new, ' + held + ' already seen' : ' found') : held ? 'nothing new, ' + held + ' already seen' : 'none found')
      + (out ? ', ' + out + ' left out as possibly private or incomplete' : '');
  }

  var REGISTER = 'https://www.ndiscommission.gov.au/provider-registration/find-registered-provider';
  /** The register searches business names only, and across Australia. */
  function registerUrl(name) { return REGISTER + '?title=' + encodeURIComponent(name) + '&field_legal_name=&field_abn_value=&field_registration_status_value=Approved'; }
  function googleUrl(words) { return 'https://www.google.com/search?q=' + encodeURIComponent(words); }

  var REGISTER_WORDS = { support_coordinator: 'support coordination', recovery_coach: 'recovery', plan_manager: 'plan management' };
  var GUIDES = {
    support_coordinator: ['NDIS guide', 'how-find-support-coordinator'],
    plan_manager: ['NDIS guide', 'how-find-plan-manager'],
  };
  function linkSet(avenue, area) {
    var words = avenue.search + ' ' + (area || 'Western Australia'), name = REGISTER_WORDS[avenue.key], guide = GUIDES[avenue.key];
    var out = [
      { label: 'Search Google', url: googleUrl(words), hint: words },
      { label: 'Search Google Maps', url: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(words), hint: 'See who is nearby' },
      name ? { label: 'NDIS provider register', url: registerUrl(name), hint: 'Registered, with “' + name + '” in the name, all states' } : { label: 'NDIS provider register', url: REGISTER, hint: 'Look up a registered provider by name' },
      { label: 'NDIS coordinator offices', url: 'https://www.ndis.gov.au/connect/offices-and-contacts-your-area', hint: 'Local area coordinators, by suburb' },
    ];
    if (guide) out.push({ label: guide[0], url: 'https://www.ndis.gov.au/participants/working-providers/types-providers/' + guide[1], hint: 'What NDIS tells participants' });
    return out;
  }
  function lookupLinks(p) {
    var company = p.kind === 'organisation' ? p.name : p.parent_name || p.affiliation;
    return (company ? [{ label: 'NDIS register', url: registerUrl(company) }] : []).concat({ label: 'Google', url: googleUrl([p.name, p.kind === 'person' && company, 'Western Australia'].filter(Boolean).join(' ')) });
  }

  /** After adding several: what went in, and why anything did not. */
  function addedLine(r) {
    var why = { possible_duplicate: 'may already be in the list, so compare them', changed: 'changed since you looked, so check them again',
      already_decided: 'already decided by somebody else', not_found: 'no longer waiting', check_one_at_a_time: 'have to be opened one at a time' };
    return [r.accepted + (r.accepted === 1 ? ' contact added.' : ' contacts added.')].concat(Object.keys(r.left || {}).map(function (k) {
      return r.left[k] + ' not added: ' + (why[k] || 'details need fixing first') + '.';
    })).join(' ');
  }

  var api_ = { fillLine: fillLine, addedLine: addedLine, linkSet: linkSet, lookupLinks: lookupLinks, isStale: isStale, queueNotice: queueNotice, zonesWarning: zonesWarning, searchLine: searchLine, esc: esc, safeUrl: safeUrl, fmtDate: fmtDate, parseTable: parseTable, guessColumn: guessColumn, mapRows: mapRows, MAP: MAP, IMPORT_LABELS: IMPORT_LABELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api_;
  if (typeof document === 'undefined') return;

  // ── State ──────────────────────────────────────────────────────────────────

  var S = {
    meta: null, screen: 'list', f: null, list: null, candidates: null, runs: null,
    zones: null, signals: null, access: null, error: null, brief: null, imp: null, detail: null, poll: null, seq: 0,
    fill: null, filling: false, ticked: {}, added: '', waitOpen: false, filtersOpen: false, links: { avenue: 'support_coordinator', region: '' },
    tagging: null, marking: false, trashing: false,
  };
  function freshFilters() { return { view: '', q: '', role: '', status: '', ot: '', kind: '', due: '', archived: '', regions: [], basis: 'coverage', offset: 0 }; }
  S.f = freshFilters();

  function root() { return document.getElementById('rf-root'); }
  function byId(id) { return document.getElementById(id); }
  function toast(title, msg, tone) { if (typeof global.showToast === 'function') global.showToast(title, msg || '', tone || 'ok'); }
  function say(msg) { var el = byId('rf-live'); if (el) el.textContent = msg; }

  async function api(path, opts) {
    opts = opts || {};
    var res = await fetch('/api/referrals' + path, {
      method: opts.method || 'GET', credentials: 'include',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { var e = new Error(data.message || 'That did not work. Try again.'); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  function regionLabel(k) { var r = S.meta.regions.find(function (x) { return x.key === k; }); return r ? r.label : k; }
  function regionNames(list) { return list && list.length ? list.map(regionLabel).join(', ') : 'Unknown / unmapped'; }
  function options(map, selected, blank) {
    return (blank === undefined ? '' : '<option value="">' + esc(blank) + '</option>') + Object.keys(map).map(function (k) {
      return '<option value="' + esc(k) + '"' + (k === selected ? ' selected' : '') + '>' + esc(map[k]) + '</option>';
    }).join('');
  }
  function otChip(s) { return '<span class="rf-chip rf-ot-' + esc(s) + '">' + esc(s === 'unknown' ? 'OT not known' : S.meta.otStatuses[s] || s) + '</span>'; }
  function link(url, label) {
    var u = safeUrl(url);
    return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(label || u.replace(/^https?:\/\//, '').replace(/\/$/, '')) + '</a>' : '';
  }
  /** Both values passed the server's own pattern; encoding stops an address adding a subject or a copy. */
  function reach(scheme, v) { return v ? '<a href="' + scheme + esc(scheme === 'tel:' ? v.replace(/[^\d+]/g, '') : encodeURIComponent(v).replace('%40', '@')) + '">' + esc(v) + '</a>' : ''; }
  function btn(act, label, cls, extra) { return '<button type="button" class="rf-btn ' + (cls || '') + '" data-act="' + act + '" ' + (extra || '') + '>' + esc(label) + '</button>'; }

  // ── Shell ──────────────────────────────────────────────────────────────────

  var SCREENS = { list: 'Referrals', find: 'Find contacts Opal already has', import: 'Import a list', discover: 'Read websites for me', restricted: 'Splose checks', access: 'Who can use this page' };

  function moreMenu() {
    var can = S.meta.can, items = [];
    if (can.manage) items.push('find', 'import');
    if (can.discover) items.push('discover');
    if (can.restricted) items.push('restricted', 'access');
    return items.length ? '<details class="rf-menu"><summary class="rf-btn">More</summary><div>' + items.map(function (k) { return btn('screen', SCREENS[k], 'is-link', 'data-v="' + k + '"'); }).join('') + '</div></details>' : '';
  }

  function render() {
    var el = root();
    if (!el) return;
    if (S.error && !S.meta) { el.innerHTML = '<div class="rf-empty" role="alert">' + esc(S.error) + '<br>' + btn('retry', 'Try again') + '</div>'; return; }
    if (!S.meta) { el.innerHTML = '<div class="rf-empty">Loading referrals…</div>'; return; }
    var can = S.meta.can;
    // One page. The less common jobs open from "More" and lead back here.
    el.innerHTML = '<div class="rf-head">' + (S.screen === 'list' ? '<h2>Referrals</h2>' : '<div>' + btn('screen', '← Back to referrals', 'is-link', 'data-v="list"') + '<h2>' + esc(SCREENS[S.screen]) + '</h2></div>')
      + (S.screen === 'list' ? '<div class="rf-head-actions">' + (can.manage ? btn('add', 'Add a contact', 'is-primary') : '') + moreMenu() + '</div>' : '') + '</div>'
      + '<div id="rf-live" class="rf-sr" aria-live="polite"></div><div id="rf-body"></div>';
    renderBody();
  }

  function renderBody() {
    var b = byId('rf-body');
    if (!b) return;
    b.innerHTML = S.error ? '<div class="rf-empty" role="alert">' + esc(S.error) + '<br>' + btn('retry', 'Try again') + '</div>'
      : ({ list: listHtml, find: fillHtml, discover: discoverHtml, import: importHtml, restricted: restrictedHtml, access: accessHtml })[S.screen]();
  }

  async function load(name, fn) {
    var seq = ++S.seq;
    S.error = null;
    try { await fn(); } catch (e) { if (seq === S.seq) S.error = e.message; }
    if (seq === S.seq) renderBody();
  }

  var LOADERS = {
    list: async function () { await Promise.all([loadList(), loadWaiting()]); },
    find: async function () {},
    discover: loadRuns,
    import: async function () {},
    restricted: async function () {},
    access: async function () { S.access = await api('/permissions'); },
  };

  async function loadWaiting() {
    if (!S.meta.can.manage) { S.candidates = []; return; }
    var r = await api('/candidates'); S.candidates = r.candidates; S.candidateTotal = r.total;
  }

  /** The next look must be at the new details, not the ones just refused. */
  function isStale(e) { return !!(e.data && ['changed', 'not_found', 'already_decided'].indexOf(e.data.error) >= 0); }
  async function reloadIfChanged(e) {
    if (S.screen === 'list' && isStale(e)) await load('list', LOADERS.list);
  }

  async function refreshMeta() { S.meta = await api('/meta'); }

  async function go(screen) {
    clearTimeout(S.poll);
    S.screen = screen; S.error = null;
    render();
    await load(screen, LOADERS[screen]);
  }

  // ── People & organisations ─────────────────────────────────────────────────

  async function loadList() {
    var f = S.f, p = new URLSearchParams();
    ['view', 'q', 'role', 'status', 'ot', 'kind', 'due', 'archived'].forEach(function (k) { if (f[k]) p.set(k, f[k]); });
    if (f.regions.length) p.set('regions', f.regions.join(','));
    p.set('basis', f.basis);
    if (f.offset) p.set('offset', f.offset);
    S.list = await api('/profiles?' + p);
  }

  /** The places Opal already holds business contacts, for this person's role. */
  function fillSources() {
    var i = S.meta.integrations, out = [];
    // Splose first: it says more about a plan manager than Invoicing does.
    if (S.meta.can.restricted) {
      out.push({ key: 'splose', label: 'Splose', what: 'plan managers, referrers, GPs and specialists', path: '/restricted/splose-contacts', off: i.splose.configured ? '' : 'Splose is not connected here' });
    }
    if (i.planManagers.available) out.push({ key: 'payers', label: 'Invoicing', what: 'plan managers you send invoices to', path: '/plan-managers' });
    if (i.waitlist.available) out.push({ key: 'waitlist', label: 'Waitlist', what: 'the people and organisations who referred', path: '/waitlist-referrers' });
    return out;
  }

  function fillHtml() {
    var sources = fillSources();
    if (!sources.length) return '';
    var done = S.fill || {};
    return '<section class="rf-card"><h3>Find contacts Opal already has</h3><p>This looks in the places below and lists what it finds for you to check. Nothing is added until you choose it, and nothing in those places changes.</p>'
      + '<ul class="rf-sources">' + sources.map(function (s) {
        var r = done[s.key], note = r ? (r.error ? '<span class="rf-err">' + esc(r.error) + '</span>' : esc(fillLine(r)) + (r.complete === false ? '. Splose returned only part of its list' : '')) : esc(s.off || '');
        return '<li><span><b>' + esc(s.label) + '</b><span class="rf-sub">' + esc(s.what) + '</span></span><span class="rf-source-note">' + note + '</span></li>';
      }).join('') + '</ul>' + btn('fill', S.filling ? 'Looking…' : S.fill ? 'Look again' : 'Find contacts', 'is-primary', S.filling ? 'disabled' : '')
      + '</section>';
  }

  async function fillList() {
    S.filling = true; S.fill = {}; renderBody(); say('Looking for contacts');
    var found = 0;
    for (var s of fillSources()) {
      if (s.off) continue;
      try { S.fill[s.key] = await api(s.path, { method: 'POST' }); found += S.fill[s.key].queued; if (s.key === 'waitlist') S.waitlistResult = S.fill[s.key]; if (s.key === 'splose') S.sploseResult = S.fill[s.key]; } catch (e) { S.fill[s.key] = { error: e.message }; }
      if (S.screen === 'list' || S.screen === 'find') renderBody();
    }
    S.filling = false;
    try { await refreshMeta(); } catch (e) { /* the counts catch up on the next load */ }
    var failed = Object.keys(S.fill).some(function (k) { return S.fill[k].error; });
    say(found ? found + ' contacts to check' : 'Nothing new was found');
    // Stay put when something went wrong, so the reason is not lost.
    if (found) S.waitOpen = true;
    if (S.screen === 'list' || (S.screen === 'find' && found && !failed)) await go('list');
    else render();
  }

  /**
   * Searches and official pages with the words already filled in. The words
   * come from two fixed lists, so nothing about a client can reach a search engine.
   */
  function findLinks(avenue, region) {
    var a = S.meta.avenues.find(function (x) { return x.key === avenue; }) || S.meta.avenues[0];
    var r = S.meta.regions.find(function (x) { return x.key === region; });
    return linkSet(a, r && r.search);
  }
  function linksHtml() {
    if (!S.meta.can.manage) return '';
    var avenues = {}, regions = {};
    S.meta.avenues.forEach(function (a) { avenues[a.key] = a.label; });
    S.meta.regions.forEach(function (x) { if (x.search) regions[x.key] = x.label; });
    return '<section class="rf-card rf-find"><h3>Find new contacts</h3><div class="rf-find-pick"><label for="rf-l-a">Look for</label><select id="rf-l-a" data-link="avenue">' + options(avenues, S.links.avenue) + '</select>'
      + '<label for="rf-l-r">in</label><select id="rf-l-r" data-link="region">' + options(regions, S.links.region, 'All of WA') + '</select></div>'
      + '<ul class="rf-links">' + findLinks(S.links.avenue, S.links.region).map(function (l) {
        return '<li><a class="rf-btn" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label) + '</a><span class="rf-sub">' + esc(l.hint) + '</span></li>';
      }).join('') + '</ul><p class="rf-hint rf-chrome">Found one? Save it from their website with the ' + btn('chrome', 'Chrome button', 'is-link') + '</p></section>';
  }

  function chromeDialog() {
    openDialog('Save contacts from Chrome', '<p>The Opal button sits beside the address bar. On a company’s website, press it to check the details it found, then save them here.</p>'
      + '<ol class="rf-steps"><li><a href="/api/referrals/chrome-button.zip" download>Download the Chrome button</a>, then open the download so it becomes a folder. Keep the folder: Chrome runs the button from it.</li>'
      + '<li>In Chrome, go to <b>chrome://extensions</b> and turn on <b>Developer mode</b> at the top right.</li><li>Press <b>Load unpacked</b> and choose the folder.</li>'
      + '<li>Press the puzzle piece beside the address bar and pin <b>Save to Opal</b>.</li></ol>'
      + '<p class="rf-hint">It reads a page only when you press it, saves only what you see in its window, and works while you are signed in to this portal in Chrome.</p>');
  }

  /** Everything found but not yet decided, on the same page as the list. */
  function waitingHtml() {
    var added = S.added ? '<div class="rf-next" role="status">' + esc(S.added) + '</div>' : '';
    if (!S.candidates || !S.candidates.length) return added;
    return added + '<details class="rf-card rf-waiting" data-keep="waitOpen"' + (S.waitOpen || !S.meta.contacts.active ? ' open' : '') + '><summary>' + S.candidateTotal + ' waiting for you to check</summary>' + reviewHtml() + '</details>';
  }

  /** A list with nobody in it needs a way to start, not filters. */
  function startHtml() {
    var can = S.meta.can;
    return waitingHtml() + (S.candidates && S.candidates.length ? '' : '<div class="rf-start"><h3>No contacts yet</h3><p>This is where you keep the support coordinators, plan managers, GPs and organisations who refer to Opal, or could.</p>'
      + (can.manage ? '' : '<p>Somebody who can edit the list needs to add the first contacts.</p>') + '</div>')
      + (can.manage ? fillHtml() : '') + linksHtml()
      + (S.meta.contacts.archived ? '<p>' + btn('show-archived', 'Open the trash (' + S.meta.contacts.archived + ')', 'is-link') + '</p>' : '');
  }

  function unfiltered() { return JSON.stringify(Object.assign({}, S.f, { basis: '' })) === JSON.stringify(Object.assign(freshFilters(), { basis: '' })); }

  function listHtml() {
    var f = S.f, m = S.meta;
    if (!m.contacts.active && unfiltered()) return startHtml();
    if (f.archived) return '<p>' + btn('clear', '← Back to the list', 'is-link') + '</p><h3>Trash</h3><p class="rf-hint">Nothing here is deleted. Put anybody back whenever you like.</p><div id="rf-results">' + resultsHtml() + '</div>';
    var views = Object.assign({ '': 'Everyone' }, m.views), regions = {};
    m.regions.forEach(function (x) { regions[x.key] = x.label; });
    var more = [f.ot, f.status, f.kind, f.due, f.view].filter(Boolean).length + (f.regions.length > 1 ? 1 : 0);
    return waitingHtml() + linksHtml() + '<div class="rf-filters">'
      + '<input type="search" id="rf-q" data-f="q" aria-label="Search people and organisations" placeholder="Search name, organisation, specialty…" value="' + esc(f.q) + '">'
      + '<select data-f="role" aria-label="Role">' + options(m.roleTypes, f.role, 'Any role') + '</select>'
      + '<select id="rf-area" data-area aria-label="Area">' + (f.regions.length > 1 ? '<option value="*" selected>' + f.regions.length + ' areas</option>' : '') + options(regions, f.regions.length === 1 ? f.regions[0] : '', 'Any area') + '</select>'
      + (unfiltered() ? '' : btn('clear', 'Clear', 'is-link')) + (m.contacts.archived ? btn('show-archived', 'Trash (' + m.contacts.archived + ')', 'is-link') : '') + '</div>'
      + '<details class="rf-more" data-keep="filtersOpen"' + (S.filtersOpen ? ' open' : '') + '><summary>More filters and map' + (more ? ' (' + more + ' on)' : '') + '</summary><div class="rf-filters">'
      + '<select data-f="view" aria-label="How they know Opal">' + options(views, f.view) + '</select>'
      + '<select data-f="ot" aria-label="In-house OT">' + options(m.otStatuses, f.ot, 'Any OT status') + '</select>'
      + '<select data-f="status" aria-label="Status">' + options(m.statuses, f.status, 'Any status') + '</select>'
      + '<select data-f="kind" aria-label="People or organisations">' + options({ person: 'People', organisation: 'Organisations' }, f.kind, 'People and organisations') + '</select>'
      + '<label class="rf-check"><input type="checkbox" data-f="due"' + (f.due ? ' checked' : '') + '> Action due</label></div>'
      + regionPanel() + '</details><div id="rf-results">' + resultsHtml() + '</div>';
  }

  function regionPanel() {
    var f = S.f, counts = (S.list && S.list.regionCounts) || {};
    var served = S.zones ? S.zones.zones.reduce(function (o, z) { o[z.region] = z.served; return o; }, {}) : null;
    var basis = f.basis === 'office' ? 'office' : 'coverage';
    var spots = Object.keys(MAP.spots).map(function (k) {
      var s = MAP.spots[k], on = f.regions.indexOf(k) >= 0;
      return '<g class="rf-spot' + (on ? ' is-on' : '') + '" role="checkbox" tabindex="0" aria-checked="' + on + '" data-act="region" data-v="' + k + '" aria-label="'
        + esc(regionLabel(k)) + ', ' + (counts[k] || 0) + ' by ' + basis + (served && served[k] ? ', Opal-served' : '') + '">'
        + '<circle class="rf-hit" cx="' + s[0] + '" cy="' + s[1] + '" r="17"/>'
        + (served && served[k] ? '<circle class="rf-served" cx="' + s[0] + '" cy="' + s[1] + '" r="15"/>' : '')
        + '<circle class="rf-dot" cx="' + s[0] + '" cy="' + s[1] + '" r="11"/>'
        + '<text class="rf-count" x="' + s[0] + '" y="' + (s[1] + 4) + '" text-anchor="middle">' + (counts[k] || 0) + '</text>'
        + '<text class="rf-name" x="' + (s[0] + s[3]) + '" y="' + (s[1] + s[4]) + '" text-anchor="' + s[2] + '">' + esc(regionLabel(k)) + '</text></g>';
    }).join('');
    return '<div class="rf-regions"><div class="rf-region-grid"><div><svg viewBox="0 0 600 440" class="rf-map" role="group" aria-label="Map of program regions. The same choices are in the list beside it.">'
      + '<polygon class="rf-land" points="' + MAP.outline + '"/><rect class="rf-inset" x="386" y="190" width="206" height="232" rx="12"/>'
      + '<text class="rf-inset-title" x="400" y="211">Perth and nearby</text><path class="rf-river" d="M398 259 C 425 250, 460 268, 505 257"/>'
      + '<line class="rf-lead" x1="60" y1="369" x2="386" y2="306"/><circle class="rf-perth" cx="60" cy="369" r="4"/>' + spots + '</svg>'
      + '<p class="rf-hint">A guide to choose from. It does not show boundaries.</p></div>'
      + '<div><fieldset class="rf-basis"><legend>Match on</legend>'
      + '<label><input type="radio" name="rf-basis" data-f="basis" value="coverage"' + (basis === 'coverage' ? ' checked' : '') + '> Areas they cover</label>'
      + '<label><input type="radio" name="rf-basis" data-f="basis" value="office"' + (basis === 'office' ? ' checked' : '') + '> Where their office is</label></fieldset>'
      + '<fieldset class="rf-region-list"><legend>Regions</legend>' + S.meta.regions.map(function (r) {
        return '<label><input type="checkbox" data-region="' + r.key + '"' + (f.regions.indexOf(r.key) >= 0 ? ' checked' : '') + '> ' + esc(r.label)
          + ' <span class="rf-n">' + (counts[r.key] || 0) + '</span>' + (served && served[r.key] ? '<span class="rf-chip rf-served-chip">Opal-served</span>' : '') + '</label>';
      }).join('') + '</fieldset>'
      + (zonesWarning(S.zones) ? '<p class="rf-warn" role="status">' + esc(zonesWarning(S.zones)) + '</p>' : '')
      + (S.meta.can.restricted ? (S.zones ? btn('zones-off', 'Hide Opal-served zones', 'is-link') : btn('zones-on', 'Show Opal-served zones (restricted)', 'is-link')) : '')
      + '</div></div></div>';
  }

  // ── Quick marks ────────────────────────────────────────────────────────────

  var STAR = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1L3.2 9.6l6.1-.8z"/></svg>';
  var BIN = '<svg viewBox="0 0 24 24" aria-hidden="true" class="rf-bin-svg"><g class="rf-lid"><path d="M4 6.5h16M9.5 6.5V4.2h5v2.3"/></g><path d="M6 8.5l1 11.3h10l1-11.3M10 11.5v5M14 11.5v5"/></svg>';
  var EMOJI = { called: '📞', emailed: '✉️', message_left: '💬', met: '☕', waiting: '⏳', keen: '🎉' };

  function tagHtml(p, k, press) {
    var on = p.tags.indexOf(k) >= 0, words = '<span class="rf-emoji" aria-hidden="true">' + (EMOJI[k] || '') + '</span>' + esc(S.meta.tags[k]);
    return press ? '<button type="button" class="rf-tag rf-tag-' + k + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-act="mark" data-v="' + p.id + '" data-mark="' + k + '">' + words + '</button>'
      : '<span class="rf-tag is-on rf-tag-' + k + '">' + words + '</span>';
  }

  /** The strip under each contact. Somebody who can only look sees the tags alone. */
  function marksHtml(p) {
    var can = S.meta.can.manage, open = S.tagging === p.id, keys = Object.keys(S.meta.tags);
    if (p.archived_at) return can ? '<div class="rf-marks">' + btn('restore', 'Put back', '', 'data-v="' + p.id + '" aria-label="Put ' + esc(p.name) + ' back"') + '</div>' : '';
    var tags = keys.filter(function (k) { return (can && open) || p.tags.indexOf(k) >= 0; }).map(function (k) { return tagHtml(p, k, can); }).join('');
    if (!can) return tags ? '<div class="rf-marks">' + tags + '</div>' : '';
    return '<div class="rf-marks">' + tags
      + '<button type="button" class="rf-tag rf-tag-add" data-act="tagging" data-v="' + p.id + '" aria-expanded="' + open + '" aria-label="' + (open ? 'Done tagging ' : 'Tag ') + esc(p.name) + '">' + (open ? 'Done' : '+ Tag') + '</button>'
      + '<span class="rf-marks-end"><button type="button" class="rf-quiet" data-act="mark" data-v="' + p.id + '" data-mark="not_relevant" aria-label="' + esc(p.name) + (p.not_relevant ? ' is relevant after all' : ' is not relevant') + '">' + (p.not_relevant ? 'Relevant after all' : 'Not relevant') + '</button>'
      + '<button type="button" class="rf-quiet rf-to-bin" data-act="archive" data-v="' + p.id + '" aria-label="Move ' + esc(p.name) + ' to the trash" title="Move to trash">' + BIN + '</button></span></div>';
  }

  function rowHtml(p) {
    var star = p.archived_at ? '' : S.meta.can.manage ? '<button type="button" class="rf-star" data-act="mark" data-v="' + p.id + '" data-mark="favourite" aria-pressed="' + p.favourite + '" aria-label="Favourite ' + esc(p.name) + '" title="' + (p.favourite ? 'Remove from favourites' : 'Keep at the top') + '">' + STAR + '</button>'
      : p.favourite ? '<span class="rf-star" role="img" aria-label="Favourite">' + STAR + '</span>' : '';
    return '<li data-row="' + p.id + '" class="' + (p.favourite ? 'is-fav' : '') + (p.not_relevant ? ' is-not' : '') + '">' + star + rowBody(p) + marksHtml(p) + '</li>';
  }

  function rowBody(p) {
      return '<button type="button" class="rf-row" data-act="open" data-v="' + p.id + '"><span class="rf-row-main"><strong>' + esc(p.name) + '</strong>'
        + '<span class="rf-sub">' + esc([S.meta.roleTypes[p.role_type], p.parent_name || p.affiliation, p.branch].filter(Boolean).join(' · ')) + '</span>'
        + (p.business_phone || p.business_email ? '<span class="rf-sub rf-reach">' + esc([p.business_phone, p.business_email].filter(Boolean).join(' · ')) + '</span>' : '')
        + '<span class="rf-sub">Covers: ' + esc(regionNames(p.coverage_regions)) + '</span></span>'
        + '<span class="rf-row-side">' + otChip(p.ot_status) + '<span class="rf-chip">' + esc(S.meta.statuses[p.status]) + '</span></span>'
        + '<span class="rf-row-next">' + (p.next_action ? '<b>' + esc(p.next_action) + '</b>' + (p.next_action_due ? ' by ' + fmtDate(p.next_action_due) : '') : 'No next action') + '</span>'
        + '<span class="rf-row-pri"><span class="rf-pri rf-pri-' + p.priority.band + '">' + ({ high: 'High', medium: 'Medium', low: 'Low', none: 'Paused' })[p.priority.band] + '</span>'
        + '<span class="rf-sub">' + esc(p.priority.reasons.slice(0, 2).join(', ')) + '</span></span></button>';
  }

  function resultsHtml() {
    if (!S.list) return '<div class="rf-empty">Loading…</div>';
    var L = S.list;
    if (!L.profiles.length && S.f.archived) return '<div class="rf-empty">The trash is empty.</div>';
    if (!L.profiles.length) {
      return '<div class="rf-empty">Nobody matches these filters.<br>' + btn('clear', 'Clear filters') + '</div>';
    }
    return '<p class="rf-hint">' + L.total + (L.total === 1 ? ' contact' : ' contacts') + (S.f.archived ? '' : ', favourites first, then highest priority') + '</p><ul class="rf-list">' + L.profiles.map(rowHtml).join('') + '</ul>' + (L.total > L.limit ? '<div class="rf-page">' + (L.offset ? btn('page', 'Previous', '', 'data-v="' + (L.offset - L.limit) + '"') : '')
      + (L.offset + L.limit < L.total ? btn('page', 'Next', '', 'data-v="' + (L.offset + L.limit) + '"') : '') + '</div>' : '');
  }

  var searchTimer;
  function refilter(delay) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async function () {
      var active = document.activeElement, key = active && (active.id || active.dataset && (active.dataset.region || active.dataset.v || active.dataset.f));
      var pos = active && active.id === 'rf-q' ? active.selectionStart : null, isMap = active && active.tagName === 'g';
      await load('list', loadList);
      // The whole panel is redrawn; put the keyboard back where it was.
      if (key && S.screen === 'list') {
        var sel = active.id ? '#' + active.id : isMap ? 'g[data-v="' + key + '"]' : active.dataset.region ? '[data-region="' + key + '"]'
          : active.dataset.f === 'basis' ? '[data-f="basis"]:checked' : active.dataset.f ? '[data-f="' + key + '"]' : '[data-act="' + active.dataset.act + '"][data-v="' + key + '"]';
        var el = root().querySelector(sel);
        if (el) { el.focus(); if (pos !== null && el.setSelectionRange) el.setSelectionRange(pos, pos); }
      }
      if (S.list) say(S.list.total + ' contacts');
    }, delay || 0);
  }

  function toggleRegion(k) {
    var i = S.f.regions.indexOf(k);
    if (i >= 0) S.f.regions.splice(i, 1); else S.f.regions.push(k);
    S.f.offset = 0;
    refilter();
  }

  // ── Dialog ─────────────────────────────────────────────────────────────────

  function openDialog(title, html) {
    var d = byId('rf-dialog');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'rf-dialog'; d.className = 'rf-dialog';
      d.setAttribute('aria-labelledby', 'rf-dialog-title');
      document.body.appendChild(d);
      wire(d);
    }
    d.innerHTML = '<div class="rf-dialog-head"><h3 id="rf-dialog-title">' + esc(title) + '</h3>' + btn('close', 'Close', 'is-link') + '</div>'
      + '<div class="rf-err" role="alert" id="rf-dialog-err"></div>' + html;
    if (!d.open) d.showModal();
    d.scrollTop = 0;
  }
  function closeDialog() { var d = byId('rf-dialog'); if (d && d.open) d.close(); }
  function dialogError(m) { var e = byId('rf-dialog-err'); if (e) { e.textContent = m; e.scrollIntoView({ block: 'nearest' }); } }

  function evidenceHtml(list) {
    if (!list || !list.length) return '';
    var names = { name: 'Name', business_email: 'Email', business_phone: 'Phone', blurb: 'Notes', role_type: 'Role', coverage_regions: 'Coverage', office_regions: 'Office', ot_status: 'In-house OT', specialty: 'Specialty', branch: 'Branch' };
    return '<ul class="rf-evidence">' + list.map(function (e) {
      return '<li><b>' + esc(names[e.field] || e.field) + (e.region ? ', ' + esc(regionLabel(e.region)) : '') + '</b> “' + esc(e.quote) + '” '
        + link(e.url, 'source') + (e.method === 'ai' ? ' <span class="rf-chip">Read by AI</span>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function dl(pairs) {
    return '<dl class="rf-dl">' + pairs.filter(function (p) { return p[1]; }).map(function (p) { return '<dt>' + esc(p[0]) + '</dt><dd>' + p[1] + '</dd>'; }).join('') + '</dl>';
  }
  function dupHtml(list, act, id) {
    return list.map(function (d) {
      return '<li><b>' + esc(d.name) + '</b>' + (d.branch ? ' · ' + esc(d.branch) : '') + (d.archived ? ' (in the trash)' : '') + ' <span class="rf-sub">' + esc(d.reasons.join(', ')) + '</span> '
        + (act && !d.archived ? btn(act, 'This is them', 'is-link', 'data-v="' + esc(d.id) + '" data-id="' + esc(id) + '"') : btn('open', 'Open', 'is-link', 'data-v="' + esc(d.id) + '"')) + '</li>';
    }).join('');
  }

  async function openProfile(id) {
    try {
      var d = S.detail = await api('/profiles/' + id), p = d.profile, can = S.meta.can.manage;
      openDialog(p.name,
        '<p class="rf-chips">' + p.views.map(function (v) { return '<span class="rf-chip">' + esc(S.meta.views[v]) + '</span>'; }).join('')
        + '<span class="rf-chip">' + esc(S.meta.statuses[p.status]) + '</span>' + (p.archived_at ? '<span class="rf-chip">In the trash</span>' : '') + (p.not_relevant ? '<span class="rf-chip">Not relevant</span>' : '')
        + p.tags.map(function (k) { return tagHtml(p, k); }).join('') + '</p>'
        + '<div class="rf-next"><b>Next action</b> ' + (p.next_action ? esc(p.next_action) + (p.next_action_due ? ', by ' + fmtDate(p.next_action_due) : '') : 'None set')
        + '<div class="rf-sub">Priority: ' + esc(p.priority.reasons.join(', ') || 'nothing pressing') + '</div></div>'
        + (p.blurb ? '<p>' + esc(p.blurb) + '</p>' : '')
        + dl([['Role', esc(S.meta.roleTypes[p.role_type])], ['Organisation', esc(p.parent_name || p.affiliation)], ['Branch', esc(p.branch)], ['Specialty', esc(p.specialty)],
          ['Email', reach('mailto:', p.business_email)], ['Phone', reach('tel:', p.business_phone)], ['Website', link(p.website)],
          ['Office', esc(regionNames(p.office_regions))], ['Covers', esc(regionNames(p.coverage_regions))],
          ['In-house OT', otChip(p.ot_status) + (p.ot_checked_on ? ' checked ' + fmtDate(p.ot_checked_on) : ' never checked')
            + (p.ot_evidence ? '<div class="rf-sub">“' + esc(p.ot_evidence) + '” ' + link(p.ot_source_url, 'source') + '</div>' : '')],
          ['Last verified', esc(fmtDate(p.last_verified_on) || 'Never')]])
        + '<p class="rf-lookup">Look them up: ' + lookupLinks(p).map(function (l) { return link(l.url, l.label); }).join(' · ') + '</p>'
        + (d.people.length ? '<h4>People</h4><ul class="rf-plain">' + d.people.map(function (x) { return '<li>' + btn('open', x.name, 'is-link', 'data-v="' + x.id + '"') + ' <span class="rf-sub">' + esc(S.meta.roleTypes[x.role_type]) + '</span></li>'; }).join('') + '</ul>' : '')
        + (d.duplicates.length ? '<h4>Possible duplicates</h4><p class="rf-hint">Compare them. If they are the same, keep one and put the other in the trash.</p><ul class="rf-plain">' + dupHtml(d.duplicates) + '</ul>' : '')
        + '<h4>Sources</h4><ul class="rf-plain">' + d.sources.map(function (s) {
          return '<li><b>' + esc(s.source_label) + '</b> ' + link(s.source_url, 'open') + '<div class="rf-sub">' + esc([S.meta.sourceQuality[s.source_quality],
            s.source_date ? 'dated ' + fmtDate(s.source_date) : 'no source date', 'collected ' + fmtDate(s.collected_at), s.verified_by_name && 'checked by ' + s.verified_by_name].filter(Boolean).join(' · ')) + '</div>' + evidenceHtml(s.evidence) + '</li>';
        }).join('') + '</ul>'
        + (can ? '<div class="rf-actions">' + btn('edit', 'Edit', 'is-primary') + btn(p.archived_at ? 'restore' : 'archive', p.archived_at ? 'Put back' : 'Move to trash', '', 'data-v="' + p.id + '"')
          + (p.archived_at && S.meta.can.restricted ? btn('erase', 'Delete for good', 'is-link', 'data-v="' + p.id + '"') : '') + '</div>' : ''));
    } catch (e) { toast('Could not open that profile', e.message, 'warn'); }
  }

  // ── Form ───────────────────────────────────────────────────────────────────

  function field(name, label, value, type, hint) {
    var id = 'rf-f-' + name;
    return '<div class="rf-field"><label for="' + id + '">' + esc(label) + '</label>'
      + (type === 'area' ? '<textarea id="' + id + '" name="' + name + '" rows="3">' + esc(value) + '</textarea>'
        : '<input id="' + id + '" name="' + name + '" type="' + (type || 'text') + '" value="' + esc(value) + '">')
      + (hint ? '<div class="rf-hint">' + esc(hint) + '</div>' : '') + '</div>';
  }
  function select(name, label, map, value, blank) {
    return '<div class="rf-field"><label for="rf-f-' + name + '">' + esc(label) + '</label><select id="rf-f-' + name + '" name="' + name + '">' + options(map, value, blank) + '</select></div>';
  }
  function checks(name, legend, items, chosen) {
    return '<fieldset class="rf-field rf-checks"><legend>' + esc(legend) + '</legend>' + items.map(function (r) {
      return '<label><input type="checkbox" name="' + name + '" value="' + r.key + '"' + ((chosen || []).indexOf(r.key) >= 0 ? ' checked' : '') + '> ' + esc(r.label) + '</label>';
    }).join('') + '</fieldset>';
  }

  async function profileForm(p, mode, candidate, contentHash) {
    var orgs = {};
    try { (await api('/profiles?kind=organisation&sort=name')).profiles.forEach(function (o) { orgs[o.id] = o.name + (o.branch ? ' · ' + o.branch : ''); }); } catch (e) { /* the field stays optional */ }
    if (p.parent_id && !orgs[p.parent_id]) orgs[p.parent_id] = p.parent_name || 'Current organisation';
    var regions = S.meta.regions.filter(function (r) { return r.key !== 'unmapped'; });
    S.form = { mode: mode, profile: p, candidate: candidate || null, contentHash: contentHash };
    openDialog(mode === 'edit' ? 'Edit ' + p.name : mode === 'accept' ? 'Check and accept' : 'Add a contact',
      '<form id="rf-form" novalidate><p class="rf-hint">Business details only. Do not enter anything about a participant or their family.</p>'
      + select('kind', 'This is', { person: 'A person', organisation: 'An organisation' }, p.kind || 'person')
      + field('name', 'Name', p.name)
      + select('role_type', 'Role', S.meta.roleTypes, p.role_type || 'other')
      + select('parent_id', 'Works for', orgs, p.parent_id, 'Not linked')
      + field('affiliation', 'Organisation name, if not in the list', p.affiliation)
      + field('branch', 'Branch', p.branch)
      + checks('views', 'Show in', Object.keys(S.meta.views).map(function (k) { return { key: k, label: S.meta.views[k] }; }), p.views || ['prospect'])
      + field('business_email', 'Business email', p.business_email, 'email') + field('business_phone', 'Business phone', p.business_phone, 'tel') + field('website', 'Website', p.website, 'url')
      + field('specialty', 'Specialty', p.specialty) + field('blurb', 'Notes', p.blurb, 'area')
      + checks('office_regions', 'Office is in', regions, p.office_regions) + checks('coverage_regions', 'Areas they cover', regions, p.coverage_regions)
      + '<p class="rf-hint">Leave a set blank if it is unknown. An office in a region does not mean they cover it.</p>'
      + select('ot_status', 'In-house OT', S.meta.otStatuses, p.ot_status || 'unknown')
      + field('ot_evidence', 'What the source said about OT', p.ot_evidence, 'area', 'Needed unless the status is Unknown. No mention of OT is not evidence of no OT.')
      + field('ot_source_url', 'OT source link', p.ot_source_url, 'url') + field('ot_checked_on', 'OT checked on', p.ot_checked_on, 'date')
      + select('status', 'Status', S.meta.statuses, p.status || 'new') + field('next_action', 'Next action', p.next_action) + field('next_action_due', 'Next action due', p.next_action_due, 'date')
      + (mode === 'accept' ? '<label class="rf-check"><input type="checkbox" name="verified"> I have checked these details against the source</label>'
        : field('last_verified_on', 'Last verified on', p.last_verified_on, 'date'))
      + (mode === 'add' ? field('source_label', 'Where did this come from?', '') + field('source_url', 'Source link', '', 'url') + field('source_date', 'Source date', '', 'date') : '')
      + '<div id="rf-dups"></div><div class="rf-actions"><button type="submit" class="rf-btn is-primary">' + (mode === 'accept' ? 'Accept' : 'Save') + '</button></div></form>');
  }

  async function submitForm(form, confirmDistinct) {
    var fd = new FormData(form), body = {};
    form.querySelectorAll('input[name],select[name],textarea[name]').forEach(function (el) {
      if (el.type === 'checkbox') return;
      body[el.name] = fd.get(el.name) || null;
    });
    ['views', 'office_regions', 'coverage_regions'].forEach(function (k) { body[k] = fd.getAll(k); });
    if (body.kind !== 'person') body.parent_id = null;
    var f = S.form, saved;
    try {
      if (f.mode === 'edit') saved = (await api('/profiles/' + f.profile.id, { method: 'PATCH', body: Object.assign(body, { version: f.profile.version }) })).profile.id;
      else if (f.mode === 'add') saved = (await api('/profiles', { method: 'POST', body: Object.assign(body, { confirmDistinct: !!confirmDistinct }) })).profile.id;
      else saved = (await api('/candidates/' + f.candidate + '/accept', { method: 'POST', body: { verified: !!fd.get('verified'), contentHash: f.contentHash, fields: body, confirmDistinct: !!confirmDistinct } })).profileId;
    } catch (e) {
      if (e.data && e.data.duplicates) {
        byId('rf-dups').innerHTML = '<div class="rf-warn" role="alert"><b>' + esc(e.message) + '</b><ul class="rf-plain">' + dupHtml(e.data.duplicates, f.mode === 'accept' ? 'link' : null, f.candidate) + '</ul>'
          + btn('distinct', 'They are different, save anyway') + '</div>';
        byId('rf-dups').scrollIntoView({ block: 'nearest' });
        return;
      }
      dialogError(e.message);
      await reloadIfChanged(e);
      var bad = e.data && e.data.errors && e.data.errors[0] && form.querySelector('[name="' + e.data.errors[0].field + '"]');
      if (bad) bad.focus();
      return;
    }
    toast('Saved');
    await afterChange();
    if (f.mode === 'accept') closeDialog(); else openProfile(saved);
  }

  async function afterChange() {
    try { await refreshMeta(); } catch (e) { /* the list below reports a real failure */ }
    render();
    await load(S.screen, LOADERS[S.screen]);
  }

  // ── Review ─────────────────────────────────────────────────────────────────

  function reviewHtml() {
    var quick = S.candidates.filter(function (c) { return c.together; }), single = S.candidates.filter(function (c) { return !c.together; });
    return '<p class="rf-hint">Nothing here is in the list until you accept it. Rejecting removes the details.</p>'
      + (queueNotice(S.candidates.length, S.candidateTotal) ? '<p class="rf-warn" role="status">' + esc(queueNotice(S.candidates.length, S.candidateTotal)) + '</p>' : '') + quickHtml(quick)
      + (quick.length && single.length ? '<h3>Check one at a time</h3><p class="rf-hint">These may already be in the list, or need their source looked at first.</p>' : '') + single.map(function (c) {
      var p = c.proposed;
      return '<article class="rf-card"><h3>' + esc(p.name) + '</h3><p class="rf-chips">' + (c.origin === 'splose' ? '<span class="rf-chip">Restricted: Splose</span>' : c.origin === 'waitlist' ? '<span class="rf-chip">From the waitlist</span>' : c.origin === 'payer_directory' ? '<span class="rf-chip">From Invoicing</span>' : '')
        + '<span class="rf-chip">' + esc(S.meta.roleTypes[p.role_type] || 'Role not known') + '</span>' + otChip(p.ot_status || 'unknown') + '</p>'
        + dl([['Organisation', esc(p.affiliation)], ['Specialty', esc(p.specialty)], ['Email', esc(p.business_email)], ['Phone', esc(p.business_phone)], ['Website', link(p.website)],
          ['Office', esc(regionNames(p.office_regions))], ['Covers', esc(regionNames(p.coverage_regions))],
          ['Source', esc(c.source_label) + ' ' + link(c.source_url, 'open') + '<div class="rf-sub">' + esc([S.meta.sourceQuality[c.source_quality], c.source_date ? 'dated ' + fmtDate(c.source_date) : 'no source date', 'collected ' + fmtDate(c.collected_at)].join(' · ')) + '</div>']])
        + (p.notes && p.notes.length ? '<ul class="rf-notes">' + p.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '')
        + (c.evidence.length ? '<details><summary>Evidence (' + c.evidence.length + ')</summary>' + evidenceHtml(c.evidence) + '</details>' : '')
        + (c.duplicates.length ? '<div class="rf-warn"><b>May already be in the program</b><ul class="rf-plain">' + dupHtml(c.duplicates, 'link', c.id) + '</ul></div>' : '')
        + '<div class="rf-actions">' + btn('check', 'Check and accept', 'is-primary', 'data-v="' + c.id + '"') + btn('reject', 'Reject', '', 'data-v="' + c.id + '"') + '</div></article>';
    }).join('');
  }

  function tickedNow() { return (S.candidates || []).filter(function (c) { return c.together && S.ticked[c.id] === c.content_hash; }); }

  /** Business contacts from a list or a practice system: look down them, tick, add together. */
  function quickHtml(list) {
    if (!list.length) return '';
    var n = tickedNow().length, notes = list.reduce(function (a, c) { return a.concat(c.proposed.notes || []); }, []).filter(function (x, i, a) { return a.indexOf(x) === i; });
    return '<section class="rf-card"><h3>Tick the ones to add</h3><p class="rf-hint">Leave out anybody who is a client or a client’s family.' + notes.map(function (x) { return ' ' + esc(x); }).join('') + '</p>'
      + '<label class="rf-check"><input type="checkbox" id="rf-tick-all"' + (n === list.length ? ' checked' : '') + '> <span>Tick all ' + list.length + '</span></label><ul class="rf-list rf-quick">'
      + list.map(function (c) {
        var p = c.proposed;
        return '<li><label><input type="checkbox" data-tick="' + esc(c.id) + '"' + (S.ticked[c.id] === c.content_hash ? ' checked' : '') + '><span><strong>' + esc(p.name) + '</strong><span class="rf-sub">'
          + esc([S.meta.roleTypes[p.role_type], p.affiliation, p.branch].filter(Boolean).join(' · ')) + '</span></span></label><span class="rf-sub rf-reach">' + esc([p.business_phone, p.business_email].filter(Boolean).join(' · ') || 'No phone or email')
          + '</span><span class="rf-sub">' + esc(c.source_label) + '</span><span>' + btn('check', 'Open', 'is-link', 'data-v="' + c.id + '" aria-label="Open ' + esc(p.name) + '"') + ' ' + btn('reject', 'Reject', 'is-link', 'data-v="' + c.id + '" aria-label="Reject ' + esc(p.name) + '"') + '</span></li>';
      }).join('') + '</ul><div class="rf-actions">' + btn('add-ticked', addLabel(n), 'is-primary', n ? '' : 'disabled') + '</div></section>';
  }
  function addLabel(n) { return n ? 'Add ' + n + (n === 1 ? ' contact' : ' contacts') : 'Add contacts'; }

  /** Only the counts change, so the keyboard stays on the box just ticked. */
  function showTicks() {
    var n = tickedNow().length, b = root().querySelector('[data-act="add-ticked"]'), boxes = root().querySelectorAll('[data-tick]');
    b.textContent = addLabel(n); b.disabled = !n;
    byId('rf-tick-all').checked = n === boxes.length;
    boxes.forEach(function (x) { x.checked = !!S.ticked[x.dataset.tick]; });
  }

  function linkDialog(profileId, candidateId) {
    var c = (S.candidates || []).find(function (x) { return x.id === candidateId; });
    if (!c) return;
    var labels = { name: 'Name', role_type: 'Role', affiliation: 'Organisation name', branch: 'Branch', specialty: 'Specialty', blurb: 'Notes', business_email: 'Email', business_phone: 'Phone', website: 'Website', office_regions: 'Office', coverage_regions: 'Coverage', ot_status: 'In-house OT' };
    openDialog('Add this source to an existing profile', '<form id="rf-link" data-p="' + esc(profileId) + '" data-c="' + esc(candidateId) + '" data-h="' + esc(c.content_hash) + '">'
      + '<p>The source is attached and the profile keeps its current details. Tick anything you want to replace.</p><fieldset class="rf-field rf-checks"><legend>Replace with the new value</legend>'
      + Object.keys(labels).filter(function (k) { return k in c.proposed; }).map(function (k) {
        var v = c.proposed[k];
        var shown = Array.isArray(v) ? regionNames(v) : k === 'role_type' ? S.meta.roleTypes[v] : k === 'ot_status' ? S.meta.otStatuses[v] : v;
        return '<label><input type="checkbox" name="apply" value="' + k + '"> ' + esc(labels[k]) + ': ' + esc(String(shown).slice(0, 120)) + '</label>';
      }).join('') + '</fieldset><label class="rf-check"><input type="checkbox" name="verified"> I have checked these details against the source</label>'
      + '<div class="rf-actions"><button type="submit" class="rf-btn is-primary">Attach source</button></div></form>');
  }

  // ── Discover ───────────────────────────────────────────────────────────────

  async function loadRuns() {
    var before = S.runs && S.runs.runs[0];
    S.runs = await api('/discovery/runs');
    clearTimeout(S.poll);
    var now = S.runs.runs[0];
    if (now && now.status === 'running') {
      S.poll = setTimeout(function () { if (S.screen === 'discover' && root() && root().offsetParent) load('discover', loadRuns); }, 4000);
    } else if (before && before.status === 'running') { await refreshMeta(); render(); say('Discovery finished'); }
  }

  function saveBrief() {
    var f = byId('rf-brief');
    if (!f) return;
    var fd = new FormData(f);
    S.brief = { regions: fd.getAll('regions'), avenue: fd.get('avenue'), websites: fd.get('websites') || '', ok: !!fd.get('ok') };
  }

  function discoverHtml() {
    if (!S.runs) return '<div class="rf-empty">Loading…</div>';
    var b = S.brief || { regions: S.f.regions, avenue: '', websites: '', ok: false };
    var avenues = {}; S.meta.avenues.forEach(function (a) { avenues[a.key] = a.label; });
    var canSearch = S.runs.capabilities.some(function (c) { return c.key === 'places_search' && c.available; });
    var busy = S.runs.runs[0] && S.runs.runs[0].status === 'running';
    var html = '<div class="rf-two"><form id="rf-brief" class="rf-card"><h3>Look for new avenues</h3>'
      + '<p class="rf-hint">Reads public websites only. Finds wait for you to check, and nobody is contacted.</p>'
      + select('avenue', 'Looking for', avenues, b.avenue)
      + checks('regions', 'In (up to ' + S.meta.limits.regions + ')', S.meta.regions.filter(function (r) { return r.key !== 'unmapped'; }), b.regions)
      + '<div class="rf-field"><label for="rf-sites">Websites to read, one per line' + (canSearch ? ' (optional)' : '') + '</label><textarea id="rf-sites" name="websites" rows="4"' + (canSearch ? '' : ' aria-describedby="rf-sites-why"') + '>' + esc(b.websites) + '</textarea>'
      + (canSearch ? '' : '<p class="rf-hint" id="rf-sites-why">Add at least one. Searching for new websites is not set up here, so this only reads the ones you list.</p>') + '</div>'
      + '<label class="rf-check"><input type="checkbox" name="ok"' + (b.ok ? ' checked' : '') + '> These are organisations’ own public pages, and we may read them</label>'
      + '<div class="rf-err" role="alert" id="rf-brief-err"></div><div class="rf-actions"><button type="submit" class="rf-btn is-primary"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Discovery is running…' : 'Start discovery') + '</button></div></form>'
      + '<section class="rf-card"><h3>What works here</h3><ul class="rf-plain">' + S.runs.capabilities.map(function (c) {
        return '<li><b>' + esc(c.label) + '</b> <span class="rf-chip ' + (c.available ? 'rf-yes' : 'rf-no') + '">' + (c.available ? 'Ready' : 'Not available') + '</span>' + (c.needs ? '<div class="rf-sub">' + esc(c.needs) + '</div>' : '') + '</li>';
      }).join('') + '</ul></section></div>';
    if (S.runs.runs.length) html += '<h3>Recent runs</h3>' + S.runs.runs.map(runHtml).join('');
    return html;
  }

  var WHY = { robots_disallowed: 'the site asks not to be read automatically', not_a_public_address: 'not a public website', address_not_found: 'address not found', timed_out: 'took too long',
    same_website: 'the same website as another address in this run', could_not_save: 'read, but could not be saved', not_their_own_site: 'a directory or social site', page_too_large: 'page too large', not_a_web_page: 'not a web page', connection_failed: 'could not connect', too_many_redirects: 'too many redirects' };
  function runHtml(r) {
    var x = r.report || {}, lines = [];
    if (r.status === 'completed') {
      lines.push(x.sitesRead + ' websites read, ' + x.queued + ' waiting for you to check' + (x.updated ? ', ' + x.updated + ' updated' : '') + (x.alreadySeen ? ', ' + x.alreadySeen + ' already seen' : '') + '.');
      if (searchLine(x.search)) lines.push(searchLine(x.search));
      if (x.ai && x.ai.status !== 'ok') lines.push('AI reading was not used: ' + (x.ai.reason || ''));
      if (x.limitReached) lines.push('More websites were found than one run reads. Narrow the brief to see the rest.');
      (x.skipped || []).forEach(function (s) { lines.push('Skipped ' + (s.site || 'a website found by Google Places') + ': ' + (WHY[s.reason] || String(s.reason).replace(/_/g, ' ')) + '.'); });
    } else lines.push(r.status === 'running' ? 'Running…' : 'This run did not finish. Start it again.');
    var a = S.meta.avenues.find(function (v) { return v.key === r.brief.avenue; });
    return '<article class="rf-card"><b>' + esc((a ? a.label : '') + ' in ' + regionNames(r.brief.regions)) + '</b> <span class="rf-sub">' + fmtDate(r.started_at) + '</span><ul class="rf-notes">'
      + lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul></article>';
  }

  // ── Import ─────────────────────────────────────────────────────────────────

  function waitlistHtml() {
    var r = S.waitlistResult;
    var why = { noReferrer: 'no referrer recorded', noOrganisation: 'no organisation, so may be family', sameAsClient: 'referrer and client are the same person',
      sameSurname: 'referrer and client share a surname', family: 'referrer is described as family or a carer', clientUnknown: 'no full client name to check against, so may be family', unusable: 'details could not be used' };
    return '<div class="rf-card"><h3>Referrers on the waitlist</h3><p>Send the people and organisations named as referrers on the Waitlist to be checked. Clients stay on the Waitlist, and nothing there changes.</p>'
      + '<div class="rf-err" role="alert" id="rf-wl-err"></div>' + btn('waitlist-read', 'Read the waitlist')
      + (r ? '<p role="status"><b>' + r.queued + ' waiting for you to check.</b> ' + (r.alreadySeen ? r.alreadySeen + ' already seen. ' : '')
        + Object.keys(why).filter(function (k) { return r.left[k]; }).map(function (k) { return r.left[k] + ' left out: ' + why[k] + '.'; }).map(esc).join(' ') + '</p>' : '') + '</div>';
  }

  function importHtml() {
    var i = S.imp || (S.imp = { kind: 'waitlist', table: null, map: [], label: '', date: '' });
    var html = (S.meta.integrations.waitlist.available ? waitlistHtml() : '') + '<div class="rf-card"><h3>Import a list of business contacts</h3>'
      + select('imp_kind', 'This list is', { waitlist: 'Coordinators and referrers who reached out, from somewhere else', list: 'Another list of organisations or contacts' }, i.kind)
      + '<div class="rf-field"><label for="rf-file">CSV file</label><input type="file" id="rf-file" accept=".csv,.tsv,.txt,text/csv"></div>'
      + '<p class="rf-hint">The file is read in your browser. Only the columns you keep are sent.</p>';
    if (i.table) {
      html += '<form id="rf-import"><table class="rf-table"><caption>Choose what each column is</caption><thead><tr><th scope="col">Column</th><th scope="col">Use as</th></tr></thead><tbody>'
        + i.table[0].map(function (h, n) {
          return '<tr><td>' + esc(h || 'Column ' + (n + 1)) + '</td><td><select data-col="' + n + '" aria-label="Use ' + esc(h || 'column ' + (n + 1)) + ' as">' + options(IMPORT_LABELS, i.map[n], 'Leave out') + '</select></td></tr>';
        }).join('') + '</tbody></table>'
        + '<p class="rf-hint">Business role is required. Rows for participants, family members, or with no role are left out.</p>'
        + field('source_label', 'Where did this list come from?', i.label) + field('source_date', 'Date of the list', i.date, 'date')
        + '<div class="rf-err" role="alert" id="rf-imp-err"></div><div class="rf-actions"><button type="submit" class="rf-btn is-primary">Send ' + (i.table.length - 1) + ' rows to be checked</button></div></form>';
    }
    if (i.result) {
      var why = { private_person: 'participant or family member', no_business_role: 'no business role', no_name: 'no name' };
      html += '<div class="rf-next" role="status"><b>' + i.result.queued + ' waiting for you to check.</b> ' + (i.result.alreadySeen ? i.result.alreadySeen + ' already seen. ' : '')
        + Object.keys(i.result.skipped).map(function (k) { return i.result.skipped[k] + ' left out: ' + (why[k] || 'invalid ' + k.replace('invalid_', '').replace(/_/g, ' ')) + '.'; }).map(esc).join(' ') + '</div>';
    }
    return html + '</div>';
  }

  // ── Restricted ─────────────────────────────────────────────────────────────

  function restrictedHtml() {
    var z = S.zones, g = S.signals, tri = function (v, yes, no) { return v === true ? yes : v === false ? no : 'Not known: Splose was not read in full'; };
    var html = '<p class="rf-hint">Owner only. Worked out from Splose when you ask, and not saved. Discovery never sees any of it.'
      + (S.meta.integrations.splose.configured ? '' : ' <b>Splose is not connected on this environment.</b>') + '</p><div class="rf-err" role="alert" id="rf-res-err"></div>'
      + '<section class="rf-card"><h3>Existing relationships</h3><p>Bring plan managers, referrers, GPs and specialists from Splose in for you to check. Other contacts stay in Splose, because they may be family.</p>'
      + btn('splose-read', 'Read Splose contacts') + (S.sploseResult ? '<p role="status">' + S.sploseResult.queued + ' waiting for you to check, ' + S.sploseResult.updated + ' updated, ' + S.sploseResult.alreadySeen + ' already seen, ' + S.sploseResult.withheld + ' left in Splose.'
        + (S.sploseResult.complete ? '' : ' Splose returned only part of the list.') + '</p>' : '') + '</section>'
      + '<section class="rf-card"><h3>Relationship check</h3><p>Shows which accepted Splose contacts are on an open case now, and suggests where a look at Dormant Cases may help.</p>' + btn('signals', 'Check now');
    if (g) {
      html += g.profiles.length ? '<table class="rf-table"><thead><tr><th scope="col">Contact</th><th scope="col">Open case in Splose</th><th scope="col">Staff review</th></tr></thead><tbody>' + g.profiles.map(function (p) {
        return '<tr><td>' + btn('open', p.name, 'is-link', 'data-v="' + p.id + '"') + '</td><td>' + tri(p.openCase, 'Yes', 'None found') + '</td><td>' + tri(p.reviewPrompt, 'Consider reviewing Dormant Cases', 'No prompt') + '</td></tr>';
      }).join('') + '</tbody></table><p class="rf-hint">A prompt means a client on one of their open cases has had no appointment in ' + g.thresholdDays + ' days and has none booked. It does not say why, or that this contact has changed. Splose does not record what role the contact plays.</p>'
        : '<p>No accepted profile has come from Splose yet.</p>';
    }
    html += '</section><section class="rf-card"><h3>Opal-served zones</h3><p>Where current clients live, by region. This is separate from the areas a contact covers.</p>' + btn('zones-load', z ? 'Refresh' : 'Show zones');
    if (z) {
      var regions = {}; S.meta.regions.forEach(function (r) { if (r.key !== 'unmapped') regions[r.key] = r.label; });
      html += (z.complete ? '' : '<p class="rf-warn">Splose returned only part of the client list, so this is incomplete.</p>')
        + '<table class="rf-table"><thead><tr><th scope="col">Region</th><th scope="col">Clients</th></tr></thead><tbody>' + z.zones.map(function (r) { return '<tr><td>' + esc(regionLabel(r.region)) + '</td><td>' + esc(r.clients) + '</td></tr>'; }).join('')
        + '<tr><td>Unknown / unmapped</td><td>' + esc(z.unmapped.clients) + '</td></tr></tbody></table>'
        + (z.unmapped.localities.length ? '<h4>Localities to place</h4><p class="rf-hint">Only the named towns are placed for you. Say where the rest belong.</p>' : '')
        + z.unmapped.localities.map(function (l) { return { locality: l, region: '' }; }).concat(z.assigned).map(function (l) {
          return '<label class="rf-loc"><span>' + esc(l.locality) + '</span><select data-loc="' + esc(l.locality) + '">' + options(regions, l.region, 'Unmapped') + '</select></label>';
        }).join('');
    }
    return html + '</section>';
  }

  async function restricted(fn) {
    var err = byId('rf-res-err');
    if (err) err.textContent = '';
    say('Reading Splose');
    try { await fn(); renderBody(); say('Done'); } catch (e) { err = byId('rf-res-err'); if (err) err.textContent = e.message; else toast('Could not read Splose', e.message, 'warn'); }
  }

  // ── Access ─────────────────────────────────────────────────────────────────

  function accessHtml() {
    var a = S.access;
    if (!a) return '<div class="rf-empty">Loading…</div>';
    return '<div class="rf-card"><h3>Who can use this page</h3><p class="rf-hint">You always can. Administrators can only if you say so. Splose checks stay with you.</p>'
      + (a.users.length ? a.users.map(function (u) {
        if (!u.delegable) {
          return '<div class="rf-warn"><b>' + esc(u.name || u.email) + '</b> is no longer an administrator, so this access does not work. ' + btn('revoke', 'Remove it', 'is-link', 'data-v="' + esc(u.id) + '"') + '</div>';
        }
        return '<fieldset class="rf-field rf-checks" data-user="' + esc(u.id) + '"><legend>' + esc(u.name || u.email) + '</legend>' + a.available.map(function (p) {
          return '<label><input type="checkbox" value="' + esc(p) + '"' + (u.granted.indexOf(p) >= 0 ? ' checked' : '') + '> ' + esc(a.labels[p]) + '</label>';
        }).join('') + btn('grant', 'Save', '', 'data-v="' + esc(u.id) + '"') + '</fieldset>';
      }).join('') : '<p>There are no administrator accounts.</p>') + '</div>';
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  var ACTIONS = {
    retry: function () { S.error = null; if (S.meta) go(S.screen); else open(); },
    screen: function (v) { S.added = ''; go(v); },
    view: function (v) { S.f.view = v; S.f.offset = 0; refilter(); },
    region: toggleRegion,
    fill: fillList,
    chrome: chromeDialog,
    'show-archived': function () { S.f = freshFilters(); S.f.archived = '1'; refilter(); },
    mark: mark,
    tagging: function (v) { var was = S.tagging; S.tagging = was === v ? null : v; if (was && was !== v) redrawRow(was); redrawRow(v, '[data-act=tagging]'); },
    'add-ticked': async function (v, el) {
      el.disabled = true;
      try {
        S.added = addedLine(await api('/candidates/accept-many', { method: 'POST', body: { verified: true, items: tickedNow().map(function (c) { return { id: c.id, contentHash: c.content_hash }; }) } }));
        S.ticked = {};
        await afterChange(); say(S.added);
        global.scrollTo({ top: 0 });
      } catch (e) { toast('Could not add them', e.message, 'warn'); el.disabled = false; }
    },
    clear: function () { S.f = freshFilters(); refilter(); },
    page: function (v) { S.f.offset = Number(v) || 0; refilter(); },
    open: openProfile,
    close: closeDialog,
    add: function () { profileForm({}, 'add'); },
    edit: function () { profileForm(S.detail.profile, 'edit'); },
    archive: trash,
    restore: putBack,
    distinct: function () { submitForm(byId('rf-form'), true); },
    check: function (v) { var c = S.candidates.find(function (x) { return x.id === v; }); if (c) profileForm(c.proposed, 'accept', c.id, c.content_hash); },
    link: function (v, el) { linkDialog(v, el.dataset.id); },
    reject: async function (v) {
      var c = S.candidates.find(function (x) { return x.id === v; });
      try { await api('/candidates/' + v + '/reject', { method: 'POST', body: { contentHash: c && c.content_hash } }); await afterChange(); say('Rejected'); } catch (e) {
        toast('Could not reject', e.message, 'warn');
        await reloadIfChanged(e);
      }
    },
    'zones-on': async function () { try { S.zones = await api('/restricted/zones'); renderBody(); } catch (e) { toast('Could not show zones', e.message, 'warn'); } },
    'zones-off': function () { S.zones = null; renderBody(); },
    'zones-load': function () { restricted(async function () { S.zones = await api('/restricted/zones'); }); },
    signals: function () { restricted(async function () { S.signals = await api('/restricted/signals'); }); },
    'waitlist-read': async function (v, el) {
      el.disabled = true;
      try { S.waitlistResult = await api('/waitlist-referrers', { method: 'POST' }); await refreshMeta(); render(); } catch (e) { byId('rf-wl-err').textContent = e.message; el.disabled = false; }
    },
    'splose-read': function () { restricted(async function () { S.sploseResult = await api('/restricted/splose-contacts', { method: 'POST' }); await refreshMeta(); render(); }); },
    revoke: async function (v) {
      try { await api('/permissions/' + v, { method: 'PUT', body: { permissions: [] } }); await load('access', LOADERS.access); } catch (e) { toast('Could not remove access', e.message, 'warn'); }
    },
    erase: async function (v) {
      if (!global.confirm('Delete this contact for good? The profile, its sources and its review record are removed. This cannot be undone.')) return;
      try { await api('/profiles/' + v, { method: 'DELETE' }); closeDialog(); await afterChange(); } catch (e) { dialogError(e.message); }
    },
    grant: async function (v) {
      var set = root().querySelector('[data-user="' + v + '"]');
      var list = Array.prototype.map.call(set.querySelectorAll('input:checked'), function (i) { return i.value; });
      try { await api('/permissions/' + v, { method: 'PUT', body: { permissions: list } }); toast('Access saved', 'It applies the next time they load the portal.'); } catch (e) { toast('Could not save access', e.message, 'warn'); }
    },
  };

  // ── Marks, trash and the movement that goes with them ──────────────────────

  function still() { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) || !document.body.animate; }
  /** Runs one movement and always comes back, even from a tab nobody is looking at. */
  function move(el, frames, opts) {
    if (still() || !el) return Promise.resolve();
    var a = el.animate(frames, opts);
    return Promise.race([a.finished.catch(function () {}), new Promise(function (ok) { setTimeout(ok, opts.duration + (opts.delay || 0) + 150); })]);
  }
  function rowEl(id) { return root().querySelector('[data-row="' + id + '"]'); }
  function rowOf(id) { return S.list && S.list.profiles.find(function (p) { return p.id === id; }); }
  function redrawRow(id, focus) {
    var li = rowEl(id), p = rowOf(id);
    if (!li || !p) return;
    li.outerHTML = rowHtml(p);
    var next = focus && rowEl(id).querySelector(focus);
    if (next) next.focus();
  }

  /** Gone from the list on screen at once, so it cannot flash back while the new one loads. */
  function dropRow(id) {
    if (!S.list || !rowOf(id)) return;
    S.list.profiles = S.list.profiles.filter(function (p) { return p.id !== id; });
    S.list.total -= 1;
  }

  /** Bits of colour from the thing just pressed. Decoration only. */
  function burst(from, bits) {
    if (still() || !from) return;
    var box = from.getBoundingClientRect();
    for (var i = 0; i < 9; i += 1) {
      var bit = document.createElement('span'), a = (i / 9) * Math.PI * 2, far = 26 + (i % 3) * 12;
      bit.className = 'rf-bit'; bit.setAttribute('aria-hidden', 'true'); bit.textContent = bits[i % bits.length];
      bit.style.left = box.left + box.width / 2 + 'px'; bit.style.top = box.top + box.height / 2 + 'px';
      document.body.appendChild(bit);
      move(bit, [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 1 },
        { transform: 'translate(calc(-50% + ' + Math.cos(a) * far + 'px), calc(-50% + ' + Math.sin(a) * far + 'px)) scale(1) rotate(' + i * 40 + 'deg)', opacity: 0 }], { duration: 650, easing: 'cubic-bezier(.2,.8,.3,1)' }).then(bit.remove.bind(bit));
    }
  }

  async function mark(id, el) {
    var key = el.dataset.mark, p = rowOf(id);
    if (!p || S.marking) return;
    var on = key === 'favourite' || key === 'not_relevant' ? !p[key] : p.tags.indexOf(key) < 0;
    S.marking = true;
    try {
      var r = await api('/profiles/' + id + '/mark', { method: 'POST', body: { mark: key, on: on } });
      Object.assign(p, r.profile);
      var pick = '[data-mark="' + key + '"]';
      redrawRow(id, pick);
      var li = rowEl(id), now = li && li.querySelector(pick);
      if (key === 'not_relevant') { if (on && li) li.classList.add('is-striking'); say(p.name + (on ? ' marked not relevant' : ' is relevant again')); }
      else if (key === 'favourite') { if (on) burst(now, ['★', '✦', '★']); await resort(id); say(p.name + (on ? ' is a favourite, at the top' : ' is no longer a favourite')); }
      else { if (on) { burst(now, [EMOJI[key], '✦', '•']); move(now, [{ transform: 'scale(.8)' }, { transform: 'scale(1.18) rotate(-3deg)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' }); } say(p.name + ': ' + S.meta.tags[key] + (on ? ' added' : ' removed')); }
    } catch (e) { toast('Could not change that', e.message, 'warn'); }
    S.marking = false;
  }

  /** The server's order again, with each row gliding from where it was. */
  async function resort(id) {
    var was = {}, seq = S.seq;
    root().querySelectorAll('[data-row]').forEach(function (li) { was[li.dataset.row] = li.getBoundingClientRect().top; });
    await loadList();
    var box = byId('rf-results');
    if (!box || seq !== S.seq) return;
    box.innerHTML = resultsHtml();
    root().querySelectorAll('[data-row]').forEach(function (li) {
      var by = was[li.dataset.row] - li.getBoundingClientRect().top;
      if (by && li.dataset.row === id) li.classList.add('is-rising');
      if (by) move(li, [{ transform: 'translateY(' + by + 'px)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    var star = rowEl(id) && rowEl(id).querySelector('.rf-star');
    if (star) star.focus({ preventScroll: true });
  }

  var binTimer;
  function showBin(open) {
    var bin = byId('rf-bin');
    if (!bin) {
      bin = document.createElement('div');
      bin.id = 'rf-bin'; bin.className = 'rf-bin';
      document.body.appendChild(bin); wire(bin);
    }
    clearTimeout(binTimer);
    bin.innerHTML = '<span class="rf-bin-can' + (open ? ' is-open' : '') + '">' + BIN + '</span><span id="rf-bin-text"></span>';
    return bin;
  }
  function hideBin() {
    clearTimeout(binTimer);
    var bin = byId('rf-bin');
    if (!bin) return;
    if (bin.contains(document.activeElement)) { var q = byId('rf-q'); if (q) q.focus({ preventScroll: true }); }
    bin.remove();
  }

  /** Crumple the row, throw it in the bin, close the lid. */
  async function throwAway(li, bin) {
    if (still() || !li) return;
    var from = li.getBoundingClientRect(), to = bin.querySelector('.rf-bin-can').getBoundingClientRect();
    var paper = document.createElement('ul');
    paper.className = 'rf-list rf-paper'; paper.setAttribute('aria-hidden', 'true'); paper.inert = true;
    paper.appendChild(li.cloneNode(true));
    paper.style.left = from.left + 'px'; paper.style.top = from.top + 'px'; paper.style.width = from.width + 'px';
    document.body.appendChild(paper);
    li.style.overflow = 'hidden'; li.style.visibility = 'hidden';
    move(li, [{ height: from.height + 'px' }, { height: 0 }], { duration: 380, delay: 120, easing: 'ease-in-out', fill: 'forwards' });
    var x = to.left + to.width / 2 - (from.left + from.width / 2), y = to.top + to.height / 2 - (from.top + from.height / 2);
    await move(paper, [
      { transform: 'none', borderRadius: '14px', offset: 0 },
      { transform: 'translateY(-10px) scale(.55,.9) rotate(-3deg)', borderRadius: '40px', offset: .28 },
      { transform: 'translate(' + x * .5 + 'px,' + (y * .35 - 60) + 'px) scale(.2,.5) rotate(120deg)', borderRadius: '50%', offset: .65 },
      { transform: 'translate(' + x + 'px,' + y + 'px) scale(.02,.06) rotate(320deg)', borderRadius: '50%', offset: 1 },
    ], { duration: 780, easing: 'cubic-bezier(.45,.05,.6,1)', fill: 'forwards' });
    paper.remove();
  }

  async function trash(id, el) {
    if (S.trashing) return;
    var p = rowOf(id) || (S.detail && S.detail.profile), li = rowEl(id), fromDialog = el && el.closest('#rf-dialog');
    S.trashing = true;
    try {
      await api('/profiles/' + id + '/archive', { method: 'POST' });
      if (fromDialog) closeDialog();
      var bin = showBin(true), can = bin.querySelector('.rf-bin-can');
      await throwAway(li, bin);
      can.classList.remove('is-open');
      move(can, [{ transform: 'none' }, { transform: 'translateY(3px) scale(1.12,.86)' }, { transform: 'rotate(-9deg)' }, { transform: 'rotate(7deg)' }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
      if (!still()) burst(can, ['•', '·', '✦']);
      byId('rf-bin-text').innerHTML = '<b>' + esc(p ? p.name : 'Contact') + '</b> is in the trash ' + btn('restore', 'Undo', 'is-link', 'data-v="' + id + '"');
      dropRow(id);
      await afterChange();
      var undo = bin.querySelector('button');
      if (undo) undo.focus({ preventScroll: true });
      say((p ? p.name : 'Contact') + ' moved to the trash. Undo is available.');
      binTimer = setTimeout(hideBin, 10000);
    } catch (e) { hideBin(); if (fromDialog) dialogError(e.message); else toast('Could not move it to the trash', e.message, 'warn'); }
    S.trashing = false;
  }

  async function putBack(id, el) {
    var li = rowEl(id), fromDialog = el && el.closest('#rf-dialog');
    try {
      await api('/profiles/' + id + '/restore', { method: 'POST' });
      if (fromDialog) closeDialog();
      if (li && S.f.archived) await move(li, [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-24px) scale(.97)', opacity: 0 }], { duration: 260, easing: 'ease-in' });
      hideBin();
      if (S.f.archived) dropRow(id);
      await afterChange();
      li = rowEl(id);
      if (li && !S.f.archived) {
        li.scrollIntoView({ block: 'nearest' });
        move(li, [{ transform: 'translateY(40px) scale(.6)', opacity: 0 }, { transform: 'translateY(-6px) scale(1.02)', opacity: 1, offset: .7 }, { transform: 'none', opacity: 1 }], { duration: 460, easing: 'ease-out' });
        li.querySelector('.rf-row').focus({ preventScroll: true });
      } else if (S.f.archived) toast('Back in the list');
      say('Back in the list');
    } catch (e) { if (fromDialog) dialogError(e.message); else toast('Could not put it back', e.message, 'warn'); }
  }

  function onClick(e) {
    var menu = root().querySelector('.rf-menu[open]');
    if (menu && !menu.contains(e.target)) menu.open = false;
    var el = e.target.closest('[data-act]');
    if (el && !el.disabled && ACTIONS[el.dataset.act]) ACTIONS[el.dataset.act](el.dataset.v, el);
  }

  function onChange(e) {
    var el = e.target;
    if (el.id === 'rf-tick-all' || el.dataset.tick) {
      (S.candidates || []).forEach(function (c) {
        if (!c.together || (el.dataset.tick && el.dataset.tick !== c.id)) return;
        if (el.checked) S.ticked[c.id] = c.content_hash; else delete S.ticked[c.id];
      });
      return showTicks();
    }
    if (el.dataset.link) {
      S.links[el.dataset.link] = el.value;
      root().querySelector('.rf-find').outerHTML = linksHtml();
      return byId(el.id).focus();
    }
    if (el.hasAttribute('data-area')) { if (el.value !== '*') { S.f.regions = el.value ? [el.value] : []; S.f.offset = 0; refilter(); } return undefined; }
    if (el.dataset.region) return toggleRegion(el.dataset.region);
    if (el.dataset.f && el.dataset.f !== 'q') { S.f[el.dataset.f] = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value; S.f.offset = 0; return refilter(); }
    if (el.closest('#rf-brief')) return saveBrief();
    if (el.dataset.loc) {
      return restricted(async function () {
        await api('/restricted/localities', { method: 'PUT', body: { locality: el.dataset.loc, region: el.value || null } });
        S.zones = await api('/restricted/zones');
      });
    }
    if (el.dataset.col) { S.imp.map[Number(el.dataset.col)] = el.value; return undefined; }
    if (el.name === 'imp_kind') {
      S.imp.kind = el.value;
      if (S.imp.table) S.imp.map = S.imp.table[0].map(function (h) { return guessColumn(h, el.value); });
      return renderBody();
    }
    if (el.id === 'rf-file' && el.files[0]) {
      return el.files[0].text().then(function (t) {
        var table = parseTable(t);
        if (table.length < 2) return toast('Nothing to import', 'The file needs a heading row and at least one row under it.', 'warn');
        S.imp.table = table; S.imp.result = null;
        S.imp.map = table[0].map(function (h) { return guessColumn(h, S.imp.kind); });
        return renderBody();
      });
    }
    return undefined;
  }

  async function onSubmit(e) {
    var form = e.target;
    if (!/^rf-/.test(form.id)) return;
    e.preventDefault();
    var button = form.querySelector('[type=submit]');
    button.disabled = true;
    try {
      if (form.id === 'rf-form') await submitForm(form, false);
      else if (form.id === 'rf-link') {
        var fd = new FormData(form);
        try {
          await api('/candidates/' + form.dataset.c + '/accept', { method: 'POST', body: { verified: !!fd.get('verified'), contentHash: form.dataset.h, linkToProfileId: form.dataset.p, applyFields: fd.getAll('apply') } });
          closeDialog(); await afterChange();
        } catch (x) { dialogError(x.message); await reloadIfChanged(x); }
      } else if (form.id === 'rf-brief') {
        saveBrief();
        try {
          await api('/discovery/runs', { method: 'POST', body: { regions: S.brief.regions, avenue: S.brief.avenue, websites: S.brief.websites.split(/\s+/).filter(Boolean), sourcesAuthorised: S.brief.ok } });
          await load('discover', loadRuns);
        } catch (x) { byId('rf-brief-err').textContent = x.message; }
      } else if (form.id === 'rf-import') {
        var data = new FormData(form);
        S.imp.label = data.get('source_label'); S.imp.date = data.get('source_date');
        if (S.imp.map.indexOf('role') < 0) { byId('rf-imp-err').textContent = 'Choose which column holds the business role.'; return; }
        try {
          S.imp.result = await api('/import', { method: 'POST', body: { kind: S.imp.kind, source_label: S.imp.label, source_date: S.imp.date, rows: mapRows(S.imp.table, S.imp.map) } });
          S.imp.table = null; await refreshMeta(); render();
        } catch (x) { byId('rf-imp-err').textContent = x.message; }
      }
    } finally { button.disabled = false; }
  }

  function wire(el) {
    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
    el.addEventListener('submit', onSubmit);
    el.addEventListener('input', function (e) { if (e.target.id === 'rf-q') { S.f.q = e.target.value; S.f.offset = 0; refilter(300); } });
    // "toggle" does not bubble. Keep the panel as it was left when it is redrawn.
    el.addEventListener('toggle', function (e) { if (e.target.dataset.keep) S[e.target.dataset.keep] = e.target.open; }, true);
    el.addEventListener('keydown', function (e) {
      var spot = e.target.closest && e.target.closest('.rf-spot');
      if (spot && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); toggleRegion(spot.dataset.v); }
    });
  }

  async function open() {
    var el = root();
    if (!el) return;
    if (!el.dataset.wired) { el.dataset.wired = '1'; wire(el); }
    try { await refreshMeta(); S.error = null; } catch (e) { S.meta = null; S.error = e.message; render(); return; }
    await go(S.screen);
  }

  global.Referrals = Object.assign({ open: open }, api_);
})(typeof window !== 'undefined' ? window : globalThis);
