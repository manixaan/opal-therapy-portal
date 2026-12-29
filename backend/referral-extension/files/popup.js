'use strict';

/**
 * The window under the button.
 *
 * Saving goes through the person's own signed-in portal page: the request is
 * made from that page, so the portal sees its own user, applies its own
 * permission and duplicate checks, and nothing secret is ever held here.
 */

const main = document.getElementById('main');
const LIVE = !/^http:\/\/(localhost|127\.0\.0\.1)/.test(PORTAL);
document.getElementById('where').textContent = LIVE ? '' : 'Test copy';

/** Built from text nodes, so nothing on a page can become part of this window. */
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'on') node.addEventListener(...v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== ''));
  return node;
}
const show = (...nodes) => main.replaceChildren(...nodes.filter(Boolean));
const openTab = (url) => chrome.tabs.create({ url });
const hostOf = (v) => { try { return new URL(v).hostname.toLowerCase().replace(/^www\./, ''); } catch (_) { return ''; } };
const perthToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

// ── The portal ───────────────────────────────────────────────────────────────

const PATIENCE = 30000;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** An open portal tab, or a small one opened out of the way and closed after. */
async function withPortalTab(fn) {
  const open = (await chrome.tabs.query({ url: `${new URL(PORTAL).protocol}//${new URL(PORTAL).hostname}/*` }))
    .find((t) => !t.discarded && t.status === 'complete' && new URL(t.url).origin === PORTAL);
  if (open) return fn(open.id);
  const tab = await chrome.tabs.create({ url: `${PORTAL}/ready`, active: false });
  try {
    for (const end = Date.now() + PATIENCE; Date.now() < end; await wait(100)) {
      const now = await chrome.tabs.get(tab.id);
      if (now.status === 'complete' && now.url && new URL(now.url).origin === PORTAL) return await fn(tab.id);
    }
    throw new Error('slow');
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

/** Runs inside the portal's page. */
async function ask(calls) {
  const out = [];
  for (const c of calls) {
    const res = await fetch(c.path, { method: c.body ? 'POST' : 'GET', credentials: 'same-origin',
      headers: c.body ? { 'Content-Type': 'application/json' } : {}, body: c.body ? JSON.stringify(c.body) : undefined });
    out.push({ status: res.status, data: await res.json().catch(() => ({})) });
  }
  return out;
}
async function portal(...calls) {
  const [r] = await withPortalTab((tabId) => chrome.scripting.executeScript({ target: { tabId }, func: ask, args: [calls] }));
  if (!r || !r.result) throw new Error('unreachable');
  return r.result;
}

// ── The page ─────────────────────────────────────────────────────────────────

/** Places that hold clients' details or somebody else's listing. */
const PRIVATE = /(^|\.)(splose\.com|mail\.google\.com|outlook\.(com|live\.com|office\.com|office365\.com|cloud\.microsoft)|teams\.microsoft\.com|sharepoint\.com|docs\.google\.com|drive\.google\.com|xero\.com|web\.whatsapp\.com|messenger\.com)$/;
function refusal(url) {
  let u;
  try { u = new URL(url); } catch (_) { return 'Open a company’s website, then press this button.'; }
  if (!/^https?:$/.test(u.protocol)) return 'Open a company’s website, then press this button.';
  if (u.origin === PORTAL) return 'This is the Opal portal. Open a company’s website, then press this button.';
  if (PRIVATE.test(u.hostname) || /^opal-portal-/.test(u.hostname)) return 'This page may hold clients’ details, so it was not read. Open the company’s own website instead.';
  if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com)$/.test(u.hostname)) return 'These are search results. Open the company’s own website, then press this button.';
  if (/ndiscommission\.gov\.au$/.test(u.hostname) && /find-registered-provider/.test(u.pathname)) return 'This is a list of providers. Press “See more” on one, or open its website, then press this button.';
  return '';
}

async function readTab(tab) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['read-page.js'] });
  const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id },
    func: () => opalReadPage(document, location.href, String(getSelection())) }); // eslint-disable-line no-undef
  return r.result;
}

