'use strict';

/**
 * REFERRAL PROGRAM — the discovery agent, run end to end on fictional pages.
 * No test here touches a network or a model.
 */

const fs = require('fs');
const path = require('path');
const d = require('../referral-discovery');
const f = require('../referral-fetch');
const policy = require('../ai/ai-policy');
const gateway = require('../ai/ai-gateway');

const SRC = (n) => fs.readFileSync(path.join(__dirname, '..', n), 'utf8');
const caps = (over = {}) => () => ['website_reader', 'places_search', 'ai_reader'].map((key) => ({
  key, available: over[key] !== undefined ? over[key] : key === 'website_reader', needs: `needs ${key}` }));
const page = (body, head = '') => `<html><head><title>Example Coordination | Home</title>${head}</head><body>${body}</body></html>`;
const reader = (pages) => async (url) => {
  const html = pages[url] || pages[url.replace(/\/$/, '')];
  if (!html) throw Object.assign(new Error('x'), { reason: 'http_404' });
  return { url, html, lastModified: null };
};
const brief = (over) => ({ regions: ['broome'], avenue: 'support_coordinator', websites: ['https://example.org/'], ...over });

describe('the wall between client data and discovery', () => {
  test('discovery and its fetcher import no client, profile or database module', () => {
    for (const file of ['referral-discovery.js', 'referral-fetch.js']) {
      const imports = [...SRC(file).matchAll(/require\('([^']+)'\)/g)].map((x) => x[1]);
      expect(imports.filter((i) => /splose|database|routes|sync|fca|onboarding/.test(i))).toEqual([]);
    }
  });
  test('the restricted module stores nothing and logs nothing', () => {
    expect(SRC('referral-splose.js')).not.toMatch(/INSERT|UPDATE |pool|console\.|logger|createPatient|createAppointment|updateAppointment/);
  });
  test('a brief is fixed choices: unknown keys, including client details, are dropped', () => {
    const { value } = d.cleanBrief({ regions: ['broome'], avenue: 'plan_manager', clientName: 'X', keywords: 'X', dormant: true });
    expect(value).toEqual({ regions: ['broome'], avenue: 'plan_manager', websites: [] });
  });
  test('the search query is built from the region and avenue only', async () => {
    const queries = [];
    await d.runDiscovery({ brief: brief({ websites: [], reviewPrompt: 'SECRET' }) }, {
      capabilities: caps({ places_search: true }), searchPlaces: async (q) => { queries.push(q); return []; }, readPage: reader({}) });
    expect(queries).toEqual(['NDIS support coordination Broome WA']);
  });
  test('the AI policy accepts public input only', () => {
    expect(policy.AI_POLICIES[d.AI_FEATURE]).toMatchObject({ allowedClassifications: ['public'], mayReceiveClinicalData: false, region: 'australia' });
    for (const classification of ['clinical', 'internal']) {
      expect(gateway.evaluate({ feature: d.AI_FEATURE, classification }).ok).toBe(false);
    }
  });
});

describe('the brief', () => {
  test('needs a mapped region, an avenue, and authority to read named sites', () => {
    expect(d.cleanBrief({}).errors).toHaveLength(2);
    expect(d.cleanBrief({ regions: ['unmapped'], avenue: 'plan_manager' }).errors).toHaveLength(1);
    expect(d.cleanBrief(brief()).errors[0]).toMatch(/Confirm/);
    expect(d.cleanBrief({ ...brief(), sourcesAuthorised: true }).errors).toEqual([]);
  });
  test('refuses directories and social sites as a source, and drops query strings', () => {
    expect(d.cleanBrief({ ...brief({ websites: ['https://www.facebook.com/x'] }), sourcesAuthorised: true }).errors[0]).toMatch(/own website/);
    expect(d.cleanBrief({ ...brief({ websites: ['https://example.org/?client=1#a'] }), sourcesAuthorised: true }).value.websites).toEqual(['https://example.org/']);
  });
});

describe('in-house OT', () => {
  test.each([
    ['We do not provide occupational therapy in-house.', 'none'],
    ['We don’t employ occupational therapists.', 'none'],
    ['We have no in-house OTs.', 'none'],
    ['Occupational therapy is not currently offered.', 'none'],
    ['Our occupational therapists visit you at home.', 'offered'],
    ['Services include physiotherapy and occupational therapy.', 'offered'],
    ['There is no waitlist for occupational therapy.', 'mention'],
    ['You do not need a referral for occupational therapy.', 'mention'],
    ['We can connect you with an occupational therapist.', 'mention'],
    ['Our participants often need occupational therapy.', 'mention'],
    ['We offer support coordination.', null],
    // A sentence about vacancies, capacity, place, kind of work or who is not "we have none".
    ['We do not have any occupational therapist vacancies at the moment.', 'mention'],
    ['We do not currently have capacity for new occupational therapy clients.', 'mention'],
    ['We do not offer home visits for occupational therapy.', 'mention'],
    ['We do not provide occupational therapy reports for legal matters.', 'mention'],
    ['We cannot provide urgent occupational therapy assessments.', 'mention'],
    ['We do not provide occupational therapy in Broome.', 'mention'],
    ['We do not provide occupational therapy to children under seven.', 'mention'],
    ['Occupational therapy reports are not provided.', 'mention'],
    ['Occupational therapy is not available on Sundays.', 'mention'],
    ['We have no in-house OT vacancies.', 'mention'],
    ['If your provider does not offer occupational therapy, talk to us.', 'mention'],
    ['Many providers do not offer occupational therapy.', 'mention'],
    ['Don\u2019t have an occupational therapist?', 'mention'],
    ['Do not have an occupational therapist? Ours can help.', 'mention'],
    ['We do not offer occupational therapy on site; our occupational therapists visit you at home.', 'mention'],
    ['We do not have on-site occupational therapy, as our OTs come to you.', 'mention'],
    ['Medicare does not provide occupational therapy.', 'mention'],
    ['The plan management fee does not include occupational therapy.', 'mention'],
    ['We do not provide occupational therapy directly to schools.', 'mention'],
    ['We do not provide occupational therapy, speech therapy or physiotherapy in Broome.', 'mention'],
    ['We do not provide occupational therapy, except in Perth.', 'mention'],
    ['We do not provide occupational therapy, but we will from March.', 'mention'],
    ['Without in-house occupational therapy, people wait longer.', 'mention'],
    ['We do not think that we provide occupational therapy.', 'mention'],
    ['We have no occupational therapists.', 'none'],
    ['We do not provide occupational therapy, but we can help you find a provider.', 'none'],
    ['We do not offer occupational therapy, so we refer people to other practices.', 'none'],
    ['We have two occupational therapists, but do not provide in-house occupational therapy.', 'mention'],
    ['We deliver mobile OT and do not offer in-house OT.', 'mention'],
    ['We do not provide occupational therapy as a standalone service, but we link it with other supports.', 'mention'],
    ['We do not provide occupational therapy and speech therapy in Broome, but we refer you to a local practice.', 'mention'],
    ['We do not provide occupational therapy because our clinician is on leave, so we refer urgent requests.', 'mention'],
    ['We cannot provide occupational therapy at this time, as we are full, so we recommend joining the list.', 'mention'],
    ['We do not provide occupational therapy, but we partner with a practice that starts in March.', 'mention'],
    ['We have strong relationships with occupational therapists.', 'mention'],
    ['We have a network of occupational therapists.', 'mention'],
    ['Our plan managers pay occupational therapists quickly.', 'mention'],
    ['Our team will soon include an occupational therapist.', 'mention'],
    ['Our occupational therapists can help if dressing is hard.', 'offered'],
    ['We do not provide occupational therapy or physiotherapy.', 'none'],
    ['We do not offer physiotherapy, speech therapy or occupational therapy services.', 'none'],
    ['We do not have an occupational therapist on staff.', 'none'],
    ['We don\u2019t offer occupational therapy ourselves, but we can refer you.', 'none'],
    ['Our services do not include occupational therapy.', 'none'],
    ['We are unable to provide in-house occupational therapy at this time.', 'none'],
  ])('%s → %s', (s, want) => expect(d.otInSentence(s)).toBe(want));

  test('silence is unknown, and says why', () => {
    const r = d.classifyOt([{ url: 'https://example.org', text: 'We offer support coordination.' }]);
    expect(r.status).toBe('unknown');
    expect(r.note).toMatch(/not evidence/);
  });
  test('pages that disagree are unknown, with both quotes kept', () => {
    const r = d.classifyOt([{ url: 'a', text: 'We do not provide occupational therapy.' }, { url: 'b', text: 'Our occupational therapists are great.' }]);
    expect(r.status).toBe('unknown');
    expect(r.evidence.map((e) => e.url)).toEqual(['a', 'b']);
  });
});

describe('coverage', () => {
  const at = (text) => d.namedRegions([{ url: 'u', text: `Western Australia\n${text}` }]);
  test('names regions; an office is not coverage, and an exclusion is neither', () => {
    expect(at('We support people across Broome and Derby.').coverage).toEqual(['derby', 'broome']);
    expect(at('Our head office: 1 Example St, Broome').office).toEqual(['broome']);
    expect(at('We support people across Broome.').office).toEqual([]);
    expect(at('We do not service Broome.').coverage).toEqual([]);
  });
  test('the regional areas are named, not guessed from a street or a direction', () => {
    expect(at('We support people across Albany, the Goldfields and the Pilbara.').coverage).toEqual(['albany', 'goldfields', 'pilbara']);
    expect(at('We cover the South West region and the Mid West region.').coverage).toEqual(['south_west', 'mid_west']);
    expect(at('Our office is at 12 Albany Highway, Victoria Park. We work across the south west side of Perth.')).toMatchObject({ coverage: [], office: [] });
  });
  test('a suburb, "Peel Street" or Derby in England places nothing', () => {
    expect(at('We service Joondalup and Fremantle. Office on Peel Street.').coverage).toEqual([]);
    expect(d.namedRegions([{ url: 'u', text: 'We support people across Derby and Nottingham.' }]).coverage).toEqual([]);
  });
});

describe('a street named after a town is not the town', () => {
  const at = (text) => d.namedRegions([{ url: 'u', text: `Western Australia\n${text}` }]);
  test.each(['Our office is located at 12 Broome Street, Highgate WA.', 'Visit us at 5 Derby Road, Shenton Park.', 'Our office is at 3 Broome St, Cottesloe.',
    'Office: 9 Kununurra Way, Example.', 'Located on Derby Tce.',
    'We are based at Broome St Medical Centre, Cottesloe.', 'Our office is on the corner of Broome St and Eric St.', 'Located at Broome St Cottesloe.', 'Office: 12 Broome Mews, Joondalup.'])('%s', (s) => {
    expect(at(s)).toMatchObject({ office: [], coverage: [] });
  });
  test('a town followed by an ordinary word is still the town', () => {
    expect(at('We are based in Broome close to Chinatown.').office).toEqual(['broome']);
  });
  test('the town itself still counts beside such a street', () => {
    expect(at('Our office is at 1 Derby Road, Broome.').office).toEqual(['broome']);
  });
  test('the AI reader is held to the same rule', () => {
    const pg = [{ url: 'u', text: 'Our office is located at 12 Broome Street, Highgate WA.' }];
    const r = d.applyAiFacts({ proposed: { ot_status: 'unknown' }, evidence: [], notes: [] }, [{ field: 'coverage_regions', value: 'broome', quote: pg[0].text }], pg);
    expect(r.proposed.coverage_regions).toBeUndefined();
  });
});

describe('a run', () => {
  const pages = {
    'https://example.org': page('<p>We provide <b>support coordination</b> in Western Australia.</p><a href="/services">Services</a>'
      + '<a href="https://elsewhere.org/about">x</a><script>We do not provide occupational therapy</script>'
      + '<p>Email jane.person@example.org or <a href="mailto:info@example.org">us</a>, (08) 9000 1111</p>', '<meta name="description" content="Coordination &amp; more">'),
    'https://example.org/services': page('<p>We service Broome.</p><p>We do not provide occupational therapy.</p>'),
  };
  test('every claim carries a quote and page; it ends as a prospect with no staff name harvested', async () => {
    const { candidates, report } = await d.runDiscovery({ brief: brief() }, { capabilities: caps(), readPage: reader(pages) });
    expect(report).toMatchObject({ sitesRead: 1, search: { status: 'unavailable', reason: 'needs places_search' }, ai: { status: 'unavailable' } });
    const [c] = candidates;
    expect(c.proposed).toMatchObject({ kind: 'organisation', views: ['prospect'], name: 'Example Coordination', role_type: 'support_coordinator',
      business_email: 'info@example.org', business_phone: '(08) 9000 1111', coverage_regions: ['broome'], ot_status: 'reported_none',
      ot_evidence: 'We do not provide occupational therapy.', ot_source_url: 'https://example.org/services', blurb: 'Coordination & more' });
    expect(c.proposed.office_regions).toBeUndefined();
    for (const e of c.evidence) { expect(e.quote).toBeTruthy(); expect(e.url).toMatch(/^https:\/\/example\.org/); }
    expect(c.sourceDate).toBeNull();
    expect(JSON.stringify(c)).not.toContain('jane.person');
  });
  test('one bad site is reported and the rest carry on', async () => {
    const { report } = await d.runDiscovery({ brief: brief({ websites: ['https://gone.org/', 'https://example.org/'] }) }, { capabilities: caps(), readPage: reader(pages) });
    expect(report.sitesRead).toBe(1);
    expect(report.skipped).toEqual([{ site: 'gone.org', reason: 'http_404' }]);
  });
  test('a failed search is reported as failed, never as "nothing found"', async () => {
    const { report } = await d.runDiscovery({ brief: brief({ websites: [] }) }, { capabilities: caps({ places_search: true }), readPage: reader({}),
      searchPlaces: async () => { throw Object.assign(new Error('x'), { response: { status: 403 } }); } });
    expect(report.search).toMatchObject({ status: 'failed', reason: expect.stringContaining('403') });
  });
  test('one failed region does not hide the one that worked', async () => {
    let n = 0;
    const { report } = await d.runDiscovery({ brief: brief({ regions: ['broome', 'derby'], websites: [] }) }, { capabilities: caps({ places_search: true }), readPage: reader(pages),
      searchPlaces: async () => { n += 1; if (n === 2) throw new Error('x'); return ['https://example.org/']; } });
    expect(report.sitesRead).toBe(1);
    expect(report.search).toMatchObject({ status: 'partial', reason: expect.stringContaining('Derby') });
    expect(report.search.reason).not.toContain('Broome');
  });
  test('a website known only from Google Places is not kept when it is skipped', async () => {
    const { report } = await d.runDiscovery({ brief: brief({ websites: ['https://typed.org/'] }) }, { capabilities: caps({ places_search: true }), readPage: reader({}),
      searchPlaces: async () => ['https://fromplaces.org/', 'https://www.facebook.com/fromplaces'] });
    expect(JSON.stringify(report)).not.toMatch(/fromplaces|facebook/);
    expect(report.skipped).toEqual(expect.arrayContaining([{ site: 'typed.org', reason: 'http_404' },
      { site: null, source: 'places', reason: 'http_404' }, { site: null, source: 'places', reason: 'not_their_own_site' }]));
  });
  test('two pages of one website that were both asked for are both read', async () => {
    const site = { 'https://prov.test/broome': page('<p>WA. We support Broome.</p>'), 'https://prov.test/derby': page('<p>WA. We support Derby.</p>') };
    const { candidates } = await d.runDiscovery({ brief: brief({ websites: Object.keys(site) }) }, { capabilities: caps(), readPage: reader(site) });
    expect(candidates.map((c) => c.proposed.website)).toEqual(Object.keys(site));
    expect(new Set(candidates.map((c) => c.siteKey)).size).toBe(2);
  });
  test('a website is known by where it ends up, and is read once', async () => {
    const readPage = async () => ({ url: 'https://new.test/', html: page('<p>We provide support coordination.</p>'), lastModified: null });
    const r = await d.runDiscovery({ brief: brief({ websites: ['https://janesmith.test/', 'https://new.test/'] }) }, { capabilities: caps(), readPage });
    expect(r.candidates.map((c) => c.siteKey)).toEqual(['new.test']);
    expect(r.report.redirects).toEqual([{ from: 'janesmith.test', to: 'new.test' }]);
    expect(r.report.skipped).toEqual([{ site: 'new.test', reason: 'same_website' }]);
  });
  test('a line break inside a sentence does not end it', () => {
    const p = d.parsePage('<p>We do not provide occupational therapy<br>reports for legal matters.</p>');
    expect(d.classifyOt([{ ...p, url: 'u' }]).status).toBe('unknown');
  });
  test('matching many AI quotes on full-size pages stays quick', () => {
    const pages4 = [1, 2, 3, 4].map((n) => ({ url: `u${n}`, text: 'We value kindness and respect. '.repeat(33000) }));
    const facts = Array.from({ length: 12 }, (_, i) => ({ field: 'specialty', value: 'x', quote: `not on any page ${i}` }));
    const t = process.hrtime.bigint();
    d.applyAiFacts({ proposed: {}, evidence: [], notes: [] }, facts, pages4);
    expect(Number(process.hrtime.bigint() - t) / 1e6).toBeLessThan(900);
  });
  test('a page that could not be read is mentioned to the reviewer', async () => {
    const site = { 'https://example.org': page('<p>We do not provide occupational therapy.</p><a href="/services">S</a>') };
    const { candidates } = await d.runDiscovery({ brief: brief() }, { capabilities: caps(), readPage: reader(site) });
    expect(candidates[0].notes.join(' ')).toMatch(/1 other page could not be read/);
  });
  test('what was looked for, and what the AI added, is not a change in the website', async () => {
    const both = { 'https://example.org': page('<p>We provide support coordination and plan management.</p><p>We focus on young adults.</p>') };
    const hash = async (avenue, ai) => (await d.runDiscovery({ brief: brief({ avenue }) }, { capabilities: caps({ ai_reader: !!ai }), readPage: reader(both), readWithAi: async () => ai })).candidates[0].contentHash;
    const first = await hash('support_coordinator');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await hash('plan_manager')).toBe(first);
    expect(await hash('plan_manager', [{ field: 'specialty', value: 'Young adults', quote: 'We focus on young adults.' }])).toBe(first);
  });
  test('switched off, it reads nothing', async () => {
    const readPage = jest.fn();
    const r = await d.runDiscovery({ brief: brief() }, { capabilities: caps({ website_reader: false }), readPage });
    expect(r.blocked).toBe('needs website_reader');
    expect(readPage).not.toHaveBeenCalled();
  });
  test('an AI refusal is reported and the rules still stand', async () => {
    const ai = jest.fn(async () => { throw Object.assign(new Error('x'), { reason: 'ai_globally_disabled:setting' }); });
    const r = await d.runDiscovery({ brief: brief({ websites: ['https://example.org/', 'https://www2.example.org/'] }) },
      { capabilities: caps({ ai_reader: true }), readPage: reader({ ...pages, 'https://www2.example.org': pages['https://example.org'] }), readWithAi: ai });
    expect(ai).toHaveBeenCalledTimes(1);
    expect(r.report.ai).toMatchObject({ status: 'failed', reason: expect.stringContaining('ai_globally_disabled') });
    expect(r.candidates).toHaveLength(2);
  });
});

