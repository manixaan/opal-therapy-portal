'use strict';

// Test servers listen on 127.0.0.1 only. A server on every address can be given a
// port another program already holds on 127.0.0.1, and that program then answers the
// test: stray 404s and 401s (caught 28 Dec 2026: Tailscale, the Claude app).
// _listen2 because it is synchronous: supertest reads the port straight away, and
// listen(0, host) has none yet.
{
  const { Server } = require('net');
  const real = Server.prototype._listen2;
  if (typeof real === 'function' && !real.loopbackOnly) {
    Server.prototype._listen2 = function listenLoopback(address, port, type, ...rest) {
      return port === 0 && !address ? real.call(this, '127.0.0.1', 0, 4, ...rest) : real.call(this, address, port, type, ...rest);
    };
    Server.prototype._listen2.loopbackOnly = true;
  }
}