// ── The form ─────────────────────────────────────────────────────────────────

let page; let vocab;

const input = (id, label, value, props = {}) => el('div', {}, el('label', { htmlFor: id }, label), el('input', { id, name: id, value: value || '', autocomplete: 'off', ...props }));

/** One box, with the page's other finds offered as you type. */
function choice(id, label, values, type) {
  const node = input(id, label, values[0], { type });
  if (values.length > 1) {
    node.querySelector('input').setAttribute('list', `${id}-list`);
    node.append(el('datalist', { id: `${id}-list` }, values.map((v) => el('option', { value: v }))), el('span', { className: 'hint' }, `${values.length - 1} more found`));
    node.lastChild.title = values.slice(1).join('\n');
  }
  return node;
}

function form({ kind = 'organisation', parent = null, existing = [] } = {}) {
  const person = kind === 'person';
  const roles = Object.entries(vocab.roleTypes);
  const areas = vocab.regions.filter((r) => r.key !== 'unmapped');
  const area = (r) => el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'area', value: r.key }), r.label);
  const said = areas.filter((r) => page.areas.includes(r.key));
  const notes = person ? '' : [page.description, ...page.notes].filter(Boolean).join('\n');

  show(el('form', { id: 'form', noValidate: true, on: ['submit', (e) => { e.preventDefault(); save(false); }] },
    existing.length ? el('div', { className: 'box' }, el('p', {}, el('b', {}, 'Already in your list: '), existing.map((p) => p.name).join(', ')),
      el('button', { type: 'button', className: 'link', on: ['click', () => openTab(`${PORTAL}/#referrals`)] }, 'Open the list'),
      existing.some((p) => p.kind === 'organisation') ? el('div', {}, el('button', { type: 'button', className: 'link', on: ['click', () => form({ kind: 'person', parent: existing.find((p) => p.kind === 'organisation') })] }, 'Add a person who works there')) : null) : null,
    parent ? el('p', { className: 'hint' }, `A person at ${parent.name}`) : null,
    input('name', person ? 'Person’s name' : 'Company', person ? '' : page.name),
    el('div', {}, el('label', { htmlFor: 'role_type' }, 'What they do'), el('select', { id: 'role_type', name: 'role_type' }, roles.map(([k, v]) => el('option', { value: k, selected: k === page.role }, v)))),
    el('div', { className: 'two' }, choice('business_phone', 'Phone', person ? [] : page.phones, 'tel'), choice('business_email', 'Email', person ? [] : page.emails, 'email')),
    input('website', 'Website', page.website, { type: 'url' }),
    el('fieldset', {}, el('legend', {}, 'Areas they cover'), said.length ? el('p', { className: 'hint' }, 'This page mentions these. Tick the ones they cover.') : null, said.map(area),
      el('details', {}, el('summary', {}, said.length ? 'Other areas' : 'Choose areas'), areas.filter((r) => !said.includes(r)).map(area))),
    !person && page.ot ? el('fieldset', {}, el('legend', {}, 'Occupational therapy'), el('p', { className: 'hint' }, `“${page.ot}”`),
      el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'ot' }), 'This says they have their own OT')) : null,
    el('div', {}, el('label', { htmlFor: 'blurb' }, 'Notes'), el('textarea', { id: 'blurb', name: 'blurb', rows: 4, value: notes })),
    input('next_action', 'Next step (optional)', '', { placeholder: 'Call to introduce Opal' }),
    el('p', { className: 'hint' }, 'Business details only. Nothing about a client or their family.'),
    el('div', { className: 'box', id: 'problem', role: 'alert' }),
    el('button', { type: 'submit', className: 'main', id: 'save' }, 'Save')));
  main.querySelector('form').dataset.kind = kind;
  if (parent) main.querySelector('form').dataset.parent = parent.id;
  document.getElementById('name').focus();
}