describe('what the model says', () => {
  const pg = [{ url: 'u', text: 'We focus on young adults.\nWe leave OT to other practices.\nWe visit Broome.' }];
  const cand = (over) => ({ proposed: { name: 'A', ot_status: 'unknown', ...over }, evidence: [], notes: [] });
  test('is dropped unless its quote is on the page', () => {
    const r = d.applyAiFacts(cand(), [{ field: 'ot_status', value: 'reported_none', quote: 'We have no occupational therapists.' }], pg);
    expect(r.proposed.ot_status).toBe('unknown');
    expect(r.notes[0]).toMatch(/discarded/);
  });
  test('is dropped when the quote is real but about something else', () => {
    const r = d.applyAiFacts(cand(), [{ field: 'ot_status', value: 'offered', quote: 'We focus on young adults.' },
      { field: 'coverage_regions', value: 'derby', quote: 'We visit Broome.' }, { field: 'status', value: 'active', quote: 'We visit Broome.' }], pg);
    expect(r.proposed).toEqual({ name: 'A', ot_status: 'unknown' });
  });
  test('can fill a gap, marked as read by AI', () => {
    const r = d.applyAiFacts(cand(), [{ field: 'ot_status', value: 'reported_none', quote: 'We leave OT to other practices.' }], pg);
    expect(r.proposed).toMatchObject({ ot_status: 'reported_none', ot_evidence: 'We leave OT to other practices.' });
    expect(r.evidence[0].method).toBe('ai');
  });
  test('cannot overturn a rule: disagreement becomes unknown', () => {
    const r = d.applyAiFacts(cand({ ot_status: 'offered', ot_evidence: 'Our OTs', ot_source_url: 'u' }),
      [{ field: 'ot_status', value: 'reported_none', quote: 'We leave OT to other practices.' }], pg);
    expect(r.proposed.ot_status).toBe('unknown');
    expect(r.proposed.ot_evidence).toBeUndefined();
  });
});

