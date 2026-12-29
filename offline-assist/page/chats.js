'use strict';

/**
 * Saved chats: the PIN, then the chats. Names and text live in this page only
 * while the copy is open, and are cleared when it locks. Names and typed words
 * are shown as plain text; an answer is laid out by assist-format.js, which
 * escapes every word and adds only its own tags.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const LIMIT = { ask: 4000, rephrase: 4000, case_note: 8000 };
  const HINT = { ask: 'Ask a question, or carry on with this chat', rephrase: 'Paste the text to reword', case_note: 'Type or paste your rough session notes' };
  const WHY = {
    online: 'You’re online. You can read here, but use Opal Assist to ask: it’s the better AI.',
    unknown_connection: 'Checking the connection…',
    never_authorised: 'The offline AI hasn’t been turned on for this Mac yet. Connect to the internet once to check.',
    switched_off_by_practice: 'Your practice has turned the offline AI off.',
    authorisation_expired: 'The offline AI is paused: this Mac hasn’t connected for a week, or its clock has changed.',
    record_not_saved: 'This Mac couldn’t save the record that AI was used, so it didn’t start. The disk may be full.',
    memory_busy: 'Your Mac is low on memory. Close an app or some browser tabs and try again.',
    busy: 'The offline AI is still working on the last one.',
    stopped: 'Stopped.', text_too_long: 'That’s too long. Try it in smaller parts.', empty_text: 'Type something first.',
    timeout: 'That took too long. Try a shorter piece of text.', output_truncated: 'The answer got too long to finish. Try a shorter piece of text.',
    malformed_output: 'The answer came out garbled, so it was discarded. Please try again.', malformed_stream: 'The answer came out garbled, so it was discarded. Please try again.',
    unreachable: 'The offline helper isn’t running on this Mac. Please tell your administrator.',
    pin_length: 'Use at least 6 characters.', pin_easy: 'That PIN is too easy to guess. Try another.', pin_differs: 'Those two don’t match.',
    link_expired: 'That set-up has expired. Start it again from Opal Assist.', portal_unreachable: 'The portal can’t be reached. Try again when you’re online.',
    already_here: 'You already have saved chats on this Mac with work that hasn’t been sent. Open those first.',
    paused: 'Your practice has paused saved chats, or your account needs a new password. The copy is safe, but can’t be opened until this Mac connects and that’s sorted out.',
    clock_changed: 'This Mac’s clock looks wrong, so the chats can’t be opened. Correct the date and time.', keychain_unavailable: 'This Mac’s Keychain didn’t answer. Unlock it, or sign out of the Mac and back in, then try again.',
    no_copy: 'Those saved chats are no longer on this Mac.', copy_damaged: 'The saved copy is damaged and can’t be read. Please tell your administrator.',
  };
  const REMOVED = {
    ended: 'the Mac was unlinked, the password changed, or the account’s access ended', expired: 'the Mac didn’t connect for 7 days',
    too_many: 'the PIN was wrong too many times', forgotten: 'someone chose “Forgot PIN” on this Mac',
  };
  const why = (r) => WHY[r] || 'Something isn’t working on this Mac. Please tell your administrator. (' + String(r).slice(0, 40) + ')';

  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  const fromAssist = location.pathname === '/assist';
  const arrived = Date.now();
  let sawOutage = false; let leaving = false;
  let session = null; try { session = sessionStorage.getItem('opaSession'); } catch { /* ask again */ }
  let creating = params.get('pin');     // the id of a Mac just linked
  let state = {}; let data = null; let chatId = null; let usable = false; let working = false;
  let draftTimer = null; let touched = 0; let forgetting = false; let asking = null;

  async function call(name, body) {
    let r;
    try {
      r = await fetch('/api/vault/' + name, { method: 'POST', headers: { 'content-type': 'application/json', 'x-opa-session': session || '' }, body: JSON.stringify(body || {}) });
    } catch { return { reason: 'unreachable' }; }
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    if (j.reason === 'locked') shut();
    return { ...j, reason: j.reason || 'failed' };
  }

  // ── The door ──────────────────────────────────────────────────────────────
  function shut() {
    session = null; data = null; chatId = null;
    try { sessionStorage.removeItem('opaSession'); } catch { /* nothing kept */ }
    clearTimeout(draftTimer);
    for (const id of ['log', 'list', 'attention', 'title', 'me']) $(id).replaceChildren();
    $('text').value = '';
    $('memory').hidden = true;
    $('room').hidden = true; $('door').hidden = false;
    door();
  }

  function door() {
    if (session) return;
    const people = state.people || [];
    const making = Boolean(creating);
    $('door-title').textContent = making ? 'Choose a PIN for your saved chats' : 'Your saved chats';
    $('pin-form').hidden = !making && !people.length;
    $('pin-label').textContent = making ? 'New PIN' : 'PIN';
    $('pin-go').textContent = making ? 'Save my chats on this Mac' : 'Open';
    $('again-row').hidden = !making; $('pin-help').hidden = !making;
    $('no-copy').hidden = making || people.length > 0;
    $('forgot').hidden = making || !people.length;
    const names = people.map((p) => p.id + p.name).join();
    if ($('who').dataset.names !== names) {
      const chosen = $('who').value;
      $('who').dataset.names = names;
      $('who').replaceChildren(...people.map((p) => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.name; return o; }));
      if (people.some((p) => p.id === chosen)) $('who').value = chosen;
    }
    $('who-row').hidden = making || people.length < 2;
    const r = state.removed;
    $('removed').hidden = !r || making;
    if (r) $('removed').textContent = r.name + '’s saved chats were deleted from this Mac because ' + (REMOVED[r.reason] || 'they had to be') + '.' + (r.unsent ? ' ' + r.unsent + ' offline ' + (r.unsent === 1 ? 'message' : 'messages') + ' had not been sent.' : ' Nothing was waiting to be sent.');
    const online = state.connection === 'online';
    $('set-up').hidden = !online || making; if (state.assistUrl) { $('set-up').href = state.linkUrl; $('to-assist').href = state.assistUrl; }
    $('to-assist').hidden = !online;
    $('forget').hidden = !forgetting;
  }

  $('pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('pin').value;
    const say = (t) => { $('pin-error').textContent = t; };
    if (creating && pin !== $('again').value) { say(WHY.pin_differs); return; }
    say(''); $('pin-go').disabled = true;
    const r = creating ? await call('create', { id: creating, pin }) : await call('unlock', { id: $('who').value || ((state.people || [])[0] || {}).id, pin });
    $('pin-go').disabled = false;
    if (r.reason) {
      if (r.reason === 'wrong_pin') say('That PIN isn’t right. ' + r.left + (r.left === 1 ? ' try' : ' tries') + ' left before the saved copy is deleted.' + (r.waitMs ? ' Wait ' + wait(r.waitMs) + ' first.' : ''));
      else if (r.reason === 'wait') say('Wait ' + wait(r.waitMs) + ', then try again.');
      else if (r.reason === 'too_many' || r.reason === 'expired') say('');
      else say(why(r.reason));
      if (r.reason === 'link_expired') creating = null;
      if (r.reason === 'wrong_pin') $('pin').value = '';
      await poll(true);
      return;
    }
    $('pin').value = ''; $('again').value = '';
    creating = null; session = r.session;
    try { sessionStorage.setItem('opaSession', session); } catch { /* this load only */ }
    await enter();
  });
  const wait = (ms) => (ms > 90000 ? Math.ceil(ms / 60000) + ' minutes' : Math.ceil(ms / 1000) + ' seconds');

  $('forgot').addEventListener('click', () => {
    const p = (state.people || []).find((x) => x.id === $('who').value) || (state.people || [])[0];
    if (!p) return;
    forgetting = p.id;
    $('forget-text').textContent = 'A forgotten PIN can’t be recovered. This deletes ' + p.name + '’s saved copy from this Mac. Their chats in Opal Assist are not affected. ' + (p.unsent ? 'It holds ' + p.unsent + ' offline ' + (p.unsent === 1 ? 'message' : 'messages') + ' not yet sent, which will be lost.' : 'Nothing is waiting to be sent.');
    door();
  });
  $('forget-no').addEventListener('click', () => { forgetting = false; door(); });
  $('forget-yes').addEventListener('click', async () => { await call('forget', { id: forgetting }); forgetting = false; await poll(true); });

  // ── The room ──────────────────────────────────────────────────────────────
  async function enter() {
    const r = await call('chats');
    if (r.reason) { if (session) { shut(); $('pin-error').textContent = why(r.reason); } return; }
    data = r;
    $('door').hidden = true; $('room').hidden = false;
    if (data.draft && !$('text').value) {
      $('text').value = data.draft.text; chatId = data.draft.chatId;
      const radio = document.querySelector('input[name=task][value="' + (LIMIT[data.draft.task] ? data.draft.task : 'ask') + '"]');
      radio.checked = true;
    }
    if (!chatId) chatId = data.chats.length ? data.chats[0].id : crypto.randomUUID();
    draw(true); refresh();
    $('text').focus();
  }
  const current = () => data.chats.find((c) => c.id === chatId || c.alias === chatId);

  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  const day = (iso) => new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  function draw(jump) {
    $('me').textContent = data.name;
    $('copied').textContent = (data.copiedAt ? 'Copied from Opal Assist ' + day(data.copiedAt) + '. ' : '') + (data.waiting ? data.waiting + ' waiting to be sent. ' : '')
      + 'Deleted from this Mac ' + (data.daysLeft <= 1 ? 'within a day' : 'in ' + data.daysLeft + ' days') + ' unless it connects.';
    $('list').replaceChildren(...data.chats.map((c) => {
      const b = el('button'); b.type = 'button';
      b.append(el('span', c.title), el('small', (c.client ? c.client + ' · ' : '') + day(c.updatedAt)));
      const mine = c === current();
      if (mine) b.setAttribute('aria-current', 'true');
      b.disabled = working;
      b.addEventListener('click', () => { chatId = c.id; saveDraft(); draw(true); });
      return b;
    }));
    const c = current();
    $('title').textContent = c ? c.title : 'New chat';
    $('log').replaceChildren(...(c ? c.messages : []).map(message));
    if (asking) $('log').append(message({ role: 'user', text: asking, at: null }), el('div', 'The offline AI is working. The first answer can take a minute.', 'msg'));
    $('attention').hidden = !data.attention.length;
    // Leave it alone while someone is choosing.
    const key = data.attention.map((a) => a.turn + a.kind + (a.notFound || '')).join();
    if ($('attention').dataset.key !== key || !$('attention').children.length) { $('attention').dataset.key = key; $('attention').replaceChildren(...data.attention.map(card)); sendAll(); }
    if (jump && $('log').lastElementChild) $('log').lastElementChild.scrollIntoView({ block: 'nearest' });
  }

  function message(m) {
    const d = el('div', null, 'msg' + (m.role === 'user' ? ' me' : ''));
    if (m.task === 'case_note' && m.role === 'assistant') d.append(el('span', 'Draft from offline AI. Check every line against your notes.', 'draft'));
    const words = el('span', m.role === 'user' ? m.text : '', m.role === 'user' ? '' : 'rich');
    const laid = m.role === 'assistant' ? window.OpalAssistFormat.answer(m.text) : null;
    if (laid) words.innerHTML = laid.html;
    d.append(words);
    if (m.offline) d.append(el('small', 'Written offline' + (m.state === 'waiting' ? ' · waiting to be sent' : m.state === 'sent' ? ' · sent' : '')));
    if (m.role === 'assistant') {
      const b = el('button', 'Copy'); b.type = 'button';
      b.addEventListener('click', async () => {
        try { await window.OpalAssistFormat.copy(laid.rich, laid.plain); b.textContent = 'Copied'; } catch { b.textContent = 'Select the text and press Command-C'; }
        setTimeout(() => { b.textContent = 'Copy'; }, 1800);
      });
      d.append(b);
    }
    return d;
  }

  /** Something the portal would not take without being asked about it. */
  function card(a) {
    const d = el('div', null, 'card');
    const discard = el('button', 'Delete it', 'quiet'); discard.type = 'button';
    discard.addEventListener('click', async () => {
      if (discard.dataset.sure) { await call('discard', { turn: a.turn }); await reload(); return; }
      discard.dataset.sure = '1'; discard.textContent = 'Delete for good?';
    });
    if (a.kind === 'later') { d.append(el('strong', 'One message is waiting'), el('p', 'The portal couldn’t take it just now. It’s tried again every few minutes.'), el('blockquote', a.text + '\n\n' + a.answer), discard); return d; }
    if (a.kind === 'refused') {
      d.append(el('strong', 'One message couldn’t be added to Opal Assist'), el('p', 'It may hold a detail that can’t be hidden, or be about a client who is no longer yours. Copy anything you need, then delete it.'));
      d.append(el('blockquote', a.text + '\n\n' + a.answer), discard);
      return d;
    }
    d.append(el('strong', 'Check before this is sent'));
    d.append(el('p', 'This is exactly what Opal Assist will store. Codes in [brackets] stand in for names.' + (a.listMissing ? ' The client list couldn’t be loaded, so names may not have been hidden. Read it carefully.' : '')));
    if ((a.notFound || []).length) d.append(el('p', 'Not found in the text: ' + a.notFound.join(', ') + '. Check the spelling.', 'error'));
    d.append(el('blockquote', (a.preview || []).join('\n\n')));
    if ((a.words || []).length) d.append(el('p', 'Is any of these a person’s name?'));
    const picks = (a.words || []).map((w) => {
      const row = el('div', null, 'pick'); row.append(el('b', w.word));
      const radios = [['hide', 'A name: hide it'], ['keep', 'Not a name']].map(([value, label]) => {
        const l = el('label'); const i = document.createElement('input'); i.type = 'radio'; i.name = a.turn + w.word; i.value = value;
        i.addEventListener('change', ready);
        l.append(i, ' ' + label); row.append(l); return i;
      });
      return { word: w.word, row, value: () => (radios.find((r) => r.checked) || {}).value };
    });
    const more = document.createElement('input'); more.type = 'text'; more.autocomplete = 'off'; more.spellcheck = false;
    more.value = ((a.before && a.before.confirmedNames) || []).filter((n) => !(a.notFound || []).includes(n) && !picks.some((p) => p.word === n)).join(', ');
    const label = el('label', 'Any other names to hide? Separate them with commas.', 'more'); label.append(more);
    const go = el('button', 'Send'); go.type = 'button';
    d.isReady = () => picks.every((p) => p.value());
    d.send = () => {
      const by = (v) => picks.filter((p) => p.value() === v).map((p) => p.word);
      return call('decide', { turn: a.turn, hide: by('hide').concat(more.value.split(',').map((n) => n.trim()).filter(Boolean)), keep: by('keep') });
    };
    go.addEventListener('click', async () => { go.disabled = true; await d.send(); await reload(); });
    function ready() { go.disabled = !d.isReady(); const all = $('send-all'); if (all) all.disabled = ![...$('attention').children].every((c) => !c.isReady || c.isReady()); }
    go.disabled = !d.isReady();
    const row = el('div', null, 'row'); row.append(go, discard);
    d.append(...picks.map((p) => p.row), label, row);
    return d;
  }

  /** Several to check: read them all, then one press. */
  function sendAll() {
    const cards = [...$('attention').children].filter((c) => c.send);
    if (cards.length < 2) return;
    const b = el('button', 'Send all ' + cards.length); b.type = 'button'; b.id = 'send-all'; b.disabled = !cards.every((c) => c.isReady());
    b.addEventListener('click', async () => { b.disabled = true; for (const c of cards) await c.send(); await reload(); });
    $('attention').append(b);
  }

  async function reload(quiet) {
    const r = await call('chats', { quiet });
    if (r.reason || !session) return;
    if (JSON.stringify(r) === JSON.stringify(data)) return;
    data = r; draw(false);
  }

  const task = () => document.querySelector('input[name=task]:checked').value;
  function refresh() {
    const t = task(); const n = $('text').value.length;
    $('text').placeholder = HINT[t]; $('date-row').hidden = t !== 'case_note';
    $('count').textContent = n > LIMIT[t] * 0.8 ? n + ' of ' + LIMIT[t] + ' characters' : '';
    $('send').disabled = !usable || working || !$('text').value.trim() || n > LIMIT[t];
    $('stop').hidden = !working; $('new').disabled = working;
  }
  const saveDraft = () => { clearTimeout(draftTimer); if (session) call('draft', { text: $('text').value, task: task(), chatId }); };

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('send').disabled) return;
    const t = task(); const text = $('text').value.trim(); const chat = chatId;
    const [y, m, d] = $('date').value.split('-');
    // Emptied now, so anything typed while waiting is kept.
    working = true; asking = text; $('text').value = ''; draw(true); refresh();
    const r = await call('ask', { chatId: chat, task: t, text, date: t === 'case_note' && d ? d + '/' + m + '/' + y : undefined });
    working = false; asking = null;
    if (!session) return; // locked meanwhile; the answer is in the copy
    const giveBack = () => { $('text').value = [text, $('text').value].filter(Boolean).join('\n\n'); };
    if (r.reason) { giveBack(); saveDraft(); draw(true); $('log').append(el('div', why(r.reason), 'msg')); refresh(); return; }
    const before = current() ? current().messages.filter((x) => x.role === 'user').length : 0;
    if (!r.saved) giveBack();
    saveDraft();
    await reload();
    if (!r.saved) $('log').append(message({ role: 'assistant', text: r.answer }), el('div', 'This answer couldn’t be saved on this Mac. Copy it now if you need it. Your text is still in the box.', 'msg'));
    $('memory').hidden = !((r.task || t) === 'ask' && r.remembered < before);
    $('memory').textContent = r.remembered ? 'For that answer the offline AI only had the last ' + (r.remembered === 1 ? 'question' : r.remembered + ' questions') + ' in mind.' : 'The offline AI didn’t have the earlier parts of this chat in mind for that answer.';
    if ($('log').lastElementChild) $('log').lastElementChild.scrollIntoView({ block: 'nearest' });
    refresh();
  });
  $('stop').addEventListener('click', () => { fetch('/api/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {}); });
  $('new').addEventListener('click', () => { chatId = crypto.randomUUID(); saveDraft(); draw(true); $('text').focus(); });
  $('lock').addEventListener('click', async () => { clearTimeout(draftTimer); await call('draft', { text: $('text').value, task: task(), chatId }); await call('lock'); shut(); });
  $('text').addEventListener('input', () => { refresh(); clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 800); });
  $('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.metaKey) $('form').requestSubmit(); });
  document.querySelectorAll('input[name=task]').forEach((i) => i.addEventListener('change', () => { refresh(); saveDraft(); }));
  for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, () => { if (session && Date.now() - touched > 20000) { touched = Date.now(); call('touch'); } }, { passive: true });

  async function poll(once) {
    try { state = await (await fetch('/api/vault/status')).json(); } catch { state = { usable: false, reason: 'unreachable' }; }
    usable = Boolean(state.usable);
    if (state.connection === 'offline') sawOutage = true;
    const confirming = fromAssist && !sawOutage && state.connection === 'online' && Date.now() - arrived < 45000;
    const words = usable ? 'The portal can’t be reached. The offline AI is ready.' : why(confirming ? 'unknown_connection' : state.reason);
    const atDoor = state.connection === 'online' && !confirming ? 'You’re online.' : words;
    for (const [id, w] of [['status', words], ['door-status', atDoor]]) {
      $(id).className = 'status' + (usable || w === 'You’re online.' ? ' ok' : '');
      if ($(id).textContent !== w) $(id).textContent = w;
    }
    if (session && state.open === null) shut();
    if (session && !working) await reload(true);
    door(); refresh();
    // Moved here by an outage that is over, and nothing was started: go back.
    if (fromAssist && sawOutage && !leaving && state.connection === 'online' && !session && !creating && !$('pin').value && !forgetting) { leaving = true; location.replace(state.assistUrl); return; }
    if (once !== true) setTimeout(poll, 3000);
  }

  // Step 2 of linking: the portal asked this Mac for its half (opa-offline-link.js).
  async function begin() {
    const r = await call('begin', { state: params.get('setup') });
    if (r.next) { location.replace(r.next); return; }
    $('pin-error').textContent = r.reason === 'not_online' ? 'This Mac hasn’t confirmed that it’s online yet. Wait a few seconds, then choose Set up saved chats.' : why(r.reason);
    await poll();
  }
  if (params.get('setup')) begin(); else (session ? enter() : Promise.resolve()).then(() => poll());
}());
