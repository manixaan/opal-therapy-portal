'use strict';

/**
 * response-compression.js — the shell and its scripts are compressed; a
 * Server-Sent Events stream and a no-transform response never are.
 */

const express = require('express');
const request = require('supertest');
const { responseCompression } = require('../response-compression');

function buildApp() {
  const app = express();
  app.use(responseCompression);
  const big = 'x'.repeat(50 * 1024);
  app.get('/page', (req, res) => res.type('html').send(`<html>${big}</html>`));
  app.get('/script.js', (req, res) => res.type('application/javascript').send(big));
  app.get('/tiny', (req, res) => res.json({ ok: true }));
  app.get('/sse', (req, res) => {
    res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(`event: a\ndata: ${big}\n\n`);
    res.end();
  });
  app.get('/raw', (req, res) => res.set('Cache-Control', 'no-transform').type('html').send(big));
  return app;
}

describe('response compression', () => {
  const app = buildApp();
  const gz = { 'Accept-Encoding': 'gzip' };

  test('a large page and a script are gzipped and still read back whole', async () => {
    const page = await request(app).get('/page').set(gz);
    expect(page.headers['content-encoding']).toBe('gzip');
    expect(page.text.length).toBe(50 * 1024 + 13);
    const js = await request(app).get('/script.js').set(gz);
    expect(js.headers['content-encoding']).toBe('gzip');
  });

  test('a body under 1 KB is left alone', async () => {
    const r = await request(app).get('/tiny').set(gz);
    expect(r.headers['content-encoding']).toBeUndefined();
  });

  test('a Server-Sent Events stream is never compressed', async () => {
    const r = await request(app).get('/sse').set(gz);
    expect(r.headers['content-encoding']).toBeUndefined();
  });

  test('Cache-Control: no-transform is honoured', async () => {
    const r = await request(app).get('/raw').set(gz);
    expect(r.headers['content-encoding']).toBeUndefined();
  });

  test('a client that asks for no compression gets none', async () => {
    const r = await request(app).get('/page').set('Accept-Encoding', 'identity');
    expect(r.headers['content-encoding']).toBeUndefined();
  });
});
