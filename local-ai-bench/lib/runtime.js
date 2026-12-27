'use strict';

/**
 * LOCAL RUNTIME CLIENT — talks to Ollama's HTTP API on 127.0.0.1 and nothing
 * else. There is no host option, no fallback, no retry against another
 * runtime, and no way to download a model from here.
 *
 * A loopback URL does not by itself prove local inference: Ollama can forward
 * a "cloud" model to its own servers from behind 127.0.0.1. So preflight()
 * inspects the installed model, and chat() aborts if any chunk names a remote.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const HOST = '127.0.0.1';
const ALLOWED = new Set(['GET /api/version', 'GET /api/tags', 'GET /api/ps', 'POST /api/chat']);
const CLOUD_NAME = /(?:^|[:-])cloud$/i;
const MIN_VERSION = '0.34.2'; // see docs/LOCAL_AI_FEASIBILITY.md, "Security"
const MIN_WEIGHTS_BYTES = 100 * 1024 * 1024; // a cloud entry is a tiny stub

class BenchError extends Error {
  constructor(reason) { super(reason); this.name = 'BenchError'; this.reason = reason; }
}

const isRemote = (o) => Boolean(o && (o.remote_host || o.remote_model));

function versionAtLeast(have, want) {
  // A pre-release build is not evidence that a fix is present.
  if (!/^\d+\.\d+\.\d+$/.test(String(have))) return false;
  const a = have.split('.').map(Number);
  const b = want.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

class LocalRuntime {
  constructor({ port = 11434 } = {}) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BenchError('invalid_port');
    this.port = port;
    // An explicit agent: the global one may honour HTTP_PROXY.
    this.agent = new http.Agent({ keepAlive: false });
  }

  /** Streams NDJSON lines to onLine; resolves when the response ends. */
  request(method, route, body, { onLine, timeoutMs = 10000, signal } = {}) {
    if (!ALLOWED.has(`${method} ${route}`)) return Promise.reject(new BenchError(`route_not_allowed:${route}`));
    return new Promise((resolve, reject) => {
      const payload = body ? Buffer.from(JSON.stringify(body)) : null;
      const fail = (reason) => { clearTimeout(timer); req.destroy(); reject(new BenchError(reason)); };
      if (signal && signal.aborted) { reject(new BenchError(String(signal.reason))); return; }
      const req = http.request({
        host: HOST, port: this.port, path: route, method, agent: this.agent,
        headers: payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {},
      }, (res) => {
        // Never followed. A redirect is how loopback becomes somewhere else.
        if (res.statusCode >= 300 && res.statusCode < 400) return fail('redirect_refused');
        if (res.statusCode !== 200) return fail(`http_${res.statusCode}`);
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (d) => {
          buf += d;
          let nl;
          while (onLine && (nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            try { onLine(JSON.parse(line)); } catch (e) {
              return fail(e instanceof BenchError ? e.reason : 'malformed_stream');
            }
          }
          return undefined;
        });
        res.on('error', () => fail('stream_interrupted'));
        res.on('aborted', () => fail('stream_interrupted'));
        res.on('end', () => {
          clearTimeout(timer);
          if (onLine) {
            try { if (buf.trim()) onLine(JSON.parse(buf)); } catch (e) {
              return fail(e instanceof BenchError ? e.reason : 'malformed_stream');
            }
            return resolve(null);
          }
          try { return resolve(JSON.parse(buf)); } catch { return fail('malformed_response'); }
        });
        return undefined;
      });
      const timer = setTimeout(() => fail('timeout'), timeoutMs);
      // Closing the connection is also what makes Ollama stop generating.
      if (signal) signal.addEventListener('abort', () => fail(String(signal.reason)), { once: true });
      req.on('error', (e) => fail(e.code === 'EGRESS_BLOCKED' ? 'egress_blocked' : 'runtime_unreachable'));
      if (payload) req.write(payload);
      req.end();
    });
  }

  /**
   * One chat call. Returns text plus timings, or throws. Text from a call
   * that fails for any reason is discarded, never returned as a partial.
   */
  async chat({ model, messages, format, numCtx, numPredict, timeoutMs = 300000, keepAlive = '5m', signal }) {
    if (CLOUD_NAME.test(model)) throw new BenchError('cloud_model_refused');
    // Deliberately pessimistic (3 chars/token). Ollama can drop the start of
    // an over-long prompt without an error, and here that is the safety rules.
    const estimate = Math.ceil((messages.reduce((n, m) => n + m.content.length, 0)
      + (format ? JSON.stringify(format).length : 0)) / 3);
    if (estimate + numPredict > numCtx) throw new BenchError(`context_overflow:${estimate + numPredict}>${numCtx}`);

    let text = '';
    let last = null;
    let ttftMs = null;
    const t0 = process.hrtime.bigint();
    const since = () => Number(process.hrtime.bigint() - t0) / 1e6;
    await this.request('POST', '/api/chat', {
      model,
      messages,
      stream: true,
      think: false,
      ...(format ? { format } : {}),
      keep_alive: keepAlive,
      options: { temperature: 0, seed: 7, num_ctx: numCtx, num_predict: numPredict },
    }, {
      timeoutMs,
      signal,
      onLine: (o) => {
        if (o.error) throw new BenchError('runtime_error');
        if (isRemote(o)) throw new BenchError('remote_inference_detected');
        const delta = (o.message && o.message.content) || '';
        if (delta && ttftMs === null) ttftMs = since();
        text += delta;
        if (o.done) last = o;
      },
    });
    const wallMs = since();
    if (!last) throw new BenchError('incomplete_response');
    if (last.done_reason === 'length') throw new BenchError('output_truncated');
    if (!text.trim()) throw new BenchError('empty_response');

    const ms = (ns) => (Number.isFinite(ns) ? ns / 1e6 : null);
    const rate = (n, ns) => (n > 0 && ns > 0 ? n / (ns / 1e9) : null);
    return {
      text,
      metrics: {
        wallMs,
        ttftMs,
        loadMs: ms(last.load_duration),
        promptTokens: last.prompt_eval_count ?? null,
        // Present only on newer versions. Non-zero means the prompt rate
        // below covers the uncached part only.
        promptCachedTokens: last.prompt_eval_cached_count ?? null,
        promptTokensPerSec: rate(last.prompt_eval_count - (last.prompt_eval_cached_count || 0), last.prompt_eval_duration),
        outputTokens: last.eval_count ?? null,
        outputTokensPerSec: rate(last.eval_count, last.eval_duration),
      },
    };
  }

  /** Ask Ollama to drop the model (and the prompt cache with it) from memory. */
  unload(model) {
    return this.request('POST', '/api/chat', { model, messages: [], keep_alive: 0, stream: false });
  }
}

