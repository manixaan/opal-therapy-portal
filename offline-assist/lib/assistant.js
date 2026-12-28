'use strict';

/**
 * What offline Opa can do: ask, rephrase, draft a case note. One request at a
 * time, held in memory only, and never kept after the reply is returned.
 */

const path = require('path');

const BENCH = path.join(__dirname, '..', '..', 'local-ai-bench', 'lib');
const { BenchError, preflight } = require(path.join(BENCH, 'runtime.js'));
const { WORKFLOWS, buildMessages } = require(path.join(BENCH, 'workflows.js'));
const { readMac, memoryProblem } = require('./resources');

const ASK_PROMPT = `You are Opa, the Opal Therapy assistant, running offline on this laptop for an occupational
therapist. You are a small model and can be wrong. Help with wording, structure, ideas and general
questions. Use Australian English. Be brief and practical. Use plain text without markdown.
You cannot see the portal, the calendar, client records, files or the internet. If asked about them,
say so and suggest checking when back online. Never invent facts about a client, a policy, a rule,
a price or a source. If you are not sure, say so. Do not diagnose or decide on treatment.`;

const LIMITS = { ask: 4000, rephrase: 4000, case_note: 8000 };
// One size for all three. Changing it between requests makes Ollama reload the model.
const NUM_CTX = 8192;
const KEEP_ALIVE = '2m'; // then macOS gets the memory back

class Assistant {
  constructor({ runtime, entry, ollamaHome, readMemory = readMac, watchMs = 2000 }) {
    Object.assign(this, { runtime, entry, ollamaHome, readMemory, watchMs });
    this.abort = null;
  }

  get busy() { return this.abort !== null; }

  /** Is everything in place? Loads nothing. null when ready, else a reason. */
  async problem() {
    try {
      await preflight({ runtime: this.runtime, entry: this.entry, ollamaHome: this.ollamaHome });
      return null;
    } catch (e) { return e instanceof BenchError ? e.reason : 'setup_check_failed'; }
  }

  async run({ task, text, date, history = [] }) {
    if (!Object.prototype.hasOwnProperty.call(LIMITS, task)) throw new BenchError('unknown_task');
    if (typeof text !== 'string' || !text.trim()) throw new BenchError('empty_text');
    if (text.length > LIMITS[task]) throw new BenchError('text_too_long');
    if (this.busy) throw new BenchError('busy');

    const controller = new AbortController();
    this.abort = (reason) => controller.abort(reason);
    let watch = null;
    try {
      const problem = await this.problem();
      if (problem) throw new BenchError(problem);

      const { models = [] } = await this.runtime.request('GET', '/api/ps');
      const loading = !models.some((m) => m.name === this.entry.tag);
      const tight = memoryProblem(await this.readMemory(), { loading });
      if (tight) throw new BenchError(tight);

      watch = setInterval(async () => {
        if (memoryProblem(await this.readMemory(), { loading: false })) controller.abort('memory_busy');
      }, this.watchMs);

      const w = WORKFLOWS[task];
      const messages = w
        ? buildMessages(task, { source: text.trim(), header: { date: date || 'not stated', service: 'Therapy Session (OT)' } })
        : [{ role: 'system', content: ASK_PROMPT }, ...recent(history), { role: 'user', content: text.trim() }];
      const { text: raw } = await this.runtime.chat({
        model: this.entry.tag,
        messages,
        format: w && w.format,
        numCtx: NUM_CTX,
        numPredict: w ? w.numPredict : 800,
        timeoutMs: 180000,
        keepAlive: KEEP_ALIVE,
        signal: controller.signal,
      });
      return w ? w.read(raw).data : raw.trim();
    } catch (e) {
      if (e.reason === 'memory_busy') await this.unload();
      throw e;
    } finally {
      clearInterval(watch);
      this.abort = null;
    }
  }

  stop() { if (this.abort) this.abort('stopped'); }

  async unload() { await this.runtime.unload(this.entry.tag).catch(() => {}); }
}

/** The last few turns, newest kept, within a budget that leaves room to answer. */
function recent(history) {
  const out = [];
  let budget = 8000;
  for (const m of (Array.isArray(history) ? history : []).slice(-8).reverse()) {
    if (!m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string') break;
    budget -= m.content.length;
    if (budget < 0) break;
    out.unshift({ role: m.role, content: m.content });
  }
  return out;
}

module.exports = { Assistant, LIMITS };
