// The account's saved copy (src/app/50-account.js), run here against a stand-in for the page and the server:
// what is read and sent, and in which order.
//   node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const L = require('../src/lib.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '../src/app/50-account.js'), 'utf8');
const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5];
const round = (id, date, extra = {}) => ({ id, date, courseId: 'c', play: 'all', done: true, course: { name: 'C', par: PAR, si: null, tee: null }, players: [{ name: 'Sam', me: true, s: PAR.slice() }], ...extra });
const state = (extra = {}) => ({ v: 1, me: { name: 'Sam', hcp: null }, settings: {}, rounds: [], courses: {}, friends: [], hcps: {}, current: null, seen: null, gone: [], ...extra });
const copyOf = st => JSON.stringify({ 'pencil.v1': JSON.stringify(st) });
const tick = () => new Promise(r => setImmediate(r));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

// One phone: its saved state, whether it starts signed in, and the account server it talks to. `server.copy`
// is the account's saved copy (text, or null for none); `server.down` makes reading and saving the copy fail,
// as a busy server does ('read': only reading it). `clock` is the time, which a test moves on by hand.
function phone(st, server, signedIn = true) {
  const store = new Map(), listeners = {}, timers = [], clock = { now: 1e12 };
  if (signedIn) store.set('account.v1', JSON.stringify({ token: 't1', email: 'sam@example.com', via: 'email', saved: 0 }));
  const P = {
    state: st, views: {}, app: { info: null, ok() {}, no() {}, tap() {}, send() { return false; } },
    render() {}, go() {}, focus() {},
    save() { if (P.onSave) P.onSave(); },
    reset() { P.state = state({ me: null }); P.save(); },
    restore(s) { P.state = s; P.save(); },
    // As engine.js joins a saved copy, less the tidying.
    join(saved) {
      const before = JSON.stringify(P.state), both = L.joinStates(P.state, saved);
      if (JSON.stringify(both) === before) return false;
      P.state = both; P.save();
      return true;
    },
  };
  const document = {
    hidden: false,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
  };
  const fetch = async (url, opts = {}) => {
    const at = url.replace('https://dailies.teloone.au/api/account', ''), method = opts.method || 'GET';
    server.calls.push(method + ' ' + at);
    const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (at === '/email') return answer(200, { sent: true });
    if (at === '/email/verify') return answer(200, { token: 't2', email: 'sam@example.com', via: 'email' });
    if (server.down === true || (server.down === 'read' && method === 'GET')) return answer(503, { code: 'try-again' });
    if (at === '/data/pencil' && method === 'GET') return answer(200, { data: server.copy ? JSON.parse(server.copy) : {}, updated: 1 });
    if (at === '/data/pencil' && method === 'PUT') { server.copy = JSON.stringify(JSON.parse(opts.body).data); server.puts++; return answer(200, { updated: 2 }); }
    return answer(404, { code: 'not-found' });
  };
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); } };
  const sandbox = {
    window: { L, P }, document, localStorage, fetch, location: { hash: '#/' }, Date: { now: () => clock.now },
    // Timers never run by themselves here: a test runs the ones it wants.
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = null; },
  };
  vm.runInNewContext(SOURCE, sandbox);
  const show = hidden => { document.hidden = hidden; (listeners.visibilitychange || []).forEach(fn => fn()); };
  return { P, server, timers, clock, later: mins => { clock.now += mins * 60000; }, hide: () => show(true), front: () => show(false), kept: () => JSON.parse(JSON.parse(server.copy)['pencil.v1']), account: () => JSON.parse(store.get('account.v1') || 'null') };
}
const serverWith = st => ({ copy: st ? copyOf(st) : null, down: false, calls: [], puts: 0 });

test('a copy that could not be read is never overwritten: a new phone, a busy server', async () => {
  // The account holds two rounds from the old phone. The new phone has none, and its first read fails.
  const server = serverWith(state({ rounds: [round('a', '2026-11-01'), round('b', '2026-11-08')] }));
  server.down = true;
  const ph = phone(state(), server);
  await settle();
  ph.hide();                                             // the app goes to the background: it would save now
  await settle();
  server.down = false;
  ph.P.state.settings.units = 'yd'; ph.P.save();         // a change here, and the save it asks for
  ph.timers.filter(t => t.fn && t.ms > 100000).forEach(t => t.fn());
  await settle();
  assert.deepEqual(ph.kept().rounds.map(r => r.id), ['a', 'b']);       // still there, and now here too
  assert.deepEqual(ph.P.state.rounds.map(r => r.id), ['a', 'b']);
  assert.equal(ph.kept().settings.units, 'yd');
});