/**
 * Refuse to run unless the setup looks local. Every check fails closed.
 * Returns facts to record with the results; throws on the first failure.
 */
async function preflight({ runtime, entry, ollamaHome }) {
  if (!entry) throw new BenchError('model_not_in_manifest');
  if (CLOUD_NAME.test(entry.tag)) throw new BenchError('cloud_model_refused');
  if (entry.approved !== true || !/^[0-9a-f]{64}$/.test(entry.digest || '')) {
    throw new BenchError('model_not_approved');
  }

  // Config file, not the env var: the file can be checked from here.
  let config;
  try {
    config = JSON.parse(fs.readFileSync(path.join(ollamaHome, 'server.json'), 'utf8'));
  } catch { throw new BenchError('cloud_not_disabled'); }
  if (config.disable_ollama_cloud !== true) throw new BenchError('cloud_not_disabled');

  const { version } = await runtime.request('GET', '/api/version');
  if (!versionAtLeast(version, MIN_VERSION)) throw new BenchError(`ollama_version_too_old:${version}`);

  const { models } = await runtime.request('GET', '/api/tags');
  if (!Array.isArray(models)) throw new BenchError('malformed_response');
  // ANY remote model means cloud was in use on this machine. Stop and look.
  if (models.some((m) => isRemote(m) || CLOUD_NAME.test(m.name || ''))) throw new BenchError('cloud_model_present');
  const installed = models.find((m) => m.name === entry.tag);
  if (!installed) throw new BenchError('model_not_installed');
  if (!(installed.size >= MIN_WEIGHTS_BYTES)) throw new BenchError('model_has_no_local_weights');
  if (String(installed.digest).replace(/^sha256:/, '') !== entry.digest) throw new BenchError('model_digest_mismatch');

  // The file says what was asked for; the log says what the server did.
  let cloudOffInLog = 'unconfirmed';
  try {
    const seen = fs.readFileSync(path.join(ollamaHome, 'logs', 'server.log'), 'utf8')
      .match(/Ollama cloud disabled: (true|false)/g);
    if (seen) cloudOffInLog = seen[seen.length - 1].endsWith('true') ? 'confirmed' : 'contradicted';
  } catch { /* no log when started with `ollama serve` in a terminal */ }
  if (cloudOffInLog === 'contradicted') throw new BenchError('cloud_not_disabled');

  return { version, digest: entry.digest, sizeBytes: installed.size, cloudOffInLog };
}

module.exports = { LocalRuntime, BenchError, preflight, versionAtLeast, HOST, MIN_VERSION };
