'use strict';

/**
 * OPAL ASSIST — organising the side panel's chats: pin, rename, move.
 *
 *   PATCH /api/assist/conversations/:id         { pinned }
 *   PUT   /api/assist/conversations/:id/title   { title, known, ... }
 *   POST  /api/assist/conversations/:id/move    { clientRef | null, known }
 *
 * Mounted by assist-routes.js behind its sign-in and role guard. None of them
 * calls a model, and none of them extends a chat's 30 days.
 *
 * RENAME. A title someone types can hold a name, so it is treated like a
 * message: names become tokens before it is stored. The numbering is
 * offline-chats' (from 101, avoiding every token already in the chat), because
 * the browser renaming a chat may not be the one that wrote it, and handing out
 * [CLIENT_1] afresh could make one token mean two people.
 *
 * MOVE. In a client chat [CLIENT_1] IS the chat's client. Refiling a chat whose
 * text already says [CLIENT_1] would silently make it about someone else, or
 * (moved to General) drop the server's own hold on who that is and the
 * caseload rule with it. So a chat that names a client can only be in that
 * client's folder. Anything else is refused, with the reason.
 */

const { hideNames, storable, tokensIn } = require('./offline-chats');

const CLIENT_TOKEN = 'CLIENT_1';
const MAX_TITLE = 80;
const TOKEN_NAME = /^[A-Z][A-Z0-9_]*$/;

const REFUSED = {
  named: 'This chat already mentions its client, so it has to stay in their folder. Start a new chat instead.',
  other: 'This chat is already about a different client, so it can’t go in this folder. Start a new chat for this client instead.',
  unknown: 'This chat mentions a client, and this browser can’t tell which one. Move it from the browser it was written in.',
};

/**
 * May this chat be filed under `to` (a client ref, or null for General)?
 * @returns null when it may, else a key of REFUSED.
 */
function moveRefusal({ from, to, namesClient, known }) {
  if (from && namesClient) return 'named';
  if (!to) return null;
  // The old client was only pinned by the folder; nothing in the text says so.
  const list = known.filter((k) => !from || k.ref !== from);
  if (list.some((k) => (k.token === CLIENT_TOKEN) !== (k.ref === to))) return 'other';
  if (namesClient && !list.some((k) => k.token === CLIENT_TOKEN)) return 'unknown';
  return null;
}

const entries = (list) => (Array.isArray(list) ? list.filter((k) => k && typeof k === 'object' && TOKEN_NAME.test(String(k.token || ''))).slice(0, 200) : []);
const words = (list) => (Array.isArray(list) ? list.filter((w) => typeof w === 'string').slice(0, 50) : []);

/** SQL: does the text of conversation `c` say [CLIENT_1]? */
const NAMES_CLIENT = `(position('[${CLIENT_TOKEN}]' in COALESCE(c.title, '')) > 0 OR EXISTS (SELECT 1 FROM assist_messages m WHERE m.conversation_id = c.id AND position('[${CLIENT_TOKEN}]' in m.content) > 0))`;