test('signing in on a new phone when the read fails sends nothing; the rounds come once it works', async () => {
  const server = serverWith(state({ rounds: [round('a', '2026-11-01')] }));
  const ph = phone(state({ me: null }), server, false);
  const ui = {}, ctx = { ui, args: [], set(patch) { Object.assign(ui, patch); }, live: () => true, go() {}, back() {} };
  ui.email = 'sam@example.com';
  ph.P.views.signin.vals(ctx).submit({ preventDefault() {} });
  await settle();
  assert.equal(ui.step, 'code');
  // The code is right, but the account's copy can't be read just then (saving would work).
  server.down = 'read';
  ph.P.views.signin.vals(ctx).setCode({ target: { value: '123456' } });
  await settle();
  assert.equal(ph.account().token, 't2');
  ph.hide();
  await settle();
  assert.equal(server.puts, 0);
  assert.deepEqual(ph.kept().rounds.map(r => r.id), ['a']);
  // Back at the front with the server reachable: the saved round arrives, and only then is anything sent.
  server.down = false;
  ph.front();
  await settle();
  assert.deepEqual(ph.P.state.rounds.map(r => r.id), ['a']);
  assert.equal(ph.P.state.me.name, 'Sam');
  assert.equal(server.puts, 0);                          // and it is the same as the account's copy, so nothing needs sending
  assert.ok(ph.account().saved > 0);
});

test('two phones: each reads the other’s rounds before it saves', async () => {
  const server = serverWith(state({ rounds: [round('a', '2026-11-01')] }));
  const one = phone(state({ rounds: [round('a', '2026-11-01')] }), server);
  const two = phone(state({ rounds: [round('a', '2026-11-01')] }), server);
  await settle();
  // Phone two plays a round and leaves. Phone one, open all the while, plays one too and is then put away:
  // it has not read the account for a while, so it reads it again before it saves.
  two.P.state.rounds.push(round('b', '2026-11-08')); two.P.save(); two.hide();
  await settle();
  one.later(30);
  one.P.state.rounds.push(round('c', '2026-11-09')); one.P.save(); one.hide();
  await settle();
  assert.deepEqual(one.P.state.rounds.map(r => r.id), ['a', 'b', 'c']);
  assert.deepEqual(one.kept().rounds.map(r => r.id), ['a', 'b', 'c']);
  two.front();
  await settle();
  assert.deepEqual(two.P.state.rounds.map(r => r.id), ['a', 'b', 'c']);
});

test('a backup put back replaces the account’s copy, even if the first try fails', async () => {
  const server = serverWith(state({ rounds: [round('a', '2026-11-01'), round('b', '2026-11-08')] }));
  const ph = phone(state({ rounds: [round('a', '2026-11-01'), round('b', '2026-11-08')] }), server);
  await settle();
  server.down = true;
  ph.P.restore(state({ rounds: [round('z', '2026-10-01')] }));
  await settle();
  assert.equal(ph.account().replace, 1);
  server.down = false;
  ph.hide(); await settle(); ph.front(); await settle();
  assert.deepEqual(ph.kept().rounds.map(r => r.id), ['z']);
  assert.deepEqual(ph.P.state.rounds.map(r => r.id), ['z']);
  assert.equal(ph.account().replace, undefined);
});

test('courses seen in another order are not a change worth saving', async () => {
  const c = id => ({ id, name: id, par: PAR, si: null, tees: [{}], mine: true });
  const server = serverWith(null);
  const ph = phone(state({ courses: { a: c('a'), b: c('b') } }), server);
  await settle();
  assert.equal(server.puts, 1);                          // the first copy goes as soon as the account has been read
  ph.hide(); await settle(); ph.front(); await settle();
  ph.P.state.courses = { b: c('b'), a: c('a') }; ph.P.save();
  ph.hide(); await settle();
  assert.equal(server.puts, 1);
});
