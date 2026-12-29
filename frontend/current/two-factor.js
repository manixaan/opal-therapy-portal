/** Two-step sign-in: turn it on, recovery codes, turn it off, and the owner's reset. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const BASE = '/api/auth/two-factor';
  let me = null;

  function el(tag, text, cls) { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; }
  function say(id, text) { $('error').classList.remove('visible'); $('done').classList.remove('visible'); if (text) { $(id).textContent = text; $(id).classList.add('visible'); $(id).scrollIntoView({ block: 'nearest' }); } }

  async function api(path, body) {
    const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, credentials: 'include', cache: 'no-store', body: body ? JSON.stringify(body) : undefined })
      .catch(() => { throw new Error('Could not reach the portal. Check your connection.'); });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { location.replace('/login?next=%2Ftwo-factor'); throw new Error('Please sign in again.'); }
    if (j.code === 'must_change_password') { location.replace('/create-password'); throw new Error('Choose your own password first.'); }
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
    return j;
  }

  function field(label, id, type, hint) {
    const d = el('div', null, 'field'); const l = el('label', label); l.htmlFor = id;
    const i = el('input'); i.id = id; i.type = type; i.required = true;
    i.autocomplete = type === 'password' ? 'current-password' : 'one-time-code';
    if (type === 'text') { i.maxLength = 30; i.autocapitalize = 'none'; i.spellcheck = false; }
    d.append(l, i); if (hint) d.append(el('p', hint, 'pw-rules')); return d;
  }
  /** A form with one main button. The button waits for the answer; errors show at the top. */
  function form(parts, label, onSubmit) {
    const f = el('form'); const b = el('button', label, 'btn-primary'); b.type = 'submit';
    f.append(...parts, b);
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); say(); b.disabled = true;
      try { await onSubmit(); } catch (err) { say('error', err.message); const c = $('code'); if (c) { c.value = ''; c.focus(); } } finally { b.disabled = false; }
    });
    return f;
  }
  function quiet(label, fn) { const b = el('button', label, 'btn-quiet'); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function show(...nodes) { $('view').replaceChildren(...nodes); const i = $('view').querySelector('input'); if (i) i.focus(); }

  function off() {
    show(el('p', me.required
      ? 'The practice asks for two-step sign-in on your account. Set it up now to carry on. It takes about two minutes.'
      : 'Add a second step to your sign-in: your password, then a 6-digit code from an app on your phone. Someone who learns your password still can’t get in.', 'sub'),
    el('p', 'You need an authenticator app, such as Microsoft Authenticator, Google Authenticator or Apple Passwords.', 'note'),
    form([field('Your portal password', 'password', 'password')], 'Start', async () => { scan(await api('/setup', { password: $('password').value })); }));
  }

  function scan(s, replacing) {
    const steps = el('ol'); ['Open your authenticator app and choose to add an account.', 'Scan this square, or type in the key below it.', 'Type the 6-digit code the app shows.'].forEach((t) => steps.append(el('li', t)));
    const q = el('div', null, 'qr'); q.innerHTML = s.qr; // made by the portal, holds no typed text
    const key = el('p', s.secret.replace(/(.{4})(?=.)/g, '$1 '), 'key'); key.setAttribute('aria-label', 'Key to type instead');
    show(steps, q, key, form([field('Code from the app', 'code', 'text')], replacing ? 'Use this app' : 'Turn on', async () => {
      if (replacing) { await api('/replace/confirm', { code: $('code').value }); await load(); say('done', 'Your new app is set up. Codes from the old one no longer work, but your recovery codes still do.'); return; }
      const r = await api('/enable', { code: $('code').value });
      codes(r.recoveryCodes, 'Two-step sign-in is on. You’ve been signed out everywhere else.');
    }), quiet('Cancel', () => { say(); load(); }));
    $('people').hidden = true;
  }

  function codes(list, message) {
    const ul = el('ul', null, 'codes'); list.forEach((c) => ul.append(el('li', c)));
    const go = el('button', 'I’ve saved them', 'btn-primary'); go.type = 'button';
    go.addEventListener('click', () => { say(); if (me.required && !me.enabled) location.replace('/'); else load(); });
    show(el('h2', 'Save your recovery codes'),
      el('p', 'If you lose your phone, one of these gets you in. Each works once. They’re shown only now, so print them or keep them in a password manager, not on the same phone.', 'sub'),
      ul, quiet('Copy', async (e) => { try { await navigator.clipboard.writeText(list.join('\n')); e.target.textContent = 'Copied'; } catch (_) { say('error', 'Couldn’t copy. Please write them down.'); } }),
      quiet('Print', () => window.print()), go);
    $('people').hidden = true;
    say('done', message);
  }

  function on() {
    const n = me.recoveryLeft;
    const nodes = [el('p', 'On for ' + me.email + '. You have ' + n + ' recovery ' + (n === 1 ? 'code' : 'codes') + ' left' + (n < 4 ? '. Make new ones soon.' : '.'), 'sub')];
    if (me.devices) {
      nodes.push(quiet('Ask for a code again on ' + (me.devices === 1 ? 'my remembered device' : 'all ' + me.devices + ' remembered devices'), async () => {
        try { await api('/forget-devices', {}); await load(); say('done', 'Every device will ask for a code at the next sign-in.'); } catch (err) { say('error', err.message); }
      }));
    }
    nodes.push(quiet('Move to a new phone or app', () => confirm('Continue', 'Your old app keeps working until the new one is set up. Lost it? Use a recovery code below.', async (b) => scan(await api('/replace', b), true))));
    nodes.push(quiet('Make new recovery codes', () => confirm('Make new recovery codes', 'Your old recovery codes stop working.', async (b) => codes((await api('/recovery-codes', b)).recoveryCodes, 'New recovery codes made.'))));
    if (!me.required) nodes.push(quiet('Turn off two-step sign-in', () => confirm('Turn off', 'Your password alone will be enough to sign in.', async (b) => { await api('/disable', b); await load(); say('done', 'Two-step sign-in is off.'); })));
    show(...nodes);
  }

  function confirm(label, why, run) {
    say();
    show(el('p', why, 'sub'), form([field('Your portal password', 'password', 'password'), field('Code', 'code', 'text', 'From your app, or a recovery code.')], label,
      () => run({ password: $('password').value, code: $('code').value })), quiet('Cancel', () => { say(); on(); }));
  }

  async function people() {
    const { people: list } = await api('/people');
    $('people-list').replaceChildren(...list.map((p) => {
      const row = el('div', null, 'person'); const who = el('div'); who.append(el('div', p.name + (p.you ? ' (you)' : '')), el('small', p.enabled ? 'On' : 'Not set up')); row.append(who);
      if (p.enabled && !p.you) {
        const b = el('button', 'Reset', 'btn-small'); b.type = 'button'; b.setAttribute('aria-label', 'Reset ' + p.name);
        b.addEventListener('click', () => {
          say(); $('people').hidden = true;
          show(el('p', 'This turns off two-step sign-in for ' + p.name + ' and signs them out everywhere.', 'sub'),
            form([field('Your portal password', 'password', 'password')].concat(me.enabled ? [field('Your own code', 'code', 'text', 'From your app, or a recovery code.')] : []), 'Reset ' + p.name, async () => { await api('/people/' + p.id + '/reset', { password: $('password').value, code: $('code') ? $('code').value : undefined }); await load(); say('done', 'Reset. ' + p.name + ' can now sign in with their password.'); }),
            quiet('Cancel', () => { say(); load(); }));
        });
        row.append(b);
      }
      return row;
    }));
    $('people').hidden = false;
  }

  async function load() {
    me = await api('');
    if (me.enabled) on(); else off();
    if (me.owner && (me.enabled || !me.required)) await people(); else $('people').hidden = true;
  }
  load().catch((err) => say('error', err.message));
})();