function mount(router, { pool, safe, ownConversation, authoriseClient, clientResolvable, withClient, audit, NO_CLIENT_CHECK }) {
  router.patch('/api/assist/conversations/:id', safe(async (req, res) => {
    const conversation = await ownConversation(req, res, req.params.id);
    if (!conversation) return;
    const pinned = req.body && req.body.pinned;
    if (typeof pinned !== 'boolean') return res.status(400).json({ error: 'invalid_request' });
    await pool.query('UPDATE assist_conversations SET pinned_at = CASE WHEN $3 THEN COALESCE(pinned_at, NOW()) END WHERE id = $1 AND user_id = $2', [conversation.id, req.user.id, pinned]);
    res.json({ ok: true, pinned });
  }));

  router.put('/api/assist/conversations/:id/title', safe(async (req, res) => {
    const conversation = await ownConversation(req, res, req.params.id);
    if (!conversation) return;
    const b = req.body || {};
    const title = typeof b.title === 'string' ? b.title.replace(/[\0\s]+/g, ' ').trim() : '';
    if (!title || title.length > MAX_TITLE) return res.status(400).json({ error: 'invalid_title', answer: `A chat name needs 1 to ${MAX_TITLE} characters.` });
    const ref = conversation.client_ref || null;
    const known = withClient(entries(b.known), ref);
    if (!known) return res.status(400).json({ error: 'client_token_conflict', answer: 'This chat’s client is out of step in this browser. Open the chat, then try again.' });
    if (ref && !(await clientResolvable(ref))) return res.status(503).json({ error: 'client_unresolvable', answer: NO_CLIENT_CHECK });
    const { rows } = await pool.query('SELECT content FROM assist_messages WHERE conversation_id = $1', [conversation.id]);
    const taken = new Set(rows.flatMap((r) => [...tokensIn(r.content)]));
    // What the chat's own references say wins over the browser's memory of them.
    const stored = entries(conversation.offline_tokens);
    const all = [...stored, ...known.filter((k) => !stored.some((s) => s.token === k.token))];
    const ask = { texts: [title], known: all, taken, confirmedNames: words(b.confirmedNames), ignoredWords: words(b.ignoredWords) };
    let r = await hideNames({ ...ask, taken: new Set(taken) });
    if (b.reviewed === true || (r.status === 'review' && !r.words.length && !r.listMissing)) r = await hideNames({ ...ask, reviewed: true });
    if (r.status === 'review') return res.json({ status: 'review', words: r.words, listMissing: r.listMissing, notFound: r.notFound });
    if (r.status !== 'clean') return res.status(422).json({ error: 'identifiers_present', answer: 'That name still contains a person’s name or contact detail. Try different words.' });
    const saved = r.texts[0].slice(0, 120).replace(/\[[A-Z0-9_]*$/, '').trim();
    // So another browser can put the names back too: references only, never a name.
    const used = tokensIn(saved);
    const extra = storable(r.known).filter((k) => used.has(k.token) && k.ref !== ref && !stored.some((s) => s.token === k.token));
    await pool.query('UPDATE assist_conversations SET title = $3, offline_tokens = $4 WHERE id = $1 AND user_id = $2',
      [conversation.id, req.user.id, saved, extra.length ? JSON.stringify([...stored, ...extra]) : (conversation.offline_tokens ? JSON.stringify(conversation.offline_tokens) : null)]);
    await audit(req, 'assist.conversation_renamed', conversation.id, { hiddenCount: r.hiddenCount });
    res.json({ status: 'ok', title: saved, names: r.names, known: r.known });
  }));

  router.post('/api/assist/conversations/:id/move', safe(async (req, res) => {
    const conversation = await ownConversation(req, res, req.params.id);
    if (!conversation) return;
    const b = req.body || {};
    if (b.clientRef !== null && typeof b.clientRef !== 'string') return res.status(400).json({ error: 'invalid_client', answer: 'Choose where to move this chat.' });
    const from = conversation.client_ref || null;
    const to = b.clientRef;
    if (from === to) return res.json({ ok: true, clientRef: to });
    // Both ends must be the caller's clients today: a chat can't be taken out
    // of the folder of a client they no longer see.
    if (from && !(await authoriseClient(req, res, from))) return;
    if (to && !(await authoriseClient(req, res, to))) return;
    if (to && !(await clientResolvable(to))) return res.status(503).json({ error: 'client_unresolvable', answer: NO_CLIENT_CHECK });

    const client = await pool.connect();
    let refusal; let moved = 0;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT c.offline_tokens, ${NAMES_CLIENT} AS names_client FROM assist_conversations c WHERE c.id = $1 AND c.user_id = $2 AND c.client_ref IS NOT DISTINCT FROM $3 FOR UPDATE OF c`,
        [conversation.id, req.user.id, from]);
      if (rows.length) {
        const known = [...entries(b.known), ...entries(rows[0].offline_tokens)];
        refusal = moveRefusal({ from, to, namesClient: rows[0].names_client, known });
        if (!refusal) moved = (await client.query('UPDATE assist_conversations SET client_ref = $2 WHERE id = $1', [conversation.id, to])).rowCount;
      }
      await client.query(moved ? 'COMMIT' : 'ROLLBACK');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { client.release(); }
    if (refusal) return res.status(409).json({ error: 'chat_cannot_move', code: refusal, answer: REFUSED[refusal] });
    if (!moved) return res.status(409).json({ error: 'chat_changed', answer: 'This chat has just changed. Try again.' });
    await audit(req, 'assist.conversation_moved', conversation.id, { from: from ? 'client' : 'general', to: to ? 'client' : 'general' });
    res.json({ ok: true, clientRef: to });
  }));
}

module.exports = { mount, moveRefusal, NAMES_CLIENT, MAX_TITLE };
