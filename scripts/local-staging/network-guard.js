'use strict';

/**
 * Preloaded (node --require) into every process of the local staging copy.
 *   1. Outbound connections may only go to this machine. Splose, Microsoft,
 *      Xero, Google, AWS and Azure are unreachable whatever a flag says.
 *   2. Servers listen on 127.0.0.1 only, so nothing is exposed to the network.
 */

const net = require('net');

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3})$/i;

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  // net.connect() passes its already-normalised [options, callback] array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const opts = first !== null && typeof first === 'object'
    ? first
    : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };
  const isUnixSocket = !!opts.path || (typeof first === 'string' && !/^\d+$/.test(first));
  const host = opts.host || 'localhost';
  if (!isUnixSocket && !LOOPBACK.test(host)) {
    const err = new Error(`local staging: outbound connection to ${host} blocked`);
    err.code = 'ECONNREFUSED';
    process.nextTick(() => this.destroy(err));
    return this;
  }
  return realConnect.apply(this, args);
};

const realListen = net.Server.prototype.listen;
net.Server.prototype.listen = function loopbackListen(...args) {
  const first = args[0];
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    if (typeof args[1] === 'string') args[1] = '127.0.0.1';
    else args.splice(1, 0, '127.0.0.1');
  } else if (first && typeof first === 'object' && first.port !== undefined && !first.path) {
    args[0] = { ...first, host: '127.0.0.1' };
  }
  return realListen.apply(this, args);
};