function details(f) {
  const v = (n) => f.elements[n].value.trim() || null;
  const body = {
    kind: f.dataset.kind, views: ['prospect'], parent_id: f.dataset.parent || null,
    name: v('name'), role_type: v('role_type'), business_phone: v('business_phone'), business_email: v('business_email'), website: v('website'),
    blurb: v('blurb'), next_action: v('next_action'), coverage_regions: [...f.querySelectorAll('[name=area]:checked')].map((x) => x.value),
    last_verified_on: perthToday(), source_label: `${page.register ? 'NDIS provider register' : 'Website'}: ${page.pageTitle || hostOf(page.page)}`.slice(0, 200), source_url: page.page, source_date: perthToday(),
  };
  if (f.elements.ot && f.elements.ot.checked) Object.assign(body, { ot_status: 'offered', ot_evidence: page.ot, ot_source_url: page.page, ot_checked_on: perthToday() });
  return body;
}

async function save(confirmDistinct) {
  const f = document.getElementById('form'), button = document.getElementById('save'), problem = document.getElementById('problem');
  button.disabled = true; button.textContent = 'Saving…'; problem.replaceChildren();
  try {
    const [r] = await portal({ path: '/api/referrals/profiles', body: { ...details(f), confirmDistinct } });
    if (r.status === 201) { saved(r.data.profile); return; }
    if (r.status === 409 && r.data.duplicates) {
      problem.append(el('p', {}, el('b', {}, 'This may already be in your list')), ...r.data.duplicates.map((d) => el('p', {}, `${d.name} (${d.archived ? 'in the trash, ' : ''}${d.reasons.join(', ')})`)),
        el('button', { type: 'button', on: ['click', () => save(true)] }, 'They are different, save anyway'));
    } else if (r.status === 401) signIn();
    else if (r.status === 403) problem.append(NO_ACCESS);
    else problem.append(r.data.message || 'That did not save. Try again.');
  } catch (_) { problem.append('The portal did not answer. Your details are still here, so try again.'); }
  if (button.isConnected) { button.disabled = false; button.textContent = 'Save'; problem.scrollIntoView({ block: 'nearest' }); }
}

const NO_ACCESS = 'Your portal account cannot add referral contacts. The practice owner can turn that on.';
function signIn() {
  show(el('p', {}, 'Sign in to the Opal portal in Chrome, then press this button again.'), el('button', { className: 'main', on: ['click', () => openTab(`${PORTAL}/login`)] }, 'Sign in'));
}
function saved(profile) {
  const org = profile.kind === 'organisation' ? profile : null;
  show(el('div', { className: 'box ok', role: 'status' }, el('p', {}, el('b', {}, `${profile.name} is in your list.`))),
    org ? el('button', { className: 'main', on: ['click', () => form({ kind: 'person', parent: org })] }, 'Add a person who works there') : null,
    el('p', {}, el('button', { className: 'link', on: ['click', () => openTab(`${PORTAL}/#referrals`)] }, 'Open the list')));
}

async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const why = refusal(tab && tab.url);
  if (why) { show(el('p', {}, why)); return; }
  try { page = await readTab(tab); } catch (_) { show(el('p', {}, 'Chrome does not allow this page to be read. Open the company’s own website instead.')); return; }
  let answers;
  try {
    const host = hostOf(page.website);
    answers = await portal({ path: '/api/referrals/meta' }, { path: `/api/referrals/profiles?q=${encodeURIComponent(host || page.name)}` });
  } catch (_) { show(el('p', {}, 'The portal did not answer. Check your connection, then press the button again.')); return; }
  const [meta, found] = answers;
  if (meta.status === 401) { signIn(); return; }
  if (meta.status !== 200 || !meta.data.can.manage) { show(el('p', {}, meta.status === 200 || meta.status === 403 ? NO_ACCESS : 'The portal is not available just now. Try again shortly.')); return; }
  vocab = meta.data;
  const host = hostOf(page.website);
  form({ existing: (found.data.profiles || []).filter((p) => (host ? hostOf(p.website) === host : p.name.toLowerCase() === page.name.toLowerCase())) });
}
start();
