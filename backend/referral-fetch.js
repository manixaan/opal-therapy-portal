'use strict';

/**
 * REFERRAL PROGRAM — reading one public web page, safely.
 *
 * Staff type the address, and the server fetches it from inside the practice's
 * network. So this refuses anything that is not a public web server on a
 * standard port, and checks the address it is ACTUALLY connecting to rather
 * than looking the name up twice (DNS rebinding). Redirects are followed by
 * hand and re-checked. robots.txt is respected.
 */

const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');

const USER_AGENT = 'ReferralDirectoryReader/1.0';
const AGENT_TOKEN = 'referraldirectoryreader';
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 3;

const blocked = new net.BlockList();
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  // Azure's platform address (DNS, health probes, instance agents) is public-looking.
  ['168.63.129.16', 32],
]) blocked.addSubnet(addr, bits, 'ipv4');

/** IPv6: only global unicast (2000::/3), minus ranges that embed or tunnel IPv4. */
const global6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const blocked6 = new net.BlockList();
for (const [addr, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blocked6.addSubnet(addr, bits, 'ipv6');
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) return global6.check(address, 'ipv6') && !blocked6.check(address, 'ipv6');
  return false;
}

class FetchRefused extends Error {
  constructor(reason) { super(reason); this.code = 'FETCH_REFUSED'; this.reason = reason; }
}

/** The lookup the socket itself uses, so what is checked is what is dialled. */
function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, list) => {
    if (err) return callback(new FetchRefused('address_not_found'));
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) {
      return callback(new FetchRefused('not_a_public_address'));
    }
    if (options && options.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (_) { throw new FetchRefused('invalid_address'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new FetchRefused('not_http');
  if (u.username || u.password) throw new FetchRefused('credentials_in_address');
  if (u.port) throw new FetchRefused('non_standard_port');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) ? !isPublicAddress(host) : !host.includes('.')) throw new FetchRefused('not_a_public_address');
  return u;
}

function requestOnce(url, accept) {
  const u = checkUrl(url);
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const req = (u.protocol === 'https:' ? https : http).get(u, {
      lookup: guardedLookup,
      agent: false,
      headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Encoding': 'identity' },
    }, (res) => {
      const chunks = [];
      let size = 0;
      const deliver = () => finish(resolve, {
        status: res.statusCode, headers: res.headers, url: u.toString(),
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { finish(reject, new FetchRefused('page_too_large')); req.destroy(); return; }
        chunks.push(c);
      });
      res.on('end', deliver);
      res.on('error', () => finish(reject, new FetchRefused('connection_failed')));
    });
    // A whole-request deadline: a socket timeout alone never fires for a
    // server that dribbles one byte at a time.
    const timer = setTimeout(() => { finish(reject, new FetchRefused('timed_out')); req.destroy(); }, TIMEOUT_MS);
    req.on('error', (e) => finish(reject, e instanceof FetchRefused ? e : new FetchRefused('connection_failed')));
  });
}

/** robots.txt: the group naming us, else `*`; the longest matching rule wins. */
function robotsAllows(body, path) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const line of String(body || '').split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (current && (key === 'allow' || key === 'disallow') && value) current.rules.push({ allow: key === 'allow', value });
    }
  }
  let mine = groups.filter((g) => g.agents.includes(AGENT_TOKEN));
  if (!mine.length) mine = groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const r of mine.flatMap((g) => g.rules)) {
    if (!matchesRule(r.value, path)) continue;
    if (!best || r.value.length > best.value.length || (r.value.length === best.value.length && r.allow)) best = r;
  }
  return !best || best.allow;
}

/** `*` wildcard and `$` anchor, walked with indexOf rather than a built regex. */
function matchesRule(rule, path) {
  const anchored = rule.endsWith('$');
  const parts = (anchored ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (let i = 1; i < parts.length; i += 1) {
    if (anchored && i === parts.length - 1) return path.length - parts[i].length >= at && path.endsWith(parts[i]);
    const hit = path.indexOf(parts[i], at);
    if (hit < 0) return false;
    at = hit + parts[i].length;
  }
  return !anchored || at === path.length;
}

/** One reader per run: robots.txt is fetched once per origin. */
function createReader({ request = requestOnce } = {}) {
  const robots = new Map();

  async function allowed(u) {
    if (!robots.has(u.origin)) {
      let rule;
      try {
        let res = await request(`${u.origin}/robots.txt`, 'text/plain');
        for (let i = 0; i < MAX_REDIRECTS && res.status >= 300 && res.status < 400 && res.headers.location; i += 1) {
          res = await request(checkUrl(new URL(res.headers.location, res.url).toString()).toString(), 'text/plain');
        }
        if (res.status >= 200 && res.status < 300) rule = (p) => robotsAllows(res.body, p);
        // No robots file means no restriction; a server error means "ask later".
        else rule = () => res.status >= 400 && res.status < 500 && res.status !== 429;
      } catch (e) {
        if (['not_a_public_address', 'address_not_found'].includes(e.reason)) throw e;
        rule = () => false;
      }
      robots.set(u.origin, rule);
    }
    return robots.get(u.origin)(u.pathname + u.search);
  }

  return async function readPage(raw) {
    let url = raw;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const u = checkUrl(url);
      if (!(await allowed(u))) throw new FetchRefused('robots_disallowed');
      const res = await request(u.toString(), 'text/html,application/xhtml+xml');
      if (res.status >= 300 && res.status < 400 && res.headers.location) {
        try { url = new URL(res.headers.location, u).toString(); } catch (_) { throw new FetchRefused('invalid_address'); }
        continue;
      }
      if (res.status !== 200) throw new FetchRefused(`http_${res.status}`);
      if (!/^\s*(text\/html|application\/xhtml\+xml)/i.test(res.headers['content-type'] || '')) throw new FetchRefused('not_a_web_page');
      return { url: u.toString(), html: res.body, lastModified: res.headers['last-modified'] || null };
    }
    throw new FetchRefused('too_many_redirects');
  };
}

module.exports = { createReader, isPublicAddress, checkUrl, robotsAllows, guardedLookup, FetchRefused };
