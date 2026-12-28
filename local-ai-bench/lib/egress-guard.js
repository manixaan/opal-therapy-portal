'use strict';

/**
 * IN-PROCESS EGRESS GUARD — the bench process may only open sockets to
 * literal loopback addresses. Hostnames are refused, `localhost` included,
 * because a name is a lookup and a lookup can be redirected.
 *
 * WHAT THIS DOES NOT DO: it cannot see Ollama. Ollama is a separate process
 * with its own network access, so a clean count here is NOT proof that a
 * prompt stayed on the laptop. That proof is the OS-level check in README.md.
 */

const net = require('net');
const dns = require('dns');
const dgram = require('dgram');

const isLoopback = (h) => typeof h === 'string'
  && (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) || h === '::1');

let installed = null;

function install() {
  if (installed) return installed;
  const state = { blocked: 0 };
  const refuse = (what) => {
    state.blocked += 1;
    const err = new Error(`egress_blocked:${what}`);
    err.code = 'EGRESS_BLOCKED';
    throw err;
  };

  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guarded(...args) {
    // Node passes an already-normalised [options, cb] array internally.
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const opts = first && typeof first === 'object'
      ? first
      : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };
    if (opts.path) refuse('unix_socket');
    if (!isLoopback(opts.host)) refuse('non_loopback_address');
    return connect.apply(this, args);
  };

  const block = (obj, names, label) => names.forEach((n) => {
    if (typeof obj[n] === 'function') obj[n] = () => refuse(label);
  });
  const dnsNames = Object.keys(dns).filter((n) => /^(lookup|resolve|reverse)/.test(n));
  const { lookup } = dns;
  block(dns, dnsNames, 'dns');
  // Listening on 127.0.0.1 goes through dns.lookup too. A literal address
  // needs no query, so that one case is let through.
  dns.lookup = (host, ...rest) => (isLoopback(host) ? lookup(host, ...rest) : refuse('dns'));
  block(dns.promises, dnsNames, 'dns');
  block(dgram.Socket.prototype, ['send', 'connect'], 'udp');

  installed = state;
  return state;
}

module.exports = { install, isLoopback };
