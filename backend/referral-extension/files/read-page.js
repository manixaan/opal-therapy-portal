'use strict';

/**
 * Reads the page in front of the person, once, when they press the button.
 * Returns plain values for them to check. It changes nothing on the page and
 * sends nothing anywhere.
 */
// eslint-disable-next-line no-unused-vars
function opalReadPage(doc, href, selected) {
  const url = new URL(href);
  const squash = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const meta = (key) => squash(doc.querySelector(`meta[property="${key}"],meta[name="${key}"]`)?.getAttribute('content'));
  const uniq = (list) => [...new Set(list.filter(Boolean))];

  // ── Text, one line per block. innerText does this; a parsed copy has none. ──
  const body = doc.body;
  let text = body.innerText;
  if (text === undefined) {
    const copy = body.cloneNode(true);
    copy.querySelectorAll('script,style,noscript,template').forEach((n) => n.remove());
    copy.querySelectorAll('p,div,li,h1,h2,h3,h4,br,section,article,td,address,footer,header').forEach((n) => n.append('\n'));
    text = copy.textContent;
  }
  text = text.slice(0, 200000);
  const lines = text.split(/\n+/).map(squash).filter(Boolean);
  const sentences = lines.flatMap((l) => l.match(/[^.!?]+[.!?]*/g) || []).map(squash);

  // ── What the site says about itself in its hidden business details ──
  const org = {};
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const walk = (n, depth) => {
        if (!n || typeof n !== 'object' || depth > 4) return;
        if (Array.isArray(n)) { n.slice(0, 50).forEach((x) => walk(x, depth + 1)); return; }
        const type = [].concat(n['@type'] || []).join(' ');
        if (/Organization|LocalBusiness|Medical|Physician|School|NGO|Corporation/i.test(type)) {
          for (const k of ['name', 'telephone', 'email', 'description']) if (!org[k] && typeof n[k] === 'string') org[k] = squash(n[k]);
          const a = [].concat(n.address || [])[0];
          if (!org.address && a) org.address = squash(typeof a === 'string' ? a : [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode].filter((x) => typeof x === 'string').join(', '));
        }
        if (n['@graph']) walk(n['@graph'], depth + 1);
      };
      walk(JSON.parse(s.textContent), 0);
    } catch (_) { /* a site's own mistake */ }
  }

  const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
  const PHONE = /(?:\+?61[\s-]?|\(?0)[2-478]\)?(?:[\s-]?\d){8}|\b1[38]00(?:[\s-]?\d){6}\b|\b13(?:[\s-]?\d){4}\b/g;
  const linked = (scheme) => [...doc.querySelectorAll(`a[href^="${scheme}" i]`)].map((a) => {
    const raw = a.getAttribute('href').slice(scheme.length).split('?')[0];
    try { return squash(decodeURIComponent(raw)); } catch (_) { return squash(raw); }
  });
  let emails = uniq([...linked('mailto:'), org.email, ...(text.match(EMAIL) || [])].map((e) => squash(e).replace(/^mailto:/i, '').toLowerCase()))
    .filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) && !/\.(png|jpe?g|gif|webp|svg)$/.test(e));
  const digits = (p) => p.replace(/\D/g, '').replace(/^61/, '0').replace(/^00/, '0');
  const seen = new Set();
  let phones = [...linked('tel:'), org.telephone, ...(text.match(PHONE) || [])].map(squash)
    .filter((p) => p && /^[\d\s()+.-]{6,40}$/.test(p) && !seen.has(digits(p)) && seen.add(digits(p)));

  // ── The company ──
  const h1 = squash(doc.querySelector('h1')?.textContent);
  const parts = squash(doc.title).split(/\s+[|–—•·-]\s+|\s*\|\s*/).filter(Boolean);
  const host = url.hostname.replace(/^www\./, '');
  const key = host.split('.')[0].replace(/[^a-z0-9]/g, '');
  const like = parts.find((p) => { const k = p.toLowerCase().replace(/[^a-z0-9]/g, ''); return k.length > 2 && (k.includes(key) || key.includes(k)); });
  let name = org.name || meta('og:site_name') || like || parts[parts.length - 1] || h1 || host;
  let website = `${url.origin}/`;
  let description = meta('description') || meta('og:description') || org.description || '';
  let address = org.address || squash(doc.querySelector('address')?.textContent);
  const abn = (text.match(/\bA\.?B\.?N\.?:?\s*(\d{2}\s?\d{3}\s?\d{3}\s?\d{3})\b/i) || [])[1] || '';
  const notes = [];

  // ── The NDIS Commission's own page about a provider ──
  const register = /(^|\.)ndiscommission\.gov\.au$/.test(url.hostname) && /^\/provider-registration\/(?!find-registered-provider)[^/]+/.test(url.pathname);
  if (register) {
    const value = (f) => {
      const el = doc.querySelector(`.field--name-field-${f}`);
      return squash(el && (el.querySelector('.field__item') || el).textContent).replace(/^[^:]{3,45}:\s*/, '');
    };
    name = h1;
    const site = value('website');
    website = site ? (/^https?:/i.test(site) ? site : `https://${site}`) : '';
    description = '';
    address = value('head-office-address').replace(/^,\s*/, '');
    // The page's other addresses belong to the Commission.
    emails = emails.filter((e) => !/ndiscommission|\.gov\.au$/.test(e));
    const phone = squash(doc.querySelector('.field--name-field-phone .field__item')?.textContent) || value('phone');
    phones = phone ? [phone] : [];
    notes.push(`NDIS registration: ${value('registration-status') || 'not shown'}`);
    const from = lines.findIndex((l) => /^approved registration groups$/i.test(l));
    const to = lines.findIndex((l, i) => i > from && /^outlets$/i.test(l));
    if (from >= 0) notes.push(`Registered for: ${lines.slice(from + 1, to > from ? to : from + 12).join('; ')}`.slice(0, 700));
  }

  // ── What they do ──
  const top = `${doc.title} ${h1} ${description} ${register ? notes.join(' ') : ''}`;
  const ROLES = [
    ['support_coordinator', /support coordinat|coordinating or managing life stages/gi], ['plan_manager', /plan manage(?:ment|r)/gi],
    ['recovery_coach', /recovery coach/gi], ['local_area_coordinator', /local area coordinat/gi],
    ['health_service', /\bhospital\b|health service/gi], ['gp', /general practi(?:ce|tioner)|\bGPs?\b|medical (?:centre|practice|clinic)/g],
    ['education', /\bschool\b|\bcollege\b/gi], ['allied_health', /physiotherap|speech (?:patholog|therap)|psycholog|allied health/gi],
    ['disability_provider', /\bNDIS\b|disability/g],
  ];
  const count = (s, re) => (s.match(re) || []).length;
  // "NDIS" is on nearly every page here, so it decides only when nothing else does.
  const scored = ROLES.map(([k, re]) => [k, (count(top, re) * 5 + Math.min(count(text, re), 5)) * (k === 'disability_provider' ? 0.2 : 1)]);
  const best = scored.reduce((a, b) => (b[1] > a[1] ? b : a), ['other', 0.5]);

  const AREAS = {
    kununurra: /\bKununurra\b/i, halls_creek: /\bHalls Creek\b/i, derby: /\bDerby\b/, broome: /\bBroome\b|\bCable Beach\b/i, fitzroy_crossing: /\bFitzroy Crossing\b/i,
    wheatbelt: /\bWheatbelt\b/i, peel: /\bPeel\b|\bMandurah\b/, north_of_river: /\bnorth(?:ern)? (?:of the river|suburbs)\b|\bJoondalup\b/i,
    south_of_river: /\bsouth(?:ern)? (?:of the river|suburbs)\b|\bRockingham\b/i, central_perth: /\b(?:central|east|west) Perth\b|\bPerth CBD\b/i,
    albany: /\bAlbany\b(?! (?:Highway|Hwy))/i, south_west: /\bSouth[- ]West (?:region|WA\b|of W)/i, goldfields: /\bGoldfields\b/i, mid_west: /\bMid[- ]?West (?:region|WA\b|of W)/i, pilbara: /\bPilbara\b/i,
  };
  const areas = Object.keys(AREAS).filter((k) => AREAS[k].test(text));
  const ot = sentences.find((s) => /occupational therap/i.test(s) && s.length <= 400) || '';

  // ── The pages worth coming back to ──
  const find = (re) => {
    const a = [...doc.querySelectorAll('a[href]')].find((x) => re.test(squash(x.textContent)) && /^https?:/.test(x.href || ''));
    if (!a) return '';
    const u = new URL(a.href);
    return `${u.origin}${u.pathname}`;
  };
  const referral = register ? '' : find(/\brefer(?:ral|rals)?\b/i);
  const contact = register ? '' : find(/^contact\b/i);
  if (address) notes.push(`Address: ${address}`.slice(0, 250));
  if (abn && !register) notes.push(`ABN: ${abn}`);
  if (register) notes.push(`ABN: ${squash(doc.querySelector('.field--name-field-abn')?.textContent).replace(/\D/g, '')}`);
  if (referral) notes.push(`Referral page: ${referral}`);
  if (contact) notes.push(`Contact page: ${contact}`);
  if (squash(selected)) notes.unshift(squash(selected).slice(0, 600));

  return {
    name: squash(name).slice(0, 200), website, page: `${url.origin}${url.pathname}`, pageTitle: squash(doc.title).slice(0, 150),
    description: description.slice(0, 500), emails: emails.slice(0, 6), phones: phones.slice(0, 6), role: best[0], areas, ot, notes, register,
  };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { opalReadPage };
