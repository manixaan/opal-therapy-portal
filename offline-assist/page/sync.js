'use strict';

// The Mac's half of the hand-over. The portal's half, and the reason for the
// back and forth, are in frontend/current/opa-offline-sync.js.
(async function () {
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  const say = (text) => { document.getElementById('status').textContent = text; };
  const DAMAGED = 'Some use records on this Mac are damaged or missing and can’t be sent. Please tell your administrator.';
  const post = async (route, body) => {
    const r = await fetch(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json()).reason);
    return r.json();
  };

  try {
    if (params.has('saved')) {
      const { next, damaged } = await post('/api/sync/saved', { batch: params.get('saved') });
      if (next) location.replace(next); // more than one batch was waiting
      else say(damaged ? 'The other records have been sent. ' + DAMAGED : 'All records have been sent. You can close this tab.');
    } else if (params.has('state')) {
      const { next, damaged } = await post('/api/sync/batch', { state: params.get('state') });
      if (next) location.replace(next);
      else say(damaged ? DAMAGED : 'There’s nothing to send. You can close this tab.');
    } else {
      say('Nothing to do here. You can close this tab.');
    }
  } catch (e) {
    say(e.message === 'not_online'
      ? 'The portal can’t be reached. The records are safe on this Mac and will be sent later.'
      : 'That didn’t finish. Any records not confirmed are still on this Mac and will be sent later.');
  }
}());