describe('an AI claim needs a quote that says it', () => {
  const text = 'Occupational therapy\nWe value kindness and respect.\nWe do not have any occupational therapist vacancies.\nOur Broome office is open.\nWe focus on young adults.';
  const read = (fact) => d.applyAiFacts({ proposed: { ot_status: 'unknown' }, evidence: [], notes: [] }, [fact], [{ url: 'u', text }]);
  test.each([
    { field: 'ot_status', value: 'reported_none', quote: 'Occupational therapy' },
    { field: 'ot_status', value: 'offered', quote: 'Occupational therapy' },
    { field: 'ot_status', value: 'reported_none', quote: 'We do not have any occupational therapist vacancies.' },
    { field: 'specialty', value: 'Autism and brain injury', quote: 'We value kindness and respect.' },
    { field: 'branch', value: 'Derby', quote: 'Our Broome office is open.' },
  ])('dropped: %j', (fact) => {
    const r = read(fact);
    expect(r.proposed).toEqual({ ot_status: 'unknown' });
    expect(r.evidence).toEqual([]);
  });
  test.each([
    ['We do not provide occupational therapy reports for legal matters.', 'reported_none', 'We do not provide occupational therapy'],
    ['If other providers say we do not offer occupational therapy, they are wrong.', 'reported_none', 'we do not offer occupational therapy'],
    ['We do not think that we provide occupational therapy.', 'offered', 'we provide occupational therapy'],
    ['We leave OT home visits to other staff on Fridays.', 'reported_none', 'We leave OT home visits to other staff on Fridays.'],
    ['Occupational therapy is outside our Broome service area.', 'reported_none', 'Occupational therapy is outside our Broome service area.'],
    ['Occupational therapy is not part of our free plan.', 'reported_none', 'Occupational therapy is not part of our free plan.'],
    ['Contact us about occupational therapy.', 'offered', 'Contact us about occupational therapy.'],
    ['We pay occupational therapy invoices within two days.', 'offered', 'We pay occupational therapy invoices within two days.'],
    ['Occupational therapy is not part of this referral form.', 'reported_none', 'Occupational therapy is not part of this referral form.'],
  ])('a fragment is judged by its whole sentence: %s', (sentence, value, quote) => {
    const r = d.applyAiFacts({ proposed: { ot_status: 'unknown' }, evidence: [], notes: [] }, [{ field: 'ot_status', value, quote }], [{ url: 'u', text: sentence }]);
    expect(r.proposed).toEqual({ ot_status: 'unknown' });
  });
  test('the whole sentence is what gets shown', () => {
    const text = 'We leave OT to other practices.';
    const r = d.applyAiFacts({ proposed: { ot_status: 'unknown' }, evidence: [], notes: [] }, [{ field: 'ot_status', value: 'reported_none', quote: 'leave OT to other practices' }], [{ url: 'u', text }]);
    expect(r.proposed.ot_evidence).toBe(text);
  });
  test.each([
    ['Perth WA\nWe no longer travel to Broome.', { field: 'coverage_regions', value: 'broome', quote: 'travel to Broome' }],
    ['We serve Derby and Nottingham in England.', { field: 'coverage_regions', value: 'derby', quote: 'We serve Derby and Nottingham in England.' }],
    ['We do not work with children.', { field: 'specialty', value: 'Children', quote: 'work with children' }],
  ])('a negative or another country is not a fact: %s', (pageText, fact) => {
    expect(d.applyAiFacts({ proposed: {}, evidence: [], notes: [] }, [fact], [{ url: 'u', text: pageText }]).proposed).toEqual({});
  });
  test('kept when the words are there', () => {
    expect(read({ field: 'specialty', value: 'Young adults', quote: 'We focus on young adults.' }).proposed.specialty).toBe('Young adults');
    expect(read({ field: 'branch', value: 'Broome', quote: 'Our Broome office is open.' }).proposed.branch).toBe('Broome');
  });
});

