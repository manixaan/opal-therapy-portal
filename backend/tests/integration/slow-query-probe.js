'use strict';
// TEMPORARY (draft PR only): prints the full plan of any read over 200 ms, right after it was slow.
const { Client } = require('pg');
const orig = Client.prototype.query;
let shown = 0; const tally = {};
Client.prototype.query = function (a, b, c) {
  const text = typeof a === 'string' ? a : a && a.text;
  if (!text || typeof b === 'function' || typeof c === 'function' || (a && a.submit)) return orig.call(this, a, b, c);
  const vals = Array.isArray(b) ? b : (a && a.values) || [], self = this;
  return (async () => {
    const t = process.hrtime.bigint(), r = await orig.call(self, a, b), ms = Number(process.hrtime.bigint() - t) / 1e6;
    if (ms > 200 && /^\s*(SELECT|WITH)/i.test(text)) {
      const k = text.replace(/\s+/g, ' ').slice(0, 90); (tally[k] = tally[k] || []).push(Math.round(ms));
      if (shown < 6) {
        shown += 1;
        try {
          const e = await orig.call(self, 'EXPLAIN (ANALYZE, BUFFERS, SETTINGS, SUMMARY) ' + text, vals);
          process.stderr.write(`[probe] ${Math.round(ms)} ms: ${k}\n` + e.rows.map((x) => '[probe]   ' + x['QUERY PLAN']).join('\n') + '\n');
        } catch (x) { process.stderr.write('[probe] no plan: ' + x.message + '\n'); }
      }
    }
    return r;
  })();
};
const began = Date.now();
afterAll(() => { process.stderr.write('[probe] file ' + Math.round((Date.now() - began) / 1000) + ' s; slow reads: ' + JSON.stringify(tally) + '\n'); });
