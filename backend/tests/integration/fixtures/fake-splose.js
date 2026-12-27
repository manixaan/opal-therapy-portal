'use strict';

/**
 * A pretend Splose on 127.0.0.1 with the few endpoints the publisher uses.
 * Synthetic data, in memory. The real splose-api.js talks to it, so its
 * timeouts, paging and error handling are the real ones.
 *
 *   onNext('POST /appointments', how)   how, once:
 *     'hang'         nothing saved, never answered       (killed before Splose acted)
 *     'save+hang'    saved, never answered               (killed after Splose acted)
 *     'save+drop'    saved, connection cut               (remote success, local error)
 *     'save+502'     saved, a gateway error comes back
 *     { status }     refused with that status, nothing saved
 *     { wait }       saved and answered once the promise resolves
 *   seen(key)        promise: resolves when the next such request has arrived (and saved, if it saves)
 */
const http = require('http');

function createFakeSplose() {
  const state = { appointments: [], posts: 0, puts: 0, cancels: 0, truncated: false };
  const plans = new Map(), waiters = new Map();
  let nextId = 7001;

  const add = (a) => {
    const appt = { id: nextId++, serviceId: 5, locationId: 9456, practitionerId: 88167, note: '', createdAt: new Date().toISOString(), ...a,
      appointmentPatients: a.appointmentPatients || [{ patientId: a.patientId, caseId: a.caseId || 300, status: 'Booked' }] };
    state.appointments.push(appt);
    return appt;
  };

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', async () => {
      const url = new URL(req.url, 'http://x');
      const parts = url.pathname.replace('/v1/', '').split('/');
      const key = `${req.method} /${parts[0]}${parts[2] ? '/:id/' + parts[2] : parts[1] ? '/:id' : ''}`;
      const plan = plans.get(key); plans.delete(key);
      const body = raw ? JSON.parse(raw) : {};
      const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      const arrived = () => { const w = waiters.get(key); waiters.delete(key); if (w) w(); };
      const list = (data) => send(200, { data, links: { nextPage: state.truncated && parts[0] === 'appointments' ? '/v1/appointments?more=1' : null } });

      if (plan && plan.status) { arrived(); return send(plan.status, { message: 'refused' }); }
      if (plan === 'hang') return arrived();
      let out;
      if (key === 'POST /appointments') { state.posts++; out = add(body); }
      else if (key === 'PUT /appointments/:id') { state.puts++; out = state.appointments.find(a => String(a.id) === parts[1]); Object.assign(out, body); }
      else if (key === 'POST /appointments/:id/cancellation') {
        state.cancels++; out = state.appointments.find(a => String(a.id) === parts[1]);
        out.appointmentPatients.forEach(p => { p.status = 'Cancelled'; });
      } else if (key === 'GET /appointments/:id') out = state.appointments.find(a => String(a.id) === parts[1]);
      arrived();
      if (plan === 'save+hang') return undefined;
      if (plan === 'save+drop') return req.socket.destroy();
      if (plan === 'save+502') return send(502, { message: 'gateway' });
      if (plan && plan.wait) await plan.wait;
      if (key === 'GET /appointments') return list(state.appointments);
      if (key === 'GET /cases') return list([{ id: 300, patientId: 41, status: 'Active' }]);
      if (key === 'GET /locations') return list([{ id: 9456, title: 'Synthetic Clinic' }]);
      if (key === 'GET /services') return list([{ id: 5, title: 'Therapy Session', for: 'appointment' }, { id: 5001, title: 'Functional Capacity Assessment', for: 'appointment' }]);
      if (key === 'GET /cancellation-reasons') return list([{ id: 66, reason: 'Other' }]);
      return out ? send(200, out) : send(404, { message: 'not found' });
    });
  });

  return {
    state, add,
    onNext: (key, how) => plans.set(key, how),
    seen: (key) => new Promise(r => waiters.set(key, r)),
    live: () => state.appointments.filter(a => a.appointmentPatients.some(p => p.status !== 'Cancelled')),
    reset() { Object.assign(state, { appointments: [], posts: 0, puts: 0, cancels: 0, truncated: false }); nextId = 7001; plans.clear(); waiters.clear(); },
    start: (port = 0) => new Promise(r => server.listen(port, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`))),
    stop: () => new Promise(r => { server.closeAllConnections(); server.close(r); }),
  };
}

module.exports = { createFakeSplose };