describe('page parsing', () => {
  test('no hostile page can hold the server up at any stage', () => {
    const big = 1000000;
    const run = (html) => {
      const p = { ...d.parsePage(html), url: 'https://example.org/' };
      const t = process.hrtime.bigint();
      d.buildCandidate({ pages: [p], brief: { avenue: 'plan_manager' } });
      return Number(process.hrtime.bigint() - t) / 1e6;
    };
    // 40,000 is enough to show quadratic growth without hanging the old code for minutes.
    expect(run(`<title>a${' '.repeat(40000)}b</title>`)).toBeLessThan(300);
    expect(run(`<title>a${'&nbsp;'.repeat(40000)}b</title>`)).toBeLessThan(300);
    expect(run(`<meta property="og:site_name" content="a${' '.repeat(3900)}b">`)).toBeLessThan(300);
    if (run(`<title>a${' '.repeat(40000)}b</title>`) < 300) {
      for (const unit of [' ', ' |', ' - ', '-']) expect(run(`<title>a${unit.repeat(big / unit.length)}b</title>`)).toBeLessThan(1500);
      for (const unit of ['a ', 'OT ', 'we do not provide ', '. ', '0 ', 'a@', '(02) ', 'broome ']) expect(run(`<p>${unit.repeat(big / unit.length)}</p>`)).toBeLessThan(3000);
    }
  });
  test('a hostile page is read in linear time', () => {
    const t = Date.now();
    for (const s of ['<script>', '<a href="', '<!--', '<', '&#x', '<p ']) d.parsePage(s.repeat(150000));
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

describe('the fetcher refuses anything but a public web server', () => {
  test.each(['http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'http://2130706433/',
    'http://localhost/', 'https://example.org:8443/', 'file:///etc/passwd', 'https://u:p@example.org/'])('%s', (u) => {
    expect(() => f.checkUrl(u)).toThrow();
  });
  test('address ranges', () => {
    for (const a of ['10.1.1.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', '168.63.129.16', 'fd00::1', 'fe80::1', '64:ff9b::a00:1', '2002:a00:1::']) expect(f.isPublicAddress(a)).toBe(false);
    for (const a of ['8.8.8.8', '2607:f8b0::1']) expect(f.isPublicAddress(a)).toBe(true);
  });
  test('a public name that resolves privately is refused at connection time', (done) => {
    jest.spyOn(require('dns'), 'lookup').mockImplementation((h, o, cb) => cb(null, [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]));
    f.guardedLookup('rebind.example.org', { all: true }, (err) => {
      require('dns').lookup.mockRestore();
      expect(err.reason).toBe('not_a_public_address');
      done();
    });
  });
  test('a redirect to a private address is refused', async () => {
    const request = async (u) => (u.endsWith('robots.txt') ? { status: 404, headers: {} } : { status: 302, headers: { location: 'http://10.0.0.1/' } });
    await expect(f.createReader({ request })('https://example.org/')).rejects.toMatchObject({ reason: 'not_a_public_address' });
  });
  test('robots.txt is honoured, and an unavailable one means no', async () => {
    expect(f.robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/ok', '/private/x')).toBe(false);
    expect(f.robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/ok', '/private/ok')).toBe(true);
    expect(f.robotsAllows('User-agent: Googlebot\nDisallow: /', '/')).toBe(true);
    expect(f.robotsAllows('User-agent: *\nDisallow: /*.php$', '/a.php')).toBe(false);
    const request = async (u) => ({ status: u.endsWith('robots.txt') ? 503 : 200, headers: { 'content-type': 'text/html' }, body: 'x' });
    await expect(f.createReader({ request })('https://example.org/')).rejects.toMatchObject({ reason: 'robots_disallowed' });
  });
});

describe('the fetcher on the wire', () => {
  const http = require('http');
  const dns = require('dns');
  let server; let hits; let pages;

  beforeEach(async () => {
    hits = [];
    pages = { '/robots.txt': [404, {}, ''] };
    server = http.createServer((req, res) => {
      hits.push(req);
      const [status, headers, body] = pages[req.url] || [404, {}, ''];
      res.writeHead(status, headers);
      res.end(body);
    });
    await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await new Promise((r) => { server.close(r); });
  });

  /** Dial the local server in place of the public one; all else is the real path. */
  function reroute() {
    const real = http.get;
    jest.spyOn(http, 'get').mockImplementation((u, opts, cb) => real(
      { ...opts, lookup: undefined, host: '127.0.0.1', port: server.address().port, path: u.pathname + u.search }, cb));
  }
  const html = { 'Content-Type': 'text/html; charset=utf-8' };

  test('reads a page, follows a redirect, and sends nothing that identifies the practice', async () => {
    reroute();
    pages['/old'] = [301, { Location: '/new' }, ''];
    pages['/new'] = [200, { ...html, 'Last-Modified': 'Tue, 01 Dec 2026 00:00:00 GMT' }, '<h1>Fictional Coordination</h1>'];
    const page = await f.createReader()('http://fictional.example.org/old');
    expect(page).toEqual({
      url: 'http://fictional.example.org/new', html: '<h1>Fictional Coordination</h1>', lastModified: 'Tue, 01 Dec 2026 00:00:00 GMT',
    });
    expect(hits.map((h) => h.url)).toEqual(['/robots.txt', '/old', '/new']);
    for (const h of hits) {
      expect(h.headers['user-agent']).toBe('ReferralDirectoryReader/1.0');
      expect(h.headers.cookie || h.headers.referer || h.headers.from || h.headers.authorization).toBeUndefined();
    }
  });

  test('stops at the size limit, a non-page, an error and a redirect loop', async () => {
    reroute();
    pages['/big'] = [200, html, 'x'.repeat(1024 * 1024 + 1)];
    pages['/pdf'] = [200, { 'Content-Type': 'application/pdf' }, 'x'];
    pages['/loop'] = [302, { Location: '/loop' }, ''];
    const read = f.createReader();
    await expect(read('http://a.example.org/big')).rejects.toMatchObject({ reason: 'page_too_large' });
    await expect(read('http://a.example.org/pdf')).rejects.toMatchObject({ reason: 'not_a_web_page' });
    await expect(read('http://a.example.org/none')).rejects.toMatchObject({ reason: 'http_404' });
    await expect(read('http://a.example.org/loop')).rejects.toMatchObject({ reason: 'too_many_redirects' });
  });

  test('a redirect to a private address is refused before it is dialled', async () => {
    reroute();
    pages['/hop'] = [302, { Location: 'http://169.254.169.254/latest/' }, ''];
    await expect(f.createReader()('http://a.example.org/hop')).rejects.toMatchObject({ reason: 'not_a_public_address' });
    expect(hits.map((h) => h.url)).toEqual(['/robots.txt', '/hop']);
  });

  test('a public-looking name that resolves inside the network is never dialled', async () => {
    jest.spyOn(dns, 'lookup').mockImplementation((h, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]));
    await expect(f.createReader()('http://inside.example.org/')).rejects.toMatchObject({ reason: 'not_a_public_address' });
    expect(hits).toHaveLength(0);
  });
});
