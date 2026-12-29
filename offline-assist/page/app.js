'use strict';

(function () {
  const $ = (id) => document.getElementById(id);
  const LIMIT = { ask: 4000, rephrase: 4000, case_note: 8000 };
  const HINT = {
    ask: 'Ask a question',
    rephrase: 'Paste the text to reword',
    case_note: 'Type or paste your rough session notes. Use first names only.',
  };
  const WHY = {
    online: 'You’re online. Use Opa in the portal; it’s the better one. Your text here stays until you close the page.',
    unknown_connection: 'Checking the connection…',
    never_authorised: 'Opa offline hasn’t been turned on for this Mac yet. Connect to the internet once to check.',
    switched_off_by_practice: 'Your practice has turned Opa offline off.',
    authorisation_expired: 'Opa offline is paused: this Mac hasn’t connected for a week, or its clock has changed. Connect once to turn it back on.',
    record_not_saved: 'This Mac couldn’t save the record that AI was used, so Opa didn’t start. The disk may be full.',
    memory_busy: 'Your Mac is low on memory, so Opa stopped to keep it running well. Close an app or some browser tabs and try again.',
    busy: 'Opa is still working on the last one.',
    stopped: 'Stopped.',
    text_too_long: 'That’s too long. Try it in smaller parts.',
    empty_text: 'Type something first.',
    timeout: 'That took too long, so Opa stopped. Try a shorter piece of text.',
    output_truncated: 'The answer got too long to finish, so it was discarded. Try a shorter piece of text.',
    malformed_output: 'Opa’s answer came out garbled, so it was discarded. Please try again.',
    malformed_stream: 'Opa’s answer came out garbled, so it was discarded. Please try again.',
    unreachable: 'Opa offline isn’t running on this Mac. Your text is still here. Please tell your administrator.',
  };
  const why = (r) => WHY[r] || 'Opa offline isn’t working on this Mac right now. Please tell your administrator. (' + String(r).slice(0, 40) + ')';

  const history = []; // "Ask" turns only
  let turns = 0;
  let usable = false;
  let working = false;
  // Opal Assist moved this tab here. Go back once the outage it saw is over.
  const fromAssist = location.pathname === '/assist';
  const arrived = Date.now();
  let sawOutage = false;
  let leaving = false;

  const task = () => document.querySelector('input[name=task]:checked').value;

  function refresh() {
    const t = task();
    const n = $('text').value.length;
    $('text').placeholder = HINT[t];
    $('date-row').hidden = t !== 'case_note';
    $('count').textContent = n > LIMIT[t] * 0.8 ? n + ' of ' + LIMIT[t] + ' characters' : '';
    $('send').disabled = !usable || working || !n || n > LIMIT[t];
    $('stop').hidden = !working;
  }

  // A model's words are not to be trusted as markup: assist-format.js escapes
  // every one and adds only its own tags. What the person typed stays plain.
  function show(text, mine, draft) {
    const el = document.createElement('div');
    el.className = 'msg' + (mine ? ' me' : '');
    if (draft) {
      const tag = document.createElement('span');
      tag.className = 'draft';
      tag.textContent = 'Draft from offline AI. Check every line against your notes.';
      el.append(tag);
    }
    const words = document.createElement('span');
    if (mine) words.textContent = text; else { words.className = 'rich'; words.innerHTML = window.OpalAssistFormat.answer(text).html; }
    el.append(words);
    $('log').append(el);
    el.scrollIntoView({ block: 'nearest' });
    return el;
  }

  function addCopy(el, text) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Copy';
    b.addEventListener('click', async () => {
      try { const a = window.OpalAssistFormat.answer(text); await window.OpalAssistFormat.copy(a.rich, a.plain); b.textContent = 'Copied'; } catch { b.textContent = 'Select the text and press Command-C'; }
      setTimeout(() => { b.textContent = 'Copy'; }, 1800);
    });
    el.append(b);
  }

  function noteText(d) {
    const parts = ['Identify:', d.identify, '', 'Session details:', d.sessionDetails];
    if (d.plan.length) parts.push('', 'Plan:', ...d.plan.map((p) => '- ' + p));
    return parts.join('\n');
  }

  async function poll() {
    let s;
    try { s = await (await fetch('/api/state')).json(); } catch { s = { usable: false, reason: 'unreachable' }; }
    usable = s.usable;
    $('status').className = 'status' + (usable ? ' ok' : '');
    if (s.connection === 'offline') sawOutage = true;
    // Assist notices a drop before this helper has confirmed it.
    const confirming = fromAssist && !sawOutage && s.connection === 'online' && Date.now() - arrived < 45000;
    const words = usable ? 'The portal can’t be reached. Opa offline is ready.' : why(confirming ? 'unknown_connection' : s.reason);
    // Only on change, so a screen reader is not read the same line every time.
    if ($('status').textContent !== words) $('status').textContent = words;
    const n = s.recordsWaiting || 0;
    $('records').hidden = !n;
    $('records-count').textContent = n + (n === 1 ? ' use record is' : ' use records are') + ' waiting to be sent.';
    $('records-send').hidden = s.connection !== 'online';
    if (s.syncUrl) $('records-send').href = s.syncUrl;
    $('damaged').hidden = !s.recordsDamaged;
    $('damaged').textContent = 'Some use records on this Mac are damaged or missing and can’t be sent. Please tell your administrator. (' + s.recordsDamaged + ')';
    const canReturn = fromAssist && s.connection === 'online' && !confirming && Boolean(s.assistUrl);
    if (canReturn) $('back-link').href = s.assistUrl;
    $('back').hidden = !canReturn;
    // By itself only if nothing would be lost, and only after a real outage.
    if (canReturn && sawOutage && !leaving && !working && !$('text').value.trim() && !$('log').children.length) {
      leaving = true;
      location.replace(s.assistUrl);
      return;
    }
    refresh();
    setTimeout(poll, 3000);
  }

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('send').disabled) return;
    const t = task();
    const text = $('text').value.trim();
    if (!text) return;
    working = true;
    const mine = show(text, true);
    $('text').value = '';
    refresh();
    const waiting = show('Opa is working. The first answer can take a minute.');
    const [y, m, d] = $('date').value.split('-');
    let reason = null;
    try {
      const r = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ task: t, text, history: t === 'ask' ? history : [], date: t === 'case_note' && d ? d + '/' + m + '/' + y : undefined }),
      });
      const j = await r.json();
      if (!r.ok) reason = j.reason;
      else {
        // Notes typed under Ask come back as a case note.
        const note = (j.task || t) === 'case_note';
        const out = note ? noteText(j.result) : j.result;
        waiting.remove();
        const el = show(out, false, note);
        addCopy(el, out);
        if (note && j.result.warnings.length) show('Points to check:\n' + j.result.warnings.map((w) => '- ' + w).join('\n'));
        if (t === 'ask' && !note) {
          // Say so when it has lost track, or its answer looks better informed
          // than it is.
          $('memory').hidden = !(j.remembered < turns);
          $('memory').textContent = j.remembered
            ? 'Opa only had your last ' + (j.remembered === 1 ? 'question' : j.remembered + ' questions') + ' in mind for that answer. Repeat anything important from earlier.'
            : 'Opa didn’t have any of your earlier questions in mind for that answer. Repeat anything important.';
          turns += 1;
          history.push({ role: 'user', content: text }, { role: 'assistant', content: out });
          // The helper uses the last 8. Keeping them all made a long chat too
          // big to send, and every further question was refused.
          history.splice(0, history.length - 8);
        }
      }
    } catch { reason = 'unreachable'; }
    working = false;
    if (reason) {
      waiting.remove();
      mine.remove();
      // Give the text back: nobody should have to retype a note.
      if (!$('text').value) $('text').value = text;
      else show(text, true);
      show(why(reason));
    }
    refresh();
  });
  $('stop').addEventListener('click', () => {
    fetch('/api/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  });
  $('text').addEventListener('input', refresh);
  $('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.metaKey) $('form').requestSubmit(); });
  document.querySelectorAll('input[name=task]').forEach((i) => i.addEventListener('change', refresh));
  window.addEventListener('beforeunload', (e) => { if ($('text').value.trim() || $('log').children.length) e.preventDefault(); });
  poll();
}());
