'use strict';

/**
 * The Opal Assist side panel (frontend/current/assist-sidebar.js): what it lists,
 * what its menus offer, and — with the real page in jsdom — that a chat's reply,
 * names and files never end up in another client's chat.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { arrange, moveChoice } = require('../../frontend/current/assist-sidebar.js');

const FRONT = path.join(__dirname, '../../frontend/current');
const file = (f) => fs.readFileSync(path.join(FRONT, f), 'utf8');
const AIDEN = 'splose:patient:2'; const ALEX = 'splose:patient:1'; const MIA = 'splose:patient:3'; const GONE = 'splose:patient:9';
const CLIENTS = [{ ref: AIDEN, name: 'Aiden Blackwood-Tan', suburb: 'Bayswater' }, { ref: ALEX, name: 'Alexander Whitlock', suburb: 'Como' }, { ref: MIA, name: 'Mia Testwell', suburb: 'Balga' }];
const chat = (id, ref, day, over) => ({ id, client_ref: ref, title: 'Chat ' + id, updated_at: `2026-11-${day}T10:00:00Z`, expires_at: '2026-12-20T10:00:00Z', pinned_at: null, names_client: false, ...over });

describe('what the panel lists', () => {
  const chats = [chat('a', AIDEN, '07'), chat('b', null, '06'), chat('c', ALEX, '05'), chat('d', AIDEN, '01'), chat('e', GONE, '03')];
  const shape = (r) => ({ pinned: r.pinned.map((c) => c.id).join(''), folders: r.folders.map((f) => `${f.name}: ${f.chats.map((c) => c.id).join('')}`), general: r.general.map((c) => c.id).join('') });

  test('a folder per client by latest chat, newest first inside; opening a chat moves nothing', () => {
    const want = { pinned: '', folders: ['Aiden Blackwood-Tan: ad', 'Alexander Whitlock: c', 'Former client: e'], general: 'b' };
    expect(shape(arrange(chats, CLIENTS, {}))).toEqual(want);
    expect(shape(arrange(chats, CLIENTS, { current: ALEX }))).toEqual(want);
  });
  test('a pinned chat is listed once, at the top; its folder stays', () => {
    const r = arrange([chat('c', ALEX, '05', { pinned_at: '2026-11-08' })], CLIENTS, {});
    expect(shape(r)).toEqual({ pinned: 'c', folders: ['Alexander Whitlock: '], general: '' });
    expect(r.folders[0].pinned).toBe(1);
  });
  test('an added folder shows before its first chat; one for a client no longer yours does not', () => {
    const added = { [MIA]: Date.parse('2026-11-06T12:00:00Z'), 'splose:patient:77': Date.now() };
    expect(shape(arrange(chats, CLIENTS, { added })).folders[1]).toBe('Mia Testwell: ');
    expect(arrange(chats, CLIENTS, { added }).folders).toHaveLength(4);
    expect(shape(arrange(chats, CLIENTS, { current: MIA })).folders[0]).toBe('Mia Testwell: ');
  });
  test('search looks at titles as shown and at clients, chats or not', () => {
    const titleOf = (c, name) => (c.id === 'b' ? 'Ramp for Mia' : `${c.title} ${name}`);
    expect(shape(arrange(chats, CLIENTS, { query: 'mia', titleOf }))).toEqual({ pinned: '', folders: ['Mia Testwell: '], general: 'b' });
    expect(shape(arrange(chats, CLIENTS, { query: 'alex como', titleOf })).folders).toEqual(['Alexander Whitlock: c']);
    expect(shape(arrange(chats, CLIENTS, { query: 'zzz', titleOf }))).toEqual({ pinned: '', folders: [], general: '' });
  });
});

test('a move is offered only where the server would allow it', () => {
  expect(moveChoice(chat('a', AIDEN, '01'), CLIENTS, [])).toEqual({ to: 'any' });
  expect(moveChoice(chat('a', AIDEN, '01', { names_client: true }), CLIENTS, [])).toEqual({ to: null, why: 'Stays here: it mentions Aiden Blackwood-Tan' });
  const general = chat('b', null, '01', { names_client: true });
  expect(moveChoice(general, CLIENTS, [{ token: 'CLIENT_1', ref: MIA }])).toEqual({ to: MIA });
  expect(moveChoice(general, CLIENTS, []).to).toBeNull();
  expect(moveChoice(general, CLIENTS, [{ token: 'CLIENT_1', ref: GONE }]).to).toBeNull();
  expect(moveChoice(general, CLIENTS, [{ token: 'CLIENT_1', name: 'Someone' }]).to).toBeNull();
});

describe('the page', () => {
  const settle = () => new Promise((r) => setTimeout(r, 25));
  let pages = [];
  afterEach(() => { pages.forEach((w) => w.close()); pages = []; });

  /** assist.html with its own scripts. `routes`: 'METHOD /path' → body, or a function of the request body. */
  async function page(chats, routes = {}, { url = '/assist', stored = {} } = {}) {
    const html = file('assist.html');
    const names = [...html.matchAll(/<script src="\/([\w-]+\.js)\?v=\d+"><\/script>/g)].map((m) => m[1]).filter((n) => n !== 'theme.js');
    const w = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, ''), { url: 'https://portal.test' + url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() }).window;
    pages.push(w);
    Object.entries(stored).forEach(([k, v]) => w.localStorage.setItem(k, v));
    w.OpalTheme = { cycle() {} }; w.scrollTo = () => {};
    const calls = [];
    const base = {
      'GET /api/assist/config': { enabled: true, offline: { enabled: false } }, 'GET /api/auth/me': { id: 'u' },
      'GET /api/assist/clients': { clients: CLIENTS }, 'GET /api/assist/conversations': () => ({ conversations: chats }),
      'GET /api/mobile/notes-owing': { count: 2 }, 'GET /api/assist/plan-reviews': { rows: [] }, ...routes,
    };
    w.fetch = (p, init = {}) => {
      const key = `${init.method || 'GET'} ${p}`; const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ key, body });
      const hit = base[key];
      return Promise.resolve(typeof hit === 'function' ? hit(body) : hit).then((j) => {
        const status = j === undefined ? 404 : (j.httpStatus || 200);
        const res = { ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => j || {} }; res.clone = () => res; return res;
      });
    };
    names.forEach((n) => w.eval(file(n)));
    await settle();
    const $ = (s) => w.document.querySelector(s);
    const press = (s, key, over) => $(s).dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...over }));
    const item = (label) => [...w.document.querySelectorAll('.oa-menu [role=menuitem]')].find((b) => b.textContent.startsWith(label));
    return { w, $, calls, press, item, S: w.OpalAssist._state, text: () => $('#oa-threads').textContent };
  }
  const opened = (id, ref, text) => ({ [`GET /api/assist/conversations/${id}`]: { conversation: { id, title: 'Chat ' + id, client_ref: ref }, offlineNames: {}, offlineKnown: [], messages: [{ id: 1, role: 'user', content: text }] } });

  test('draws the panel, with a menu on every chat and a + on every folder', async () => {
    const { $, w, text, item } = await page([chat('a', AIDEN, '07'), chat('b', null, '06')]);
    expect(text()).toMatch(/Clients.*Aiden Blackwood-Tan.*Chat a.*General chats.*Chat b/);
    expect($('#oa-owing').textContent.trim()).toBe('Notes owing · 2');
    expect($('#oa-owing svg')).toBeTruthy();
    $(`[data-folder-menu="${AIDEN}"]`).click();
    expect([...w.document.querySelectorAll('.oa-menu button')].map((b) => b.textContent)).toEqual(['New chat', 'Attach a file or picture', 'Use their client file', 'Write a case note', 'Draft a report']);
    item('Write a case note').click();
    expect($('#oa-client-chip').textContent).toBe('Aiden Blackwood-Tan');
    expect($('#oa-input').value).toMatch(/case note/);
  });

  test('New chat is about nobody, whichever client was open', async () => {
    const p = await page([chat('a', AIDEN, '07')], opened('a', AIDEN, 'Hi [CLIENT_1]'));
    p.$('[data-open=a]').click(); await settle();
    expect(p.S.client.ref).toBe(AIDEN);
    expect(p.$('.oa-row.active [data-open]').dataset.open).toBe('a');
    p.$('#oa-new').click();
    expect([p.S.client, p.S.conversationId, p.S.names]).toEqual([null, null, {}]);
  });

  test('pin, rename, move and delete each ask the server once; a refusal is shown, not hidden', async () => {
    const p = await page([chat('a', null, '07')], {
      'PATCH /api/assist/conversations/a': { ok: true }, 'PUT /api/assist/conversations/a/title': (b) => (b.reviewed ? { status: 'ok', title: 'Call [PERSON_101]', names: { PERSON_101: 'Zeb' }, known: [{ token: 'PERSON_101', name: 'Zeb', role: 'person' }] } : { status: 'review', words: [{ word: 'Zeb' }] }),
      'POST /api/assist/conversations/a/move': { httpStatus: 409, answer: 'This chat is already about a different client.' },
      'DELETE /api/assist/conversations/a': { ok: true },
    });
    const pick = (label) => { p.$('[data-chat-menu=a]').click(); p.item(label).click(); };
    const sent = (m) => p.calls.filter((c) => c.key.startsWith(m + ' /api/assist/conversations/a'));
    pick('Pin'); await settle();
    expect(sent('PATCH').map((c) => c.body)).toEqual([{ pinned: true }]);

    pick('Rename'); p.$('.oa-dlg input').value = 'Call Zeb'; p.$('.oa-dlg [type=submit]').click(); await settle();
    expect(p.$('.oa-names').textContent).toMatch(/Is any of these a person\?.*Zeb/);
    expect(p.$('.oa-dlg [type=submit]').disabled).toBe(true); // it must be answered
    p.$('.oa-names [data-v="1"]').click(); p.$('.oa-dlg [type=submit]').click(); await settle();
    expect(sent('PUT')[1].body).toEqual(expect.objectContaining({ confirmedNames: ['Zeb'], reviewed: true }));
    expect(p.$('.oa-dlg')).toBeNull();

    pick('Move to…'); p.$(`.oa-pick [data-ref="${MIA}"]`).click(); await settle();
    expect(p.$('.oa-dlg-error').textContent).toBe('This chat is already about a different client.');
    expect(JSON.stringify(sent('POST')[0].body)).not.toMatch(/Zeb|Mia/); // references only
    p.$('.oa-dlg [data-close]').click();

    pick('Delete'); expect(sent('DELETE')).toHaveLength(0); // asks first
    p.$('.oa-dlg [type=submit]').click(); await settle();
    expect(sent('DELETE')).toHaveLength(1);
    expect(p.w.localStorage.getItem('oa.map.a')).toBeNull();
  });

  test('a reply that arrives after another chat was opened stays in its own chat', async () => {
    let finish;
    const p = await page([chat('m', MIA, '07')], {
      ...opened('m', MIA, 'About [CLIENT_1]'),
      'POST /api/assist/check': { text: 'For [CLIENT_1]', hidden: [{ token: 'CLIENT_1', name: 'Aiden Blackwood-Tan' }], candidates: [], known: [{ token: 'CLIENT_1', ref: AIDEN, role: 'client' }] },
      'POST /api/assist/chat/stream': () => new Promise((r) => { finish = r; }),
    });
    p.$('#oa-input').value = 'For Aiden'; p.$('#oa-send').click(); await settle(); p.$('#oa-review-send').click(); await settle();
    p.$('[data-open=m]').click(); await settle();
    expect(p.S.busy).toBe(false);
    finish({ status: 'ok', conversationId: 'new', answer: 'Reply about [CLIENT_1]' }); await settle();
    expect([p.S.conversationId, p.S.client.ref, p.S.names.CLIENT_1]).toEqual(['m', MIA, 'Mia Testwell']);
    expect(p.$('#oa-stack').textContent).not.toMatch(/Reply|Aiden/);
    expect(JSON.parse(p.w.localStorage.getItem('oa.map.new')).known[0].ref).toBe(AIDEN);
  });

  test('a name check, a planned report and a client’s files do not follow into the next client’s chat', async () => {
    let finish;
    const p = await page([chat('m', MIA, '07')], { ...opened('m', MIA, 'About [CLIENT_1]'), 'POST /api/assist/check': () => new Promise((r) => { finish = r; }) }, { url: `/assist?client=${AIDEN}` });
    expect(p.S.client.ref).toBe(AIDEN);
    p.w.OpalAssistComposer.addText('Client file: 1 case note', 'Aiden was settled.');
    p.S.pendingReport = { kind: 'progress', label: 'Progress report' };
    p.$('#oa-input').value = 'Tidy this'; p.$('#oa-send').click(); await settle();
    p.$('[data-open=m]').click(); await settle();
    finish({ text: 'Tidy this', hidden: [], candidates: [], known: [] }); await settle();
    expect([p.S.review, p.S.pendingReport, p.w.OpalAssistComposer.attachmentsText()]).toEqual([null, null, '']);
    expect(p.$('.oa-review')).toBeNull();
  });

  test('two quick clicks: the last one wins, however the answers arrive', async () => {
    let slow;
    const p = await page([chat('a', AIDEN, '07'), chat('m', MIA, '06')], { ...opened('m', MIA, 'M'), 'GET /api/assist/conversations/a': () => new Promise((r) => { slow = r; }) });
    p.$('[data-open=a]').click(); p.$('[data-open=m]').click(); await settle();
    slow(opened('a', AIDEN, 'A')['GET /api/assist/conversations/a']); await settle();
    expect([p.S.conversationId, p.S.client.ref]).toEqual(['m', MIA]);
  });

  test('works from the keyboard', async () => {
    const p = await page([chat('a', AIDEN, '07'), chat('b', null, '06')]);
    const at = () => p.w.document.activeElement;
    p.$('#oa-client-search').focus(); p.press('#oa-client-search', 'ArrowDown');
    expect(at().textContent).toBe('Clients');
    p.press('[data-toggle=clients]', 'ArrowDown'); expect(at().dataset.toggle).toBe(AIDEN);
    p.press(`[data-toggle="${AIDEN}"]`, 'ArrowLeft');
    expect(at().getAttribute('aria-expanded')).toBe('false'); // still focused after the redraw
    expect(p.$('[data-open=a]')).toBeNull();
    p.press(`[data-toggle="${AIDEN}"]`, 'ArrowRight'); expect(p.$('[data-open=a]')).toBeTruthy();
    p.$('[data-open=a]').focus(); p.press('[data-open=a]', 'F2'); expect(p.$('.oa-dlg h2').textContent).toBe('Rename chat');
    p.press('.oa-dlg input', 'Escape'); expect(p.$('.oa-dlg')).toBeNull(); expect(at().dataset.open).toBe('a');
    p.$('[data-chat-menu=a]').click(); p.press('.oa-menu button', 'ArrowUp'); expect(at().textContent).toBe('Delete');
    at().dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); expect(at().dataset.chatMenu).toBe('a');
  });

  test('folders keep references, never names; a name in a title cannot become markup', async () => {
    const p = await page([chat('a', null, '07', { title: '<img src=x onerror=alert(1)>' })]);
    p.$('[data-add-folder]').click(); p.$(`.oa-pick [data-ref="${MIA}"]`).click(); await settle();
    expect(p.S.client.ref).toBe(MIA);
    p.$(`[data-toggle="${MIA}"]`).click();
    expect(JSON.stringify({ ...p.w.localStorage })).not.toMatch(/Mia|Testwell|Balga/);
    expect(Object.keys(JSON.parse(p.w.localStorage.getItem('oa.folders')))).toEqual([MIA]);
    expect(p.$('#oa-threads img')).toBeNull();
    expect(p.calls.every((c) => !/Mia|Testwell/.test(JSON.stringify(c)))).toBe(true);
  });

  test('the client list failing says so and leaves the chats usable', async () => {
    const p = await page([chat('b', null, '06')], { 'GET /api/assist/clients': { httpStatus: 403, error: 'Your account is not linked yet.' } });
    expect(p.text()).toMatch(/Your account is not linked yet\..*Chat b/);
  });
});
