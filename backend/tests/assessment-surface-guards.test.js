'use strict';

/**
 * THE ASSESSMENT SURFACE — frontend guards.
 *
 * Follows the repository's shell-parsing convention (frontend-stage3-guards,
 * whodas-frontend-guards, fca-frontend-helpers): the static assets are read and
 * asserted on structurally, since there is no DOM test harness.
 *
 * THE REGRESSION THIS FILE EXISTS FOR
 * Choosing a client for a WHODAS assessment and pressing "Complete
 * electronically" called openClientProfile(). That opens the client profile
 * DRAWER — appointment history, cancellation statistics, invoices and a "Book
 * appointment →" button — so the clinician was delivered into the appointment
 * experience instead of the assessment, and the assessment itself opened as a
 * panel inside it. Every test under "no assessment action opens an appointment
 * surface" is there to stop that returning.
 *
 * The rest guard what would be clinically dangerous to lose in a refactor: a
 * Back button that actually goes back, a form that is a page rather than a
 * dialog, state that is never signalled by colour alone, no invented clinical
 * meaning, XSS discipline, and a share action that cannot send.
 */

const fs = require('fs');
const path = require('path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
const JS = fs.readFileSync(path.join(FRONTEND, 'assessment.js'), 'utf8');
const CSS = fs.readFileSync(path.join(FRONTEND, 'assessment.css'), 'utf8');
const RH = fs.readFileSync(path.join(FRONTEND, 'resourcehub.js'), 'utf8');
const WHODAS = fs.readFileSync(path.join(FRONTEND, 'whodas.js'), 'utf8');
const SHELL = fs.readFileSync(path.join(FRONTEND, 'mockup_v3.html'), 'utf8');

/**
 * Comments state the rules this file enforces, so scanning them would flag the
 * prohibition itself as a violation. These scans look at code only.
 */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

/** Blank out every esc(...) argument so escaped values cannot read as raw. */
function stripEscArgs(src) {
  let out = '';
  for (let i = 0; i < src.length; i += 1) {
    if (src.startsWith('esc(', i)) {
      let depth = 1;
      let j = i + 4;
      for (; j < src.length && depth > 0; j += 1) {
        if (src[j] === '(') depth += 1;
        else if (src[j] === ')') depth -= 1;
      }
      out += 'esc(ESCAPED)';
      i = j - 1;
      continue;
    }
    out += src[i];
  }
  return out;
}

const CODE = stripComments(JS);
const SCANNABLE = stripEscArgs(CODE);
const RH_CODE = stripComments(RH);
const WHODAS_CODE = stripComments(WHODAS);

const { _helpers: helpers } = require(path.join(FRONTEND, 'assessment.js'));

// ── The regression ──────────────────────────────────────────────────────────

describe('no assessment action opens an appointment surface', () => {
  test('the assessment surface never calls the client profile drawer or the booking composer', () => {
    for (const forbidden of ['openClientProfile', 'quickBook', 'openBookingPanel', 'closeBookingPanel']) {
      expect(`${forbidden}:${CODE.includes(forbidden)}`).toBe(`${forbidden}:false`);
    }
  });

  test('choosing a client in the Assessments tab goes to the assessment page', () => {
    // The old pathway. If either call comes back, so does the defect.
    const assessSection = RH_CODE.slice(
      RH_CODE.indexOf('function assessPick'),
      RH_CODE.indexOf('function findInstrument'));
    expect(assessSection).not.toMatch(/openClientProfile|quickBook/);
    expect(assessSection).toMatch(/openAssessmentPage/);
    expect(RH_CODE).toMatch(/Assess\.openForClient/);
  });

  test('the Assessments tab no longer offers the drawer-based pathways at all', () => {
    expect(RH_CODE).not.toMatch(/function assessElectronic/);
    expect(RH_CODE).not.toMatch(/function assessDownload/);
    expect(RH_CODE).not.toMatch(/openClientProfile/);
  });

  test('WHODAS itself never opens an appointment surface', () => {
    for (const forbidden of ['openClientProfile', 'quickBook', 'openBookingPanel']) {
      // closeClientProfile is permitted and required: leaving the drawer for
      // the assessment page is the fix, not the defect.
      expect(`${forbidden}:${WHODAS_CODE.includes(forbidden)}`).toBe(`${forbidden}:false`);
    }
    expect(WHODAS_CODE).toMatch(/closeClientProfile/);
  });

  test('the client profile drawer summarises assessments and links out', () => {
    expect(WHODAS_CODE).toMatch(/function renderSummary/);
    expect(WHODAS_CODE).toMatch(/data-whodas="open-page"/);
    expect(SHELL).toMatch(/WHODAS\.mountSummary/);
  });
});

// ── A page, not a panel ─────────────────────────────────────────────────────

describe('the assessment is a page', () => {
  test('the shell loads the stylesheet, the module and the mount point', () => {
    expect(SHELL).toMatch(/<link rel="stylesheet" href="\/assessment\.css/);
    expect(SHELL).toMatch(/<script src="\/assessment\.js/);
    expect(SHELL).toMatch(/id="assessment-root"/);
  });

  test('the mount is a direct child of <body>, after every script', () => {
    // Inside a tab view it would sit under display:none whenever another tab is
    // active and would never paint.
    expect(SHELL.indexOf('id="assessment-root"')).toBeGreaterThan(SHELL.lastIndexOf('</script>'));
  });

  test('it is never rendered as a dialog', () => {
    expect(CODE).not.toMatch(/role="dialog"|aria-modal|showModal|<dialog/);
    expect(CODE).not.toMatch(/modal-backdrop|drawer|side-panel/);
    // And nothing is appended to the body: the surface renders into its mount.
    expect(CODE).not.toMatch(/document\.body\.appendChild|doc\.body\.appendChild/);
  });

  test('the stylesheet gives it a page INSIDE the portal shell, not a takeover of it', () => {
    // The shell's <body> is a flex column whose active view is the scroll
    // container. The surface follows that rule. It was position:fixed;inset:0
    // once — which covered the portal header and navigation, trapped the user
    // behind its own Back button, and killed scrolling because the body never
    // scrolls in this app.
    const root = (CSS.match(/\.assess-root \{[^}]*\}/) || [''])[0];
    expect(root).not.toMatch(/position:\s*fixed/);
    expect(root).not.toMatch(/inset:/);
    expect(root).toMatch(/flex:\s*1 1 auto/);       // fills the space below the header
    expect(root).toMatch(/min-height:\s*0/);
    expect(root).toMatch(/overflow-y:\s*auto/);     // scrolls like every tab view
    expect(root).not.toMatch(/box-shadow/);         // nothing hovering over anything
    expect(CSS).not.toMatch(/backdrop-filter|rgba\(0,\s*0,\s*0,\s*\.[0-9]+\)/);
  });

  test('the portal header and navigation stay visible while an assessment is open', () => {
    // Only the active VIEW yields its space; the header and nav are not views.
    expect(CSS).toMatch(/body\.assess-open \.view\.active \{ display: none; \}/);
    // And the body scroll lock that accompanied the old overlay is gone.
    expect(CSS).not.toMatch(/body\.assess-open \{[^}]*overflow:\s*hidden/);
  });

  test('pressing a portal nav tab closes the surface instead of stranding it', () => {
    // While the page is up the active view is hidden, so switching tabs
    // without closing the surface would land on a blank screen. The wrap
    // follows the shell's own self-installing patch pattern.
    expect(CODE).toMatch(/function hookSwitchTab/);
    expect(CODE).toMatch(/__assessHooked/);
    const hook = CODE.slice(CODE.indexOf('function hookSwitchTab'), CODE.indexOf('function retryHook'));
    expect(hook).toMatch(/if \(S\.open\)/);
    expect(hook).toMatch(/close\(\)/);
    expect(hook).toMatch(/orig\.apply\(this, arguments\)/);   // always calls through
  });

  test('each page starts at the top of its own scroll container', () => {
    expect(CODE).toMatch(/function resetScroll/);
    expect(CODE).toMatch(/host\.scrollTop = 0/);
  });

  test('the WHODAS form is mounted inside the page, not stacked over the app', () => {
    expect(WHODAS_CODE).toMatch(/whodas-viewer--page/);
    expect(WHODAS_CODE).toMatch(/S\.pageHost\.appendChild\(v\)/);
    const pageCss = fs.readFileSync(path.join(FRONTEND, 'whodas.css'), 'utf8');
    const block = (pageCss.match(/\.whodas-viewer--page \{[^}]*\}/) || [''])[0];
    expect(block).toMatch(/position:\s*static/);
  });

  test('Escape does not dismiss a form that is mid-administration', () => {
    expect(WHODAS_CODE).toMatch(/if \(S\.pageHost\) return undefined;/);
  });
});

// ── Back ────────────────────────────────────────────────────────────────────

describe('back navigation', () => {
  test('a record goes back to that client\'s assessments; the list to the tab', () => {
    expect(helpers.backTargetFor({ view: 'record', key: 'k', clientId: '9' }))
      .toEqual({ kind: 'client', key: 'k', clientId: '9' });
    expect(helpers.backTargetFor({ view: 'client', key: 'k', clientId: '9' }))
      .toEqual({ kind: 'assessments-tab' });
    // A record with no client still has somewhere to go.
    expect(helpers.backTargetFor({ view: 'record' })).toEqual({ kind: 'assessments-tab' });
    expect(helpers.backTargetFor(null)).toEqual({ kind: 'assessments-tab' });
  });

  test('Back is a real button and it says where it goes', () => {
    expect(CODE).toMatch(/data-assess="back"/);
    expect(CODE).toMatch(/function backLabel/);
    expect(CODE).toMatch(/'Back to Assessments'/);
  });

  test('Back never calls history.back(), which a deep link has nothing to pop', () => {
    expect(CODE).not.toMatch(/history\.back\(\)/);
  });

  test('every move publishes an address, so the browser Back matches the button', () => {
    expect(CODE).toMatch(/OpalNav\.pushAssessment/);
    expect(helpers.routeFor('record', 'abc')).toBe('#assessment/record/abc');
    expect(helpers.routeFor('client', '9')).toBe('#assessment/client/9');
    expect(helpers.routeFor('record', null)).toBeNull();
    // Ids are URL-encoded, never concatenated raw.
    expect(helpers.routeFor('record', 'a b/c')).toBe('#assessment/record/a%20b%2Fc');
  });

  test('leaving the surface returns to the Assessments tab, not to Calendar', () => {
    expect(CODE).toMatch(/function exitToAssessmentsTab/);
    expect(CODE).toMatch(/RH2\.nav\('instruments'\)/);
  });
});

// ── Availability ────────────────────────────────────────────────────────────

describe('availability is shown as a state, never as a rights verdict', () => {
  test('all five states have labels', () => {
    expect(Object.keys(helpers.AVAILABILITY_LABELS).sort()).toEqual([
      'electronic', 'electronic-and-pdf', 'pdf', 'source-required', 'temporarily-unavailable',
    ]);
    for (const state of Object.keys(helpers.AVAILABILITY_LABELS)) {
      expect(helpers.availabilityLabel({ state })).toBe(helpers.AVAILABILITY_LABELS[state]);
    }
  });

  test('an unknown state renders as itself rather than as "available"', () => {
    expect(helpers.availabilityLabel({ state: 'wibble' })).toBe('wibble');
    expect(helpers.availabilityLabel(null)).toBe('Unknown');
  });

  test('the blanket rights-confirmation blocker is gone from the tab', () => {
    expect(RH_CODE).not.toMatch(/function instrumentIsUsable/);
    expect(RH_CODE).not.toMatch(/rights and clinical review are not\s*'?\s*\+?\s*'?\s*confirmed/);
    expect(RH_CODE).not.toMatch(/Awaiting human confirmation/);
    expect(RH_CODE).not.toMatch(/licensed-for-use/);
  });

  test('actions are gated on what the server said is possible', () => {
    expect(RH_CODE).toMatch(/av\.canStart/);
    expect(CODE).toMatch(/av\.canStart/);
    expect(CODE).toMatch(/av\.canDownloadBlank/);
  });

  test('a missing source is named rather than hinted at', () => {
    expect(CODE).toMatch(/function renderMissingSources/);
    expect(CODE).toMatch(/missingSources/);
    expect(RH_CODE).toMatch(/What is needed before this can be administered/);
  });

  test('the badge is legible without colour', () => {
    // Each state prints its own words; the colour only repeats them.
    expect(CODE).toMatch(/assess-badge--'\s*\+\s*esc\(av\.state/);
    expect(CSS).toMatch(/\.assess-badge--source-required/);
    expect(CSS).toMatch(/\.assess-badge--temporarily-unavailable/);
  });
});

// ── The information page ────────────────────────────────────────────────────

describe('the information page', () => {
  test('it exists, has its own address and a Back control', () => {
    expect(RH_CODE).toMatch(/function renderInstrumentDetail/);
    expect(RH_CODE).toMatch(/RH2\.openInstrument/);
    expect(RH_CODE).toMatch(/RH2\.closeInstrument/);
    expect(RH_CODE).toMatch(/Back to Assessments/);
  });

  test('attribution is always rendered', () => {
    const detail = RH_CODE.slice(RH_CODE.indexOf('function renderInstrumentDetail'));
    expect(detail).toMatch(/Rights holder/);
    expect(detail).toMatch(/attribution/);
  });

  test('governance review is shown as information, not as a gate', () => {
    const detail = RH_CODE.slice(RH_CODE.indexOf('function renderInstrumentDetail'));
    expect(detail).toMatch(/Governance review/);
    // The Start button is decided by availability, never by the review fields.
    const startBlock = detail.slice(detail.indexOf('assessActionable'), detail.indexOf('Source and attribution'));
    expect(startBlock).not.toMatch(/rightsStatus|clinicalStatus/);
  });

  test('no item wording is rendered outside the instrument\'s own document', () => {
    // Bounded to the detail renderer itself: the file continues with the
    // source-review and learning modules, whose own `.items` arrays are
    // learning content, not controlled instrument wording.
    const detail = RH_CODE.slice(
      RH_CODE.indexOf('function renderInstrumentDetail'),
      RH_CODE.indexOf('async function loadSourceReview'));
    expect(detail).toMatch(/itemCount/);           // counts, not questions
    expect(detail).not.toMatch(/\.items\b/);
  });
});

// ── Clinical safety ─────────────────────────────────────────────────────────

describe('no invented clinical meaning', () => {
  test('no severity classification language appears', () => {
    expect(CODE).not.toMatch(/\b(mild|moderate|severe|extreme)\s+disability\b/i);
    expect(CODE).not.toMatch(/severityBand|severityLabel|interpretScore|classifyScore/i);
    expect(CSS).not.toMatch(/--severity|\.severity-/);
  });

  test('nothing is scored in the browser', () => {
    expect(CODE).not.toMatch(/\b106\b/);
    expect(CODE).not.toMatch(/st_s3[26]/);
    expect(CODE).not.toMatch(/toFixed\(/);
  });

  test('a score is never rendered without the method that produced it', () => {
    const cell = CODE.slice(CODE.indexOf('r.overallScore !== null'), CODE.indexOf('</td>', CODE.indexOf('r.overallScore !== null')));
    expect(cell).toMatch(/overallScoreLabel/);
  });

  test('status prints its own word rather than relying on its colour', () => {
    expect(CODE).toMatch(/assess-status--'\s*\+\s*esc\(r\.status\)/);
    expect(CODE).toMatch(/esc\(statusLabel\(r\.status\)\)/);
    expect(helpers.statusLabel('draft')).toBe('Draft');
    expect(helpers.statusLabel('completed')).toBe('Completed');
    expect(helpers.statusLabel('voided')).toBe('Voided');
    expect(helpers.statusLabel('amended')).toBe('Amended');
    expect(helpers.statusLabel('surprise')).toBe('surprise');
  });

  test('an externally completed record is marked as such', () => {
    expect(CODE).toMatch(/completionSource === 'uploaded'/);
    expect(CODE).toMatch(/Completed on paper/);
  });
});

// ── Share ───────────────────────────────────────────────────────────────────

describe('the share action opens for review and cannot send', () => {
  test('there is no send call anywhere in the surface', () => {
    expect(CODE).not.toMatch(/mailto:/);
    expect(CODE).not.toMatch(/\/send\b/);
    expect(CODE).toMatch(/share'/);            // it asks the server to PREPARE
  });

  test('the prepared message is editable before anything happens to it', () => {
    expect(CODE).toMatch(/id="assess-share-subject"/);
    expect(CODE).toMatch(/id="assess-share-body"/);
    expect(CODE).toMatch(/Email \/ share — review before sending/);
  });

  test('the server\'s delivery instruction is shown rather than assumed', () => {
    expect(CODE).toMatch(/s\.delivery \? s\.delivery\.instruction/);
  });

  test('the attachment is fetched from the authenticated path, with no id in a query string', () => {
    expect(CODE).toMatch(/s\.attachment\.downloadPath/);
    expect(CODE).not.toMatch(/\?clientId=|\?client=|&clientName=/);
  });
});

// ── Accessibility and XSS ───────────────────────────────────────────────────

describe('accessibility', () => {
  test('the page has one h1 and focus moves to it on navigation', () => {
    expect(CODE).toMatch(/<h1 class="assess-title" id="assess-title" tabindex="-1">/);
    expect(CODE).toMatch(/function focusTitle/);
  });

  test('loading and error states are announced', () => {
    expect(CODE).toMatch(/role="status"/);
    expect(CODE).toMatch(/role="alert"/);
    expect(CODE).toMatch(/aria-live="polite"/);
  });

  test('every card is labelled and every field has a label element', () => {
    expect(CODE).toMatch(/aria-labelledby="assess-about-h"/);
    expect(CODE).toMatch(/<label for="assess-share-subject">/);
    expect(CODE).toMatch(/<label for="assess-share-body">/);
  });

  test('focus is always visible, and reduced motion is respected', () => {
    expect(CSS).toMatch(/:focus-visible/);
    expect(CSS).toMatch(/prefers-reduced-motion/);
  });

  test('the surface is responsive and the history table stacks on a phone', () => {
    expect(CSS).toMatch(/@media \(max-width: 760px\)/);
    expect(CSS).toMatch(/\.assess-table thead \{ display: none; \}/);
  });
});

describe('XSS discipline', () => {
  test('esc() escapes every dangerous character', () => {
    expect(helpers.esc('<img src=x onerror=alert(1)>'))
      .toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(helpers.esc('"\'&')).toBe('&quot;&#39;&amp;');
    expect(helpers.esc(null)).toBe('');
    expect(helpers.esc(undefined)).toBe('');
  });

  test('server-supplied values are interpolated through esc()', () => {
    const raw = SCANNABLE.match(/'\s*\+\s*(?!esc\()[a-zA-Z_$][\w.$]*\s*\+\s*'/g) || [];
    const allowed = /^'\s*\+\s*(h|out|html)\b/;
    expect([...new Set(raw.filter((s) => !allowed.test(s)))]).toEqual([]);
  });

  test('no inline onclick carries a server id', () => {
    expect(CODE).not.toMatch(/onclick="/);
    expect(CODE).toMatch(/data-assess=/);
  });

  test('the delegated handler only acts on clicks inside its own surface', () => {
    expect(CODE).toMatch(/!root\(\)\.contains\(t\)/);
  });
});

// ── Draft safety ────────────────────────────────────────────────────────────

describe('a mounted form is never torn out from under the clinician', () => {
  test('the page frame updates in place instead of re-rendering', () => {
    expect(CODE).toMatch(/function updateHeader/);
    expect(CODE).toMatch(/if \(frameBuilt && doc\.getElementById\('assess-body'\)\) \{ updateHeader\(\); return; \}/);
  });

  test('the form host is built once per record', () => {
    expect(CODE).toMatch(/mountedFor !== S\.recordId/);
    expect(CODE).toMatch(/mountedFor = S\.recordId/);
  });

  test('moving away releases the instrument module first', () => {
    expect(CODE).toMatch(/function unmountInstrument/);
    expect(CODE).toMatch(/if \(S\.view === 'record'\) unmountInstrument\(\)/);
  });

  test('an amendment moves the address to the new record', () => {
    expect(CODE).toMatch(/onNavigate/);
    expect(WHODAS_CODE).toMatch(/hooks\.onNavigate/);
  });

  test('a duplicate start resumes the existing draft rather than creating a second', () => {
    expect(WHODAS_CODE).toMatch(/err\.status === 409[\s\S]{0,140}landOnAssessment/);
  });
});

// ── Defects found by the post-implementation sweep ──────────────────────────
//
// Each of these was a real, reproduced failure. They are grouped here because
// they share a cause worth naming: a surface that re-renders wholesale, and a
// client that assumed the happy path.

describe('a re-render never steals what the user is typing', () => {
  test('render() saves and restores focus and the caret', () => {
    // Without this the Assessments client search was unusable: the first
    // keystroke tore out its own <input>, focus fell to <body>, and the second
    // keystroke went nowhere — so the two-character minimum needed to search
    // could never be reached by typing.
    const render = RH_CODE.slice(RH_CODE.indexOf('function render()'), RH_CODE.indexOf('function renderNav'));
    expect(render).toMatch(/doc\.activeElement/);
    expect(render).toMatch(/selectionStart/);
    expect(render).toMatch(/\.focus\(/);
    expect(render).toMatch(/setSelectionRange/);
    // The restore must happen after the subtree is replaced, not before.
    expect(render.indexOf('host.innerHTML')).toBeLessThan(render.indexOf('.focus('));
  });

  test('the search debounce is cancelled whenever the panel is torn down', () => {
    expect(RH_CODE).toMatch(/function assessClearDebounce/);
    expect(RH_CODE).toMatch(/function assessCancel\(\) \{ assessClearDebounce\(\);/);
    const openPage = RH_CODE.slice(RH_CODE.indexOf('function openAssessmentPage'));
    expect(openPage.slice(0, 200)).toMatch(/assessClearDebounce\(\)/);
  });

  test('an in-flight search that outlives its panel is discarded, not applied', () => {
    // The timer used to fire against a null S.assess and throw where nothing
    // could catch it. Identity, not key: the key repeats every time the panel
    // reopens.
    const fn = RH_CODE.slice(RH_CODE.indexOf('function assessSearch'), RH_CODE.indexOf('function assessPick'));
    expect(fn).toMatch(/var a = S\.assess/);
    expect((fn.match(/S\.assess !== a/g) || []).length).toBeGreaterThanOrEqual(2);
  });
});

describe('a failed load never reads as an empty result', () => {
  test('the history carries its own error, distinct from "none recorded"', () => {
    expect(CODE).toMatch(/recordsErr/);
    const load = CODE.slice(CODE.indexOf('function loadRecords'), CODE.indexOf('function reloadRecords'));
    expect(load).toMatch(/S\.recordsErr = err\.message/);
    expect(load).not.toMatch(/\.catch\(function \(\) \{ S\.records = \[\]; return \[\]; \}\)/);
  });

  test('the empty sentence is scoped to this instrument, not to the client', () => {
    // renderHistory filters by S.key, so an unscoped sentence claimed the
    // client had no assessments at all when they had others.
    const hist = CODE.slice(CODE.indexOf('function renderHistory'), CODE.indexOf('function renderRecordView'));
    expect(hist).toMatch(/S\.recordsErr/);
    expect(hist).not.toMatch(/No assessments have been recorded for this client yet/);
  });

  test('an unavailable instrument module says so instead of doing nothing', () => {
    // startAssessment / blankForm / uploadCompleted each dropped the rejection,
    // so a switched-off module produced a button that silently did nothing.
    expect(WHODAS_CODE).toMatch(/function instrumentFailed/);
    for (const fn of ['startAssessment', 'blankForm', 'uploadCompleted']) {
      const body = WHODAS_CODE.slice(WHODAS_CODE.indexOf('function ' + fn));
      expect(`${fn}:${/\.catch\(instrumentFailed\(/.test(body.slice(0, 700))}`).toBe(`${fn}:true`);
    }
  });
});

describe('the surface knows which instrument it is showing', () => {
  test('S.key is seeded before anything renders or mounts', () => {
    // A restored #assessment/record/:id arrives with no options. Without this
    // S.key stayed null, which made Back a no-op and stopped the module
    // fallback firing.
    const open = CODE.slice(CODE.indexOf('function openRecord'), CODE.indexOf('function close()'));
    expect(open).toMatch(/if \(!S\.key\) S\.key = defKey;/);
    expect(open.indexOf('if (!S.key) S.key = defKey;')).toBeLessThan(open.indexOf('loadDefinition(defKey)'));
  });

  test('the record itself overrides the guess', () => {
    expect(CODE).toMatch(/if \(rec && rec\.assessmentKey\) S\.key = rec\.assessmentKey;/);
  });
});

describe('leaving the surface restores the tab it came from', () => {
  test('the Resources sub-panel is raised, not just the tab', () => {
    // #rh2-root lives inside rh-panel-shared; without this the catalogue could
    // render into a display:none panel.
    const exit = CODE.slice(CODE.indexOf('function exitToAssessmentsTab'), CODE.indexOf('function renderChrome'));
    expect(exit).toMatch(/rhSwitch\('shared'\)/);
    expect(exit.indexOf("switchTab('resources')")).toBeLessThan(exit.indexOf("rhSwitch('shared')"));
  });

  test('a restored Resources route raises it too', () => {
    const nav = fs.readFileSync(path.join(FRONTEND, 'navigation.js'), 'utf8');
    expect(nav).toMatch(/rhSwitch\('shared'\)/);
  });

  test('a deep-linked information page loads the catalogue behind it', () => {
    // Otherwise "Back to Assessments" landed on "No assessments are configured".
    const open = RH_CODE.slice(RH_CODE.indexOf('async function openInstrument'), RH_CODE.indexOf('function closeInstrument'));
    expect(open).toMatch(/if \(!st\.data && !st\.loading\) loadInstruments\(\)/);
  });
});

describe('a button is only offered to someone who can use it', () => {
  test('actions are gated on role as well as on availability', () => {
    // Availability says whether the INSTRUMENT can be administered. It says
    // nothing about whether this user may.
    expect(RH_CODE).toMatch(/function canAdministerAssessment\(\) \{ return isOwner\(\) \|\| role\(\) === 'therapist'; \}/);
    const gate = RH_CODE.slice(RH_CODE.indexOf('function assessActionable'));
    expect(gate.slice(0, 260)).toMatch(/if \(!canAdministerAssessment\(\)\) return false;/);
  });

  test('read_only can see the catalogue the backend grants them', () => {
    const routes = fs.readFileSync(path.join(__dirname, '..', 'assessments-routes.js'), 'utf8');
    expect(routes).toMatch(/CATALOGUE_ROLES = new Set\(\[[^\]]*'read_only'/);
    expect(RH_CODE).toMatch(/function canSeeInstruments\(\)[\s\S]{0,200}read_only/);
  });

  test('the assessment route is role-checked, not just module-checked', () => {
    // assessment.js loads for every role, so "the module exists" says nothing
    // about permission — a deep link would otherwise open a clinical surface.
    const nav = stripComments(fs.readFileSync(path.join(FRONTEND, 'navigation.js'), 'utf8'));
    const fn = nav.slice(nav.indexOf('function tabAllowed'), nav.indexOf('function closePage'));
    expect(fn).toMatch(/inList\(allowedForPage, 'resources'\)/);
  });
});

describe('the client is named, not numbered', () => {
  test('a restored client view resolves the name from the roster', () => {
    const nav = fs.readFileSync(path.join(FRONTEND, 'navigation.js'), 'utf8');
    expect(nav).toMatch(/clientNameById/);
    expect(SHELL).toMatch(/window\.clientNameById = function/);
    // PATIENTS is a lexical `let`, so it is NOT reachable as window.PATIENTS —
    // the accessor has to live inside that script.
    expect(CODE).toMatch(/global\.clientNameById/);
  });
});

describe('changed assets are cache-busted', () => {
  test('every asset this feature changed carries a bumped ?v=', () => {
    // express.static sends ETags so a local browser revalidates, but the Azure
    // staging proxy does not — a stale resourcehub.js there would serve the
    // old Assessments tab against the new API.
    for (const [file, version] of [
      ['assessment.js', 3], ['assessment.css', 4],
      ['whodas.js', 5], ['whodas.css', 3],
      // r17/r11: the Service Agreement joined the library grid as a workflow
      // tool, which changed both the renderer and the card styles.
      // r18/r12: the Owner's Assign Learning surface and its dialog
      // r22/r15: the Library became a hand-managed filing cabinet — folder
      // upload, drag-and-drop and right-click in, automatic organisation out.
      // r24: Browse by collection left Resource Hub Home; the Library folders
      // are where organised browsing lives.
      // r25/r16: Assign Learning became one unified catalogue (its own
      // collection shelves gone, .rh2-collection* deleted with them), the
      // item actions came down to Assign / Edit / Preview, and learner,
      // preview and edit modes moved onto one section-by-section renderer.
      // The same release made the Library a real file workspace — the toolbar
      // reads as controls, the whole surface takes a dropped file, and the
      // background answers a right-click — and Templates joined the Resource
      // Hub navigation between Assigned Learning and Professional development
      // (a nav entry plus a view branch; the surface's own styles ship in
      // templates.css).
      // r27: the induction editor edits the learner's own rendering — content
      // opens inline on a click, and configuration (required, minutes,
      // ordering, the linked resource, the pass mark) moved behind a per-step
      // Settings toggle. The CSS carries the click-to-edit affordance and the
      // settings strip.
      // r28: a task item can carry a walkthrough_key — the Splose induction's
      // lessons render as launch tiles in the assignment player, record on
      // finish rather than on paging past, and survive the Owner's editor.
      // r29: the Owner's preview launches tiles for real — walkthroughs run
      // in the engine's preview mode and plain resources open their detail
      // page; the tick lands in previewDone only when the run finishes.
      // r30: Admin > Learning offers the walkthrough workshop beside the
      // learning items — a tour is a sibling of the inductions that use it,
      // not a child of any one of them.
      // r31: a task step in an EXISTING induction names its walkthrough and
      // opens the same side-panel editor from the step's own settings —
      // editing a pop-up should not mean leaving the induction that uses it.
      // r32/r18: the editor shows the learner's own launch tile for a task
      // that runs a walkthrough — editing the pop-ups was invisible on the
      // one screen meant to edit them. It opens the side-panel editor, offers
      // the built-in import when the shelf has not got it yet, and plays the
      // walkthrough as a learner. The CSS carries the strip.
      // r53: the toast wrapper forwards kind; failures pass 'warn' (10 Oct 2026).
      // r54: Admin → Content "Archive" asks before withdrawing a live document.
      // r55: browsing the Library hands over to resourcelibrary.js (the
      // SharePoint-style document library); the old folder grid, owner bar,
      // right-click menu and upload code left this file. A removed resource
      // reads "This resource was removed" in Detail and in the learner player.
      ['resourcehub.js', 'r57'], ['resourcehub.css', 'r35'],
      // resourcelibrary 1: the document library — folder tree, breadcrumbs,
      // list/tiles, command bar, menus, drag-and-drop, recycle bin, versions.
      // 3: a privacy-refused upload shows a tickable checklist of why — kind,
      // count, PDF pages, what to change — and "Upload anyway" when every
      // finding is a bare email/date/phone (25 Oct 2026).
      ['resourcelibrary.js', 3], ['resourcelibrary.css', 4],
      // 2: the Resource Hub walkthrough lost the step that spotlighted the
      // Home collections grid, because the grid it pointed at is gone.
      // 3: the Splose induction — eight screenshot-led lessons in module
      // group 'splose', taught from redacted demo-workspace captures.
      // 4: the Users & Roles tour points at the merged people list
      // (#people-root) — the three blocks it used to spotlight are gone.
      ['induction-modules.js', 5],
      // people 1: Settings → Users & Roles redesigned — one row per person
      // (accounts + open invites from /api/admin/people), a side panel per
      // person, and the Splose practitioner chosen from a dropdown of names.
      ['people.js', 7], ['people.css', 5],
      // 2: the dashboard renders one card per module group (portal, then
      // Splose), and every step screenshot links to its full-size image. The
      // CSS carries the figure link and the stacked-card spacing.
      // 3: start() takes a preview option — the whole module, nothing saved
      // (no step saves, no completion, no localStorage), and the close/finish
      // event carries {preview, key, finished} so the launcher can react.
      // 4: the catalogue is fetched from /api/tutorials/catalogue (migration
      // 045) instead of read from the bundled registry, which stays as the
      // offline fallback — stale JS here would ignore every authored edit.
      // 5: start() accepts { module, at } so the workshop can play an
      // UNSAVED draft from a chosen step, and each painted step dispatches
      // induction:step so the author dock can follow the player.
      // 6: the phase-3 blocks — a page to read, a checkpoint the SERVER
      // grades (the answer is stripped from the payload, so the gate is real)
      // and a sign-here recorded against the published wording. Neither can
      // be paged, arrowed or skipped past. The CSS carries the quoted
      // statement and its tick.
      // 13/6: step text can carry a [text](https://…) link.
      // 14/7: a step appears whole (its picture is ready first) in one
      // full-screen frame that does not move between steps.
      ['induction.js', 15], ['induction.css', 8],
      // 1: the walkthrough workshop — the shelf, the author dock, the block
      // palette and the live target picker (docs/INDUCTION_WORKSHOP.md).
      // 2: the palette offers Page, Checkpoint and Sign here, and the editor
      // grew the statement field.
      // 3/2: recording (click the portal, get a skeleton to write into) and
      // the target report — which spotlights point at nothing any more. The
      // CSS carries the recording banner and the report panel.
      // 4: recording notices when a click OPENS a pop-up — that step becomes
      // a real click-through and the steps inside carry route.open, so a
      // recorded tour no longer points at a panel it never opened.
      ['workshop.js', 15], ['workshop.css', 9],
      // 1: themed confirm/alert/prompt dialogs — every native browser dialog
      // in the portal goes through dialog.js so it reads as the portal.
      // dialog.css 2: the confirm/alert layer moved above the Splose sync
      // panel (9000) so its questions are answerable.
      ['dialog.js', 1], ['dialog.css', 2],
      // 1: file-drop is new — a file dragged in can be dropped on any upload spot.
      ['file-drop.js', 1],
      // 1: time-picker is new — Outlook-style 15-minute time list on the
      // booking sheet, event panel, drawer and quick-add time fields.
      ['time-picker.js', 1], ['time-picker.css', 1],
      // 7: the Onboarding three-tab consolidation changed the sub-view route
      // grammar (OB_VIEWS is now track/packages/start, bare address = track).
      // 8: '#onboarding/record/<id>' — the journey record carries an id.
      // 9: '#onboarding/defaults/<packageId>' — Edit onboarding carries a package id.
      // 12: the Finance tab joined KNOWN_TABS.
      // 13: the Invoicing tab joined KNOWN_TABS.
      // 14: bootRestore lifts the boot cloak once the start screen is settled.
      // 15: the no-hash landing waits (bounded) for settings before lifting the cloak.
      // 16: '#resources/library/<folder-id>' — a Library folder is an address.
      // 19: '#waitlist[/mm1..mm7|/unzoned]' — the Waitlist zone is an address.
      // 20: the Referrals tab joined KNOWN_TABS.
      ['navigation.js', 20],
      // 1: waitlist.js/.css are new — the owner/admin Waitlist tab. A first
      // pin is still a pin.
      // 2: any file type on a row (PDF, Word, images, emails), quick view
      // through DocPreview / an in-page viewer, and email import.
      ['waitlist.js', 5], ['waitlist.css', 3],
      // 9: the Owner surface consolidated to Packages / Start Onboarding /
      // Track Onboarding, with the old tabs folded in. The CSS stays at 8 —
      // the consolidation reuses the existing ob-* styles unchanged.
      // 10: the management surface is delegated to onboarding-journey.js;
      // open()/nav() carry a record id. The CSS stays at 8.
      ['onboarding.js', 18], ['onboarding.css', 9],
      // 5: the one screen — six summary lines, Payroll Setup review and
      // approval, Phase 3 readiness/blockers, the induction pack and Email 3.
      // 6: the record screen decluttered — documents and emails only.
      ['onboarding-journey.js', 91], ['onboarding-journey.css', 53],
      // Employees: a first pin is still a pin.
      ['employees.js', 1], ['employees.css', 2],
      // 1: profile.js is new — the My Profile domain lifted out of the shell.
      // A first pin is still a pin: the proxy caches by URL, so the shell that
      // introduces the file has to name a version it can bump later.
      // 3: travel bases are one Google-powered address field; no suburb box.
      // 5: the office field stays disabled (coming soon) when bases load.
      // 10: setup card guarded; an unsaved work-location edit survives a schedule reload.
      // 11: a GET sent while the work-schedule PUT is in flight is ignored.
      // 12: Credentials open on your own; "All staff" is a switch; openMyCredentials.
      // 13: a saved Local/Remote home base loads as an ordinary (local) base.
      ['profile.js', 13],
      // 1: reports.js is new — the Daily & Weekly Snapshot domain lifted out
      // of the shell. Same reason as profile.js: a first pin is still a pin.
      // 17: cancelled sessions off the day bar and Start, labelled on the timeline; Not billed squares.
      ['reports.js', 18],
      // 3: the travel panel shows full addresses, edits the client's location
      // on the appointment, and takes a one-off start/finish address for the day.
      // 15: the superseded leg is hidden as soon as the panel opens; a placeholder
      // shows where the drive will go until an address is typed.
      // 19: route-aware Smart Booking — routed preview with loading/error
      // states, the earliest feasible start, departure-time routing.
      // 38: failure toasts pass 'warn'; the work-location undo resolves its week by key (10 Oct 2026).
      // 39: Go somewhere else in between — a new place typed in the travel panel.
      // 40: no-address booking never routes; Return Home follows the day's base; delete → change where the day ends finds the stop again.
      // 41: the travel panel says a past day's travel is not sent to Outlook.
      // 51: desk work (non-face-to-face, no address) happens at home when there
      // is time to get there; a drive whose next stop is home has no Direct ⇄
      // Via home switch; the panel names the real next stop (28 Oct 2026).
      // 52: drives priced at their own departure time; right-click › Not driving
      // this; the traffic-alert hook; Make room's apply shared (29 Oct 2026).
      // 74: start time not snapped back while typing; solid travel legs. 75: the
      // travel panel drops its grey explanatory sub-text (22 Nov 2026).
      // 78: Via home only when it fits the gap; two-way leg control; no-time flag.
      // 80: the no-time note shrinks to "!" where it would cover a short tile's words;
      // a gap filled by other events says "no free slot".
      // 83: a trip home that does not fit says "No time to go home · needs N min" and a click goes direct.
      ['travel.js', 92],
      // 1: traffic alerts — a re-priced drive running into a client session.
      ['travel-alerts.js', 1], ['travel-alerts.css', 2],
      // 1: booking-route.js/.css are new — client location selector, the
      // work-location notice and the "What next?" continuation.
      // 6: a time re-pick with the panel open (keepState) keeps the chosen address.
      // 7 (js) / 2 (css): the MMM zone under the session address, sent with Create appointment.
      // 8 (js): the typed start snaps to 15 min on blur, not per keystroke.
      // 9 (js): no Return Home when a no-address booking leaves you at home already.
      ['booking-route.js', 17], ['booking-route.css', 7],
      // 1: recurrence.js/.css are new — Repeat in Smart Booking, the event panel and delete scope.
      ['recurrence.js', 1], ['recurrence.css', 2],
      // 1: nf2f.js/.css are new — several clients on a non-face-to-face block, its billing timer and allocation.
      // 2 (js): Start billable time moves to the block's right-click menu.
      // 3 (js) / 2 (css): a running timer is a blinking dot on the block, not a clock.
      // 4 (js): each client's share shows m:ss, not rounded minutes.
      // 5 (js) / 3 (css): Allocate billing takes any typed number; warns over 100%.
      // js 6 / css 4: Allocate billing takes a time as well as a % (14 Nov 2026).
      ['nf2f.js', 10], ['nf2f.css', 5],
      // 1: travel-block.js is new — the billable Travel block in Smart Booking
      // (start + end location, length from Google Maps).
      // 2: no 4-hour cap — a priced drive may fill up to 12 h (14 Nov 2026).
      ['travel-block.js', 2],
      // 1: flights.js/.css are new — Calendar → Add a flight (lookup, check-in
      // buffer, drives either side) and live flight status (14 Nov 2026).
      ['flights.js', 1], ['flights.css', 2],
      // 1: splose-sync.js/.css are new — the Splose draft-and-publish sync
      // (Sync Splose button, review panel, unsynced tiles, tab-leave prompt,
      // Splose-side change alerts). A first pin is still a pin.
      // 2 (js): the commitMove wrapper now persists moves (the shell exposes
      // pendingMove on window) and the module knows about auto-sync.
      // 3 (js): idle nudge after a minute of unsynced changes; the tab-leave
      // prompt counts every waiting change again.
      // 4 (js): the service chooser reads the proxy's `title` field — it was
      // rendering every option blank.
      // 5 (js): the alert dialog knows the 'unlinked' kind (portal-only booking).
      // 6 (js): the queue count refreshes with every calendar reload, not on the 60 s poll.
      // 7 (js): no sync popups — no idle nudge, no tab-leave prompt, no page-close
      // warning; the server's auto-sync writes the queue, Sync Splose stays manual.
      // 8: chips written only on change (no observer loop); the move toast names the Outlook status.
      // 9 (js) / 2 (css): match, link or ignore — each queued new appointment shows
      // whether Splose already holds it, with Link / Send / Ignore and bulk actions.
      // 19 (js) / 9 (css): support activities (records only) in the review, and
      // "Change in Splose by hand" items with Done in Splose (7 Dec 2026).
      ['splose-sync.js', 26], ['splose-sync.css', 9],
      // 1: session-cancel.js is new — Cancel (greyed, kept, charged by choice) vs
      // Delete (booked by mistake), Reinstate on the two-finger menu (29 Nov 2026).
      ['session-cancel.js', 3],
      // 1: Settings → Calendar sync — per-direction Outlook/Splose choices, the
      // Owner's practice limits and the Sync now preview (migration 081).
      ['sync-settings.js', 6], ['sync-settings.css', 3],
      // 1: Calendar → Blocks to review — outside-the-portal blocks classified
      // and settled (migration 086).
      ['block-review.js', 8], ['block-review.css', 5],
      // 1: calendar-bill-icon is new — billing-status icon on billable tiles.
      ['calendar-bill-icon.js', 2], ['calendar-bill-icon.css', 1],
      // 1: Calendar → Finalize — a therapist submits billable hours by client to the owner (migration 128).
      ['calendar-finalise.js', 2], ['calendar-finalise.css', 1],
      // 1: right-click › Categorise, Outlook-style, with categories joining the legend (7 Dec 2026).
      // 2: the list stays attached to its menu, and an outside click only closes them (23 Dec 2026).
      ['calendar-categorise.js', 2], ['calendar-categorise.css', 2],
      // 2: Opa chat streams — answers arrive over /api/opa/chat/stream as
      // SSE deltas rendered incrementally, with the JSON route kept as the
      // fallback. Stale JS here would post to the old route and lose the
      // streamed UX the new backend exists for.
      // js 5 / css 6: when the portal gives no answer, Opa offers the offline helper on this Mac.
      ['opa.js', 5], ['opa.css', 6],
      // 1: the Finance portal — dashboard, payroll and invoicing over Xero.
      ['finance.js', 1], ['finance.css', 2],
      // 1: Invoicing — calendar-driven NDIS invoices, travel and rural trip billing.
      // 4 (js): the session's MMM zone selector in the calendar billing box.
      // 5 (js): Complete invoicing counts non-face-to-face shares.
      // 87 (js) / 36 (css): "Invoicing starts from" line, split-screen fit, single red warning (7 Dec 2026 add-ons).
      // 88 (js) / 37 (css): Prepare selected period + list date filters. 89 / 38: instant calendar → invoice re-price, Completed animation (7 Dec 2026).
      // 93 (js): Finalized hours section; the Practitioner filter fills once its list arrives.
      // 91 (js): merge of bulk actions/fast Finalise (90) with split-screen travel → Open invoice (9 Dec 2026).
      // 95 (js): Bulk send's Send ticked has its own action name (31 Dec 2026).
      // 96 (js): the list's last column shows errors only (31 Dec 2026).
      // 101 (js): "Is this the same work twice?" in Needs attention (1 Jan 2027).
      ['invoicing.js', 101], ['invoicing.css', 41], ['travel-adjust.js', 1], ['travel-adjust.css', 1],
      // 1: Timesheets — contractor weekly hours + owner review (migration 102).
      ['timesheets.js', 6], ['timesheets.css', 1],
      ['induction-assistant.js', 3], ['induction-assistant.css', 4],
      // js 5: two-step editor panel, contents-mirroring outline with
      // drag-to-reorder, multi-article A4 pagination fix. css 5: the
      // stepper and outline styles.
      // 8: the toast wrapper forwards kind; failures pass 'warn' (10 Oct 2026).
      ['templates.js', 11], ['templates.css', 11],
      // 1: day / night mode — theme.js stamps data-theme before first paint
      // (auto follows the clock), theme.css re-values the shell tokens.
      // css 5: month chips take the category colour by night too (14 Nov 2026).
      ['theme.js', 2], ['theme.css', 9],
      // Referral program: first pins.
      // 2: partial-read warning, stale-decision check, permanent delete, stray-access removal.
      // 3, css 2: a start screen that finds contacts Opal holds; add several from Review.
      ['referrals.js', 8], ['referrals.css', 7], ['referral-map.js', 3], ['referral-map.css', 3],
    ]) {
      const ext = file.endsWith('.css') ? 'href' : 'src';
      expect(`${file}:${SHELL.includes(`${ext}="/${file}?v=${version}"`)}`).toBe(`${file}:true`);
    }
  });
});

describe('the assessment page lays out as a stack', () => {
  test('the card container has its own gap, and empty slots collapse', () => {
    expect(CSS).toMatch(/\.assess-body \{[^}]*gap:\s*16px/);
    expect(CSS).toMatch(/:empty \{ display: none; \}/);
  });
});

// ── Draft deletion ──────────────────────────────────────────────────────────

describe('a draft can be deleted, carefully', () => {
  test('Delete is offered beside Continue, and only on drafts', () => {
    const hist = CODE.slice(CODE.indexOf('function renderHistory'), CODE.indexOf('function renderRecordView'));
    const deleteBlock = hist.slice(hist.indexOf('delete-record') - 220, hist.indexOf('delete-record') + 100);
    expect(hist).toMatch(/data-assess="delete-record"/);
    expect(deleteBlock).toMatch(/r\.status === 'draft'/);
    // Completed records get no delete affordance at all.
    expect((hist.match(/delete-record/g) || []).length).toBe(1);
  });

  test('deletion is confirmed through the module\'s existing dialog, with the agreed copy', () => {
    expect(WHODAS_CODE).toMatch(/function deleteDraft/);
    expect(WHODAS_CODE).toMatch(/Delete this assessment\?/);
    expect(WHODAS_CODE).toMatch(/This will permanently delete the saved assessment and any answers/);
    // Cancel is the module's standard modal-cancel; nothing is sent until the
    // Delete inside the dialog is pressed.
    const dlg = WHODAS_CODE.slice(WHODAS_CODE.indexOf('function deleteDraft'), WHODAS_CODE.indexOf('function openRecordDocument'));
    expect(dlg).toMatch(/data-whodas="modal-cancel">Cancel/);
    expect(dlg).toMatch(/data-whodas="delete-confirm"/);
    expect(dlg).not.toMatch(/method: 'DELETE'/);   // the dialog only asks
  });

  test('the DELETE happens on confirm, and the list reloads without a manual refresh', () => {
    const confirm = WHODAS_CODE.slice(WHODAS_CODE.indexOf("action === 'delete-confirm'"));
    expect(confirm.slice(0, 900)).toMatch(/method: 'DELETE'/);
    expect(confirm.slice(0, 900)).toMatch(/refreshList\(\)/);
    // A failed delete says so rather than silently keeping the row.
    expect(confirm.slice(0, 1400)).toMatch(/Could not delete this assessment/);
  });

  test('the backend deletes softly, per the module\'s own convention', () => {
    const wr = fs.readFileSync(path.join(__dirname, '..', 'whodas-routes.js'), 'utf8');
    const route = wr.slice(wr.indexOf("router.delete('/api/whodas/assessments/:id'"));
    // Migration 021: voided records are retained, never deleted.
    expect(route.slice(0, 1600)).toMatch(/SET status = 'voided'/);
    expect(route.slice(0, 1600)).not.toMatch(/DELETE FROM/);
    // Drafts only; the write re-checks so a just-completed record cannot be swept.
    expect(route.slice(0, 1600)).toMatch(/row\.status !== 'draft'/);
    expect(route.slice(0, 1600)).toMatch(/AND status = 'draft'/);
    // Audited like every other assessment mutation, counts only.
    expect(route.slice(0, 2400)).toMatch(/WHODAS_DRAFT_DELETED/);
    expect(route.slice(0, 2400)).toMatch(/responsesDiscarded/);
    expect(route.slice(0, 2400)).not.toMatch(/client_name|responses:/);
  });

  test('a deleted draft leaves every list; a voided completed record stays', () => {
    const wr = fs.readFileSync(path.join(__dirname, '..', 'whodas-routes.js'), 'utf8');
    const ar = fs.readFileSync(path.join(__dirname, '..', 'assessments-routes.js'), 'utf8');
    for (const src of [wr, ar]) {
      expect(src).toMatch(/NOT \(a\.status = 'voided' AND a\.completed_at IS NULL\)/);
    }
  });

  test('the danger styling repeats the word, never replaces it', () => {
    expect(CSS).toMatch(/\.assess-btn--danger/);
    const whodasCss = fs.readFileSync(path.join(FRONTEND, 'whodas.css'), 'utf8');
    expect(whodasCss).toMatch(/\.whodas-btn--danger/);
    // The button's accessible name is the word Delete, in both surfaces.
    expect(CODE).toMatch(/assess-btn--danger[^>]*data-assess="delete-record"[^>]*>Delete</);
  });
});

describe('calendar move persistence — the shell state splose-sync.js depends on', () => {
  test('pendingMove is declared with var so window.pendingMove exists for the commitMove wrapper', () => {
    // A top-level `let` never becomes a window property; the wrapper in
    // splose-sync.js read undefined and every drag stayed visual-only, then
    // snapped back on the next refresh (6 Sep 2026).
    expect(SHELL).toMatch(/^var pendingMove = null;/m);
    // Same trap: travel.js reads window.PATIENTS for the caseload dropdown.
    expect(SHELL).toMatch(/^var PATIENTS = \[\];/m);
    expect(SHELL).not.toMatch(/^let PATIENTS\b/m);
    expect(SHELL).not.toMatch(/^let pendingMove\b/m);
    // travel.js still drives window.commitMove with window.pendingMove.
    expect(SHELL).toMatch(/^window\.SESSIONS = SESSIONS;/m);
  });

  // 21 Nov 2026 audit (C-01/C-02): the save lived only in splose-sync.js's
  // commitMove wrapper, installed only when draft sync was on — with the flag
  // off, or its one boot request failing, every move was visual only. The
  // calendar's own commitMove now saves, and a failed save reloads the truth.
  test('commitMove itself saves the move; splose-sync no longer wraps it', () => {
    const body = SHELL.slice(SHELL.indexOf('function commitMove()'), SHELL.indexOf('// Cmd+Z for the calendar'));
    expect(body).toContain('__persistMove(pendingMove, s, _persistFrom);');
    expect(body).toContain("pm.persisted = fetch('/api/outlook/events/' + encodeURIComponent(from.dbId), {");
    expect(body).toContain(".catch(() => ({ ok: false, status: 0,");
    expect(body).toMatch(/if \(!res\.ok\) \{\s*showToast\('Not moved'[^\n]*\n\s*reload\(\);/);
    const sync = fs.readFileSync(path.join(FRONTEND, 'splose-sync.js'), 'utf8');
    expect(sync).not.toMatch(/global\.commitMove = function/);
    expect(sync).not.toContain("fetchJson('/api/outlook/events/'");
    expect(sync).toContain("addEventListener('opal:session-moved'");
    // No success line before the server has answered.
    expect(SHELL).not.toContain("showToast('Moved on the calendar')");
    expect(SHELL).not.toContain('Splose write queued.`);');
  });

  // P-08 (21 Nov 2026): optional code follows the shell through documented
  // CustomEvents instead of replacing shell globals. Harness fix/tech/p08.js:
  // tab loaders, Splose pending after an ok AND a failed reload, the address
  // recheck and 'book' → calendar behave identically before and after.
  test('the shell emits opal:tab-changed, opal:events-loaded and opal:addresses-enriched; nobody wraps those functions', () => {
    const sw = SHELL.slice(SHELL.indexOf('function switchTab(name) {'), SHELL.indexOf('\n}\n', SHELL.indexOf('function switchTab(name) {')));
    expect(sw).toContain("new CustomEvent('opal:tab-changed', { detail: { name } })");
    const load = SHELL.slice(SHELL.indexOf('async function loadOutlookEventsToCalendar() {'));
    expect(load.slice(0, load.indexOf('\n}\n'))).toMatch(/\} finally \{[\s\S]*new CustomEvent\('opal:events-loaded'\)/);
    expect(SHELL).toMatch(/async function enrichOutlookTilesWithSploseAddresses\(\) \{\n  await __enrichOutlookTilesCore\(\);\n  try \{ window\.dispatchEvent\(new CustomEvent\('opal:addresses-enriched'\)\)/);
    expect(SHELL).toContain("window.addEventListener('opal:tab-changed', function (e) {");
    expect(SHELL).toContain("window.addEventListener('opal:addresses-enriched', function() {");
    expect(SHELL).not.toMatch(/window\.enrichOutlookTilesWithSploseAddresses = /);
    expect(SHELL).not.toContain('const __st = switchTab;');
    expect(SHELL).not.toContain('patchSATabSwitch');
    const sync = fs.readFileSync(path.join(FRONTEND, 'splose-sync.js'), 'utf8');
    expect(sync).not.toMatch(/global\.loadOutlookEventsToCalendar = function/);
    expect(sync).toContain("global.addEventListener('opal:events-loaded', function () { refreshPending(); });");
  });

  // 19 Nov 2026: Case Management (and Resource Preparation, reports) share the
  // broad type 'report'; the event drawer must name the booking, not the type.
  test('the event drawer and move dialog label a block by its booking leaf, not its broad type', () => {
    expect(SHELL).toMatch(/function sessionKindLabel\(s\)/);
    // + the Swap type button (25 Nov 2026) on events that can be rebooked.
    expect(SHELL).toMatch(/rows\.push\(row\('Session type', escapeHtml\(sessionKindLabel\(s\)\) \+ \(!_off && bdCanSwapType\(s\)/);
    expect(SHELL).toMatch(/function __bspFinishSwap\(newDbId\)/);
    expect(SHELL).toContain('?cascade=0');
    expect(SHELL).not.toMatch(/rows\.push\(row\('Session type', TYPE_LABEL\[s\.type\]/);
    expect(SHELL).toMatch(/'case-management': \{[^}]*label: 'Case Management'/);
  });

  test('booking types mirror Splose appointment services, each leaf carrying its service id', () => {
    expect(SHELL).toMatch(/async function loadSploseServices\(\)/);
    expect(SHELL).toMatch(/fetch\('\/api\/splose\/services'/);
    expect(SHELL).toMatch(/id="bk-direct-services"/);
    // The queued create must always name its service, or auto-sync cannot write it.
    expect(SHELL).toMatch(/serviceId: \(BOOKING_LEAVES\[BOOKING_STATE\.serviceType\] && BOOKING_LEAVES\[BOOKING_STATE\.serviceType\]\.serviceId\)/);
    // Static fallback leaves carry ids too.
    expect(SHELL).toMatch(/'therapy':\s+\{ cat: 'client',[^\n]*serviceId: 125320/);
  });

  test('travel bases are one address field each, with Google suggestions and a derived suburb', () => {
    expect(SHELL).not.toMatch(/wb-office-suburb/);
    expect(SHELL).not.toMatch(/setHomeBase\('\$\{h\.id\}','suburb'/);
    expect(SHELL).toMatch(/function wireBaseAddressAutocomplete\(\)/);
    expect(SHELL).toMatch(/attachPlacesAutocomplete\(office, \(addr, lat, lng\) => setOfficeBase\('addr', addr, lat, lng\)\)/);
    expect(SHELL).toMatch(/h\.suburb = \(typeof addrSuburb === 'function' \? addrSuburb\(h\.addr\) : ''\)/);
  });

  test('the office is coming soon: not selectable as a day base; home bases appear by their current name', () => {
    expect(SHELL).toMatch(/comingSoon: true/);
    expect(SHELL).toMatch(/\$\{v\.comingSoon && k !== locKey \? ' disabled' : ''\}/);
    // The dropdown is rebuilt from the live bases on every render.
    const editor = SHELL.slice(SHELL.indexOf('host.innerHTML = WL_DAYS.map'), SHELL.indexOf('host.innerHTML = WL_DAYS.map') + 400);
    expect(SHELL.slice(SHELL.indexOf('host.innerHTML = WL_DAYS.map') - 400, SHELL.indexOf('host.innerHTML = WL_DAYS.map'))).toMatch(/rebuildLocationCatalogue\(\)/);
    expect(editor).toMatch(/LOCATIONS/);
    expect(SHELL).toMatch(/id="wb-office-addr"[^>]*disabled/);
    // No built-in office address, and a saved one (the old default) is dropped on load.
    expect(SHELL).not.toContain('100 Burrendah Blvd, Willetton WA 6155');
    expect(SHELL).toMatch(/office: \{ id: 'office', label: 'Perth metro office', addr: '', suburb: ''/);
    expect(fs.readFileSync(path.join(FRONTEND, 'profile.js'), 'utf8')).toMatch(/Object\.assign\(WORK_BASES\.office, travelBases\.office, \{ addr: '', suburb: ''/);
    // The old sample home saved into profiles is reset on load: the sample
    // NAME goes whatever address the base now has; a Riverton suburb with no
    // street address goes too; a real base is untouched; a reset is saved.
    const prof = fs.readFileSync(path.join(FRONTEND, 'profile.js'), 'utf8');
    const open = 'WORK_BASES.homes = travelBases.homes.map(function (h) {';
    const body = prof.slice(prof.indexOf(open) + open.length, prof.indexOf('\n        });\n        if (resetSample', prof.indexOf(open)));
    const resetSample = new Function('h', 'var resetSample = false;' + body);
    expect(resetSample({ id: 'home-1', label: 'Home (Riverton)', kind: 'local', addr: '', suburb: 'Riverton', region: 'south' })).toMatchObject({ label: 'Home', suburb: '', region: 'central' });
    expect(resetSample({ id: 'home-1', label: 'Home (Riverton)', kind: 'local', addr: '11 Example Ave, Willetton WA 6155', suburb: 'Willetton' })).toMatchObject({ label: 'Home', addr: '11 Example Ave, Willetton WA 6155', suburb: 'Willetton' });
    expect(resetSample({ id: 'home-2', label: 'Mum', kind: 'local', addr: '3 Close St, Riverton WA 6148', suburb: 'Riverton' })).toMatchObject({ label: 'Mum', suburb: 'Riverton' });
    expect(resetSample({ id: 'home-3', label: 'Home', kind: 'local', addr: '', suburb: 'Como' })).toMatchObject({ suburb: 'Como' });
    expect(prof).toContain('if (resetSample && typeof debouncedSaveWorkSchedule === \'function\') setTimeout(debouncedSaveWorkSchedule, 0);');
    // The home address field shows no sample suburb.
    expect(SHELL).not.toContain('e.g. 12 Example St, Riverton WA 6148');
  });

  test('an empty week shows a plain grid — no first-time overlay card (owner\'s call, 7 Sep 2026)', () => {
    expect(SHELL).not.toMatch(/ces-card|Fresh week|openAutoSchedule/);
    expect(SHELL).not.toMatch(/\.cal-empty-state\s*\{/);
    // The call sites survive as a no-op that clears any leftover overlay.
    expect(SHELL).toMatch(/function refreshCalendarEmptyState\(\)/);
  });

  test('travel legs honour per-session before/after answers and the day-base prompt', () => {
    const travel = fs.readFileSync(path.join(FRONTEND, 'travel.js'), 'utf8');
    for (const fn of ['sessionTravelOverride', 'resolveTravelPoint', 'setTravelOverride', 'ensureDayBase', 'addStopAfterSession', 'applyTravelChainAfterBooking', 'saveSessionAddress', '_wireRouteAddressEdits', 'travelInheritSpecFor', 'travelChainInherit', 'travelGapClosingFor', 'travelChainAfterMove', 'calendarWeekLocations', 'isLeaveDay', 'applyLeaveShading', 'bspTravelPreview', 'clearBspTravelPreview']) {
      expect(travel).toMatch(new RegExp('function ' + fn + '\\('));
    }
    // The engine reads the answers at the day's ends, not the between legs.
    expect(travel).toMatch(/resolveTravelPoint\(sessionTravelOverride\(first, 'before'\), day\) \|\| base/);
    expect(travel).toMatch(/resolveTravelPoint\(sessionTravelOverride\(last, 'after'\), day\) \|\| base/);
    // Answers are saved on the event, never sent to Splose or Outlook.
    expect(travel).toMatch(/\/api\/events\/' \+ encodeURIComponent\(s\.dbId\) \+ '\/travel'/);
    // The shell carries them onto sessions and asks for a base before booking.
    expect(SHELL).toMatch(/travel: \(event\.custom_metadata && event\.custom_metadata\.travel\) \|\| null/);
    expect(SHELL).toMatch(/await ensureDayBase\(slot\.day\)/);
    expect(SHELL).toMatch(/applyTravelChainAfterBooking\(oResult\.dbId, _tf\)/);
    // Chain maintenance is wired into booking, delete and move.
    expect(SHELL).toMatch(/BOOKING_STATE\.chainAfter = /);
    expect(SHELL).toMatch(/travelChainInherit\(oResult\.dbId, _ca\)/);
    expect(SHELL).toMatch(/travelGapClosingFor\(id\)/);
    expect(SHELL).toMatch(/travelChainAfterMove\(id\)/);
    // The engine never reads the profile editor's week cursor directly.
    expect(travel).not.toMatch(/wlThisWeek\(\)\[day\]/);
    expect(travel).toMatch(/function dayAnchorBase\(day\) \{\s+const weekObj = calendarWeekLocations\(\);/);
    // Location is optional for every booking (4 Oct 2026): nothing blocks a
    // client session without one, and none is filled in behind the user.
    expect(SHELL).toMatch(/id="bsp-location-unsure"/);
    expect(SHELL).not.toMatch(/if \(isClientSession && !_outlookLocation && !_unsure\)/);
    expect(SHELL).toMatch(/const _outlookLocation = _unsure \? '' : _typedLoc;/);
    // Legs are placed by placeTravelLeg — arriving as the next stop starts,
    // never before the previous physical stop ends — and can be moved.
    expect(travel).toMatch(/function placeTravelLeg\(/);
    expect(travel).toMatch(/floorMin: sessionEndMin\(curr\)/);
    expect(travel).toMatch(/classList\.add\('suppressed'\)/);
    expect(travel).toMatch(/preview placeholder/);
    // A click books the slot it is in (30 Sep 2026); a fresh booking starts with an empty address.
    expect(SHELL).toMatch(/const startMinutes = calYToMinutes\(col, e\.clientY, 'floor'\);/);
    expect(SHELL).toMatch(/const _loc = document\.getElementById\('bsp-location'\);\n  if \(_loc\) \{ _loc\.value = '';/);
    expect(SHELL).toMatch(/\.travel-overlay\.suppressed \{ display: none !important; \}/);
    // Leave days: shaded column + header tag on every week render; booking asks first.
    expect(SHELL).toMatch(/\.cal-col\.on-leave \{/);
    expect(SHELL).toMatch(/applyLeaveShading\(\);\n/);
    expect(SHELL).toMatch(/isLeaveDay\(slot\.day\)/);
    // After a booking the grid reloads from the server, so the saved row is shown
    // even though the week jump re-renders from the stale cache.
    // The whole of confirmBooking (to the next top-level function), not a fixed slice.
    const cbStart = SHELL.indexOf('async function confirmBooking()');
    const cb = SHELL.slice(cbStart, SHELL.indexOf('\nfunction ', cbStart + 30) > 0 ? SHELL.indexOf('\nfunction ', cbStart + 30) : cbStart + 40000);
    expect(cb.match(/loadOutlookEventsToCalendar\(\);/g).length).toBeGreaterThanOrEqual(2);
    // The optimistic booking tile is the saved row: id, address, Outlook stamp.
    expect(SHELL).toMatch(/dbId: newDbId, outlookId,/);
    // The client tile is a saved row whether or not Outlook took it, so the
    // reload sweep drops its registry entry with its tile — `!!outlookId` left
    // a detached copy in SESSIONS (phantom legs, undo, report) (10 Oct 2026).
    const cp = SHELL.slice(SHELL.indexOf('// ── Client session path'), SHELL.indexOf('/* ---------- Reset wizard'));
    expect(cp).toContain('SESSIONS[_optId].outlookSynced = true;');
    expect(SHELL).not.toMatch(/outlookSynced = !!outlookId/);
    // A booking the portal refused is never drawn as if it were saved.
    expect(cb).toMatch(/showToast\('Appointment not saved'/);
    expect(SHELL).toMatch(/manual_addr_db_' \+ event\.id/);
    // Deleting a tile redraws the legs around where it was.
    const del = SHELL.slice(SHELL.indexOf('async function performDeleteEvent('), SHELL.indexOf('async function performDeleteEvent(') + 6000);
    expect(del).toMatch(/refreshAllOverlays\(\)/);
    // Legs are redrawn with every week render, so a reload keeps them.
    const rcw = SHELL.slice(SHELL.indexOf('function renderCurrentWeek()'), SHELL.indexOf('function _saveWeekPos()'));
    expect(rcw).toMatch(/refreshAllOverlays\(\)/);
  });

  test('Outlook tiles are DOM-stamped so a re-render sweeps phantoms the registry lost', () => {
    expect(SHELL).toMatch(/dataset\.outlookTile = '1'/);
    expect(SHELL).toMatch(/querySelectorAll\('\[data-outlook-tile\]'\)/);
  });
});
