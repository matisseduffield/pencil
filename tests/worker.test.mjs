import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';
import { memoryDb, seed, DEMO_COURSES } from '../scripts/d1.mjs';
import { pinLive, townKeys } from '../worker/town.mjs';

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];
function env(extra = {}) {
  const DB = memoryDb();
  seed(DB, DEMO_COURSES);
  return { DB, ...extra };
}
const call = (e, path, init = {}, cf) => {
  const req = new Request('https://icant.golf' + path, { ...init, headers: { 'cf-connecting-ip': '203.0.113.7', origin: 'https://appassets.androidplatform.net', ...(init.headers || {}) } });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });
  return worker.fetch(req, e);
};
const body = async res => ({ status: res.status, ...(await res.json()) });

// A pretend Claude: remembers what it was asked and answers with the card it was given.
function fakeClaude(card, stop = 'end_turn') {
  const calls = [];
  return {
    calls,
    messages: { create: async req => { calls.push(req); return { stop_reason: stop, content: [{ type: 'text', text: JSON.stringify(card) }], usage: { input_tokens: 1900, output_tokens: 700 } }; } },
  };
}
const YARDS = { 3: 170, 4: 400, 5: 540 };     // believable hole lengths for each par
const CARD = {
  is_scorecard: true, name: 'Pinecrest Golf Club', holes: 18, par: PAR, par_totals: [36, 36], stroke_index: [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 18, 4, 10, 14], units: 'yards',
  tees: [{ name: 'Blue', colour: 'blue', lengths: PAR.map(p => YARDS[p]), totals: [0, 0], rating: 71.4, slope: 127 }, { name: 'Red', colour: 'red', lengths: PAR.map(p => YARDS[p] - 60), totals: [], rating: 0, slope: 0 }],
  unsure: ['Blue 12'],
};
// Most tests are about one read: the quick reader, with no second read.
const one = claude => ({ CLAUDE: claude, SCAN_FIRST: 'quick' });
const photo = (e, type = 'image/jpeg', bytes = new Uint8Array([255, 216, 255, 1, 2, 3])) => call(e, '/api/scan', { method: 'POST', headers: { 'content-type': type }, body: bytes });

test('search by name finds approved courses only', async () => {
  const e = env();
  seed(e.DB, [{ id: 'hidden0000000000', name: 'Riverbend Hidden', par: PAR, status: 'new' }]);
  const out = await body(await call(e, '/api/courses?q=river'));
  assert.deepEqual(out.courses.map(c => c.name), ['Riverside']);
  assert.equal(out.courses[0].tees.length, 3);
  assert.equal((await body(await call(e, '/api/courses?q=100%25'))).courses.length, 0);
});

test('a word many courses share still finds the nearest ones first, even with hundreds far away', async () => {
  const e = env();
  const far = Array.from({ length: 400 }, (_, i) => ({ id: 'pinesfar' + String(i).padStart(8, '0'), name: 'Pines ' + i, par: PAR, lat: 40 + i / 100, lng: -100 }));
  seed(e.DB, [...far, { id: 'pinesnear0000000', name: 'Adelaide Pines', par: PAR, lat: -34.9, lng: 138.6 }]);
  const out = await body(await call(e, '/api/courses?q=pines&lat=-34.9&lng=138.58&limit=3'));
  assert.equal(out.courses[0].name, 'Adelaide Pines');
});

test('search by name goes through the search index, which keeps up with changes', async () => {
  const e = env();
  seed(e.DB, [{ id: 'royal00000000000', name: 'Royal Adelaide Golf Club', par: PAR, lat: -34.9, lng: 138.5 }]);
  const names = async q => (await body(await call(e, '/api/courses?q=' + encodeURIComponent(q)))).courses.map(c => c.name);
  assert.deepEqual(await names('adelaide royal'), ['Royal Adelaide Golf Club']);
  assert.deepEqual(await names('laide'), ['Royal Adelaide Golf Club']);           // inside a word, as before
  const plain = await body(await call(e, '/api/courses?q=golf%20club&lat=-34.9&lng=138.6'));     // only plain words: nearby
  assert.deepEqual(plain.courses.map(c => c.name), ['Royal Adelaide Golf Club']);
  assert.deepEqual(await names('royal a'), ['Royal Adelaide Golf Club']);          // a one-letter word is still checked
  assert.deepEqual(await names('royal z'), []);
  // The index first, then each course by its rowid: never a walk through the whole library.
  const plan = e.DB.raw.prepare("EXPLAIN QUERY PLAN SELECT c.id FROM course_find CROSS JOIN courses c ON c.rowid = course_find.rowid WHERE course_find MATCH ? AND c.status = 'ok' AND c.find LIKE ? ORDER BY c.lat").all('"royal"', '%royal%').map(r => r.detail);
  assert.match(plan[0], /VIRTUAL TABLE INDEX/);
  assert.match(plan[1], /INTEGER PRIMARY KEY/);
  e.DB.raw.prepare("UPDATE courses SET find = 'kooyonga' WHERE id = 'royal00000000000'").run();
  assert.deepEqual(await names('royal'), []);
  assert.deepEqual(await names('kooyonga'), ['Royal Adelaide Golf Club']);
  e.DB.raw.prepare("DELETE FROM courses WHERE id = 'royal00000000000'").run();
  assert.deepEqual(await names('kooyonga'), []);
});

test('one or two letters typed: nearby names that have them, or names that start with them', async () => {
  const e = env();
  const near = await body(await call(e, '/api/courses?q=hi&lat=-34.9&lng=138.58'));
  assert.deepEqual(near.courses.map(c => c.name), ['Highfield']);
  const anywhere = await body(await call(e, '/api/courses?q=la'));
  assert.deepEqual(anywhere.courses.map(c => c.name), ['Lakeside']);
});

test('nearest first when the phone says where it is, and nothing about the caller comes back', async () => {
  const out = await body(await call(env(), '/api/courses?lat=-34.9&lng=138.58&limit=3'));
  assert.deepEqual(out.courses.map(c => c.name), ['Riverside', 'Lakeside', 'Highfield']);
  assert.deepEqual(Object.keys(out.courses[0]).sort(), ['id', 'lat', 'lng', 'name', 'par', 'si', 'tees']);
});

test('with no place given, the rough place from the network orders the list', async () => {
  const out = await body(await call(env(), '/api/courses', {}, { latitude: '-35.02', longitude: '138.51' }));
  assert.equal(out.courses[0].name, 'Bayview');
  assert.deepEqual((await body(await call(env(), '/api/courses'))).courses, []);
});

test('a typed-in course is kept back until approved', async () => {
  const e = env();
  const res = await body(await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ id: 'abcdefgh12345678', name: ' Pinecrest ', par: PAR }) }));
  assert.equal(res.id, 'abcdefgh12345678');
  assert.equal((await body(await call(e, '/api/courses?q=pinecrest'))).courses.length, 0);
  const row = e.DB.raw.prepare("SELECT name, status, src FROM courses WHERE id = 'abcdefgh12345678'").get();
  assert.deepEqual({ ...row }, { name: 'Pinecrest', status: 'new', src: 'user' });
  e.DB.raw.exec("UPDATE courses SET status = 'ok' WHERE id = 'abcdefgh12345678'");
  assert.equal((await body(await call(e, '/api/courses?q=pinecrest'))).courses.length, 1);
});

test('bad courses are refused, and an id cannot overwrite a course', async () => {
  const e = env();
  assert.equal((await call(e, '/api/courses', { method: 'POST', body: '{' })).status, 400);
  assert.equal((await body(await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ name: 'X', par: PAR }) }))).error, 'name');
  assert.equal((await call(e, '/api/courses', { method: 'POST', body: 'x'.repeat(20001) })).status, 413);
  await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ id: 'riverside0000000', name: 'Vandal', par: PAR }) });
  assert.equal((await body(await call(e, '/api/courses?q=riverside'))).courses[0].name, 'Riverside');
});

test('only so many courses a day from one address, and no address is stored', async () => {
  const e = env();
  const send = () => call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ name: 'Pinecrest', par: PAR }) });
  for (let i = 0; i < 20; i++) assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
  const keys = e.DB.raw.prepare('SELECT key FROM limits').all().map(r => r.key);
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^add:[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(e.DB.raw.prepare('SELECT * FROM limits').all()).includes('203.0.113.7'));
  // Addresses on the same IPv6 network count as one caller.
  const v6 = ip => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ name: 'Pinecrest', par: PAR }) });
  await v6('2001:db8:1:2:aaaa::1'); await v6('2001:db8:1:2:bbbb::2'); await v6('2001:0db8:1:2::9');
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM limits').get().n, 2);
  // "::" is written out before the network is taken: 2001:db8::5 is network 2001:db8:0:0, not 2001:db8::5.
  await v6('2001:db8::5'); await v6('2001:db8:0:0:1:2:3:4');
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM limits').get().n, 3);
  // Someone else is not held up.
  assert.equal((await call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': '198.51.2.7' }, body: JSON.stringify({ name: 'Pinecrest', par: PAR }) })).status, 200);
});

test('the first card typed for a course with none fills it for everyone, keeping its name and place', async () => {
  const e = env();
  seed(e.DB, [{ id: 'osmw123', name: 'Echunga Golf Club', par: [], lat: -35.09, lng: 138.79 }]);
  e.DB.raw.exec("UPDATE courses SET src = 'osm' WHERE id = 'osmw123'");
  assert.deepEqual((await body(await call(e, '/api/courses?q=echunga'))).courses[0].par, []);
  const send = par => call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ for: 'osmw123', name: 'Something Rude', par, lat: 1, lng: 1, tees: [{ name: 'Rude words', m: par.map(p => p * 90) }, { name: 'Blue' }] }) });
  assert.deepEqual(await body(await send(PAR)), { status: 200, id: 'osmw123', filled: true });
  assert.deepEqual(await body(await send(PAR.map(() => 3))), { status: 200, id: 'osmw123', filled: false });
  const c = (await body(await call(e, '/api/courses?q=echunga'))).courses[0];
  assert.deepEqual([c.name, c.par, c.lat], ['Echunga Golf Club', PAR, -35.09]);
  // Only numbers and plain tee words get through: nothing typed is published unread.
  assert.deepEqual(c.tees.map(t => t.name), ['', 'Blue']);
  assert.equal(c.tees[0].m[0], 360);
  assert.ok(!JSON.stringify(c).includes('Rude'));
  assert.deepEqual({ ...e.DB.raw.prepare("SELECT holes, src, status FROM courses WHERE id = 'osmw123'").get() }, { holes: 18, src: 'osm+user', status: 'ok' });
  // A card "for" a course that is not there is just a new course, kept back as usual.
  await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ for: 'nope', name: 'Pinecrest', par: PAR }) });
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM courses WHERE status = 'new'").get().n, 1);
});

test('a correction to a card is kept aside, and nobody sees it until it is accepted', async () => {
  const e = env();
  seed(e.DB, [{ id: 'osmw123', name: 'Echunga Golf Club', par: [], lat: -35.09, lng: 138.79 }]);
  const send = (key, par, more = {}) => call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ [key]: 'osmw123', name: 'Something Rude', par, tees: [{ name: 'Rude words', rating: 71.4, slope: 128 }], ...more }) });
  await send('for', PAR);
  const fixed = PAR.slice(); fixed[0] = 5;
  assert.deepEqual(await body(await send('fix', fixed)), { status: 200, id: 'osmw123', filled: false });
  // The card everyone sees is the first one still.
  assert.deepEqual((await body(await call(e, '/api/courses?q=echunga'))).courses[0].par, PAR);
  const rows = e.DB.raw.prepare('SELECT course, data FROM fixes').all();
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].course, JSON.parse(rows[0].data).par[0], JSON.parse(rows[0].data).name], ['osmw123', 5, 'Echunga Golf Club']);
  assert.ok(!rows[0].data.includes('Rude'));
  // The same correction again adds nothing, the same card as now adds nothing, and one course holds only so many.
  await send('fix', fixed); await send('fix', PAR); await send('for', fixed);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n, 1);
  for (let i = 0; i < 8; i++) await send('fix', PAR.map((p, h) => (h === i + 1 ? 6 : p)));
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n, 5);
});

test('a course still waiting to be approved is never changed underneath the owner: a change waits as a correction', async () => {
  const e = env();
  await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ id: 'abcdefgh12345678', name: 'Pinecrest', par: PAR }) });
  const fixed = PAR.slice(); fixed[17] = 4;
  await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ fix: 'abcdefgh12345678', id: 'abcdefgh12345678', name: 'Something Rude', par: fixed }) });
  const row = e.DB.raw.prepare("SELECT name, status, data FROM courses WHERE id = 'abcdefgh12345678'").get();
  assert.deepEqual([row.name, row.status, JSON.parse(row.data).par[17]], ['Pinecrest', 'new', 5]);
  const fix = e.DB.raw.prepare('SELECT course, data FROM fixes').all();
  assert.deepEqual([fix.length, fix[0].course, JSON.parse(fix[0].data).name, JSON.parse(fix[0].data).par[17]], [1, 'abcdefgh12345678', 'Something Rude', 4]);
  // A correction for a course the library has never heard of is simply a new course, kept back.
  await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ fix: 'zzzzzzzz12345678', id: 'zzzzzzzz12345678', name: 'Lone Pine', par: PAR }) });
  assert.equal(e.DB.raw.prepare("SELECT status FROM courses WHERE id = 'zzzzzzzz12345678'").get().status, 'new');
});

test('saving a card with nothing changed sends no correction, and a tee keeps the name the library already shows', async () => {
  const e = env();
  seed(e.DB, [{ id: 'osmw9', name: 'Mount Osmond', par: PAR, tees: [{ name: 'Mens', dot: '#5B8DEF', m: PAR.map(p => p * 90), rating: 70.1, slope: 121 }, { name: 'Blue', dot: '#EAEAEA', m: null }] }]);
  const now = JSON.parse(e.DB.raw.prepare("SELECT data FROM courses WHERE id = 'osmw9'").get().data);
  const send = c => call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ fix: 'osmw9', ...c }) });
  await send(now);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n, 0);
  await send({ ...now, tees: [{ ...now.tees[0], slope: 124 }, { ...now.tees[1], name: 'Rude words' }] });
  const fix = JSON.parse(e.DB.raw.prepare('SELECT data FROM fixes').get().data);
  assert.deepEqual([fix.tees[0].name, fix.tees[0].slope, fix.tees[1].name], ['Mens', 124, 'Blue']);
});

test('a correction remembers whether it was scanned or typed', async () => {
  const e = env();
  const send = (id, more) => call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ fix: id, name: 'Any name', par: [5, ...PAR.slice(1)], ...more }) });
  await send('riverside0000000', { src: 'scan' });
  await send('lakeside00000000', {});
  assert.deepEqual(e.DB.raw.prepare('SELECT course, how FROM fixes ORDER BY course').all().map(r => [r.course, r.how]), [['lakeside00000000', 'user'], ['riverside0000000', 'scan']]);
});

// The library deciding for itself (worker/agree.mjs), switched on by AUTO_FROM.
const ON = { AUTO_FROM: '2026-01-01', PLACE_FROM: '2026-01-01' };
// A clean read of Mount Osmond's card: nothing in doubt, its name printed, and an index the library lacks.
const OSMOND = { ...CARD, name: 'Mount Osmond Golf Club', unsure: [] };
async function osmond(vars = ON, card = OSMOND) {
  const e = env({ ...one(fakeClaude(card)), ...vars });
  seed(e.DB, [{ id: 'osmw9', name: 'Mount Osmond', par: PAR }]);
  const read = await body(await photo(e));
  const post = (more = {}, ip = '203.0.113.7') => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ fix: 'osmw9', name: 'Mount Osmond', par: PAR, ...more }) });
  const scanned = (more = {}, ip) => post({ src: 'scan', ...read.course, name: 'Mount Osmond', proof: read.proof, ...more }, ip);
  const library = async () => (await body(await call(e, '/api/courses?q=osmond'))).courses[0];
  const waitingFixes = () => e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n;
  return { e, read, post, scanned, library, waitingFixes };
}
const parWith = (changes) => PAR.map((p, i) => changes[i + 1] ?? p);

test('a clean scan comes with a proof; a read with a doubt or no name does not', async () => {
  const { read } = await osmond();
  assert.deepEqual(Object.keys(read.proof).sort(), ['day', 'name', 'sig']);
  assert.equal(read.proof.name, 'Mount Osmond Golf Club');
  assert.equal((await body(await photo(env(one(fakeClaude(CARD)))))).proof, undefined);
  assert.equal((await body(await photo(env(one(fakeClaude({ ...OSMOND, name: '' })))))).proof, undefined);
});

test('a clean scan of the course\'s own card goes live at once, and the card it replaced is kept', async () => {
  const { e, read, scanned, library, waitingFixes } = await osmond();
  assert.deepEqual(await body(await scanned()), { status: 200, id: 'osmw9', filled: false, shared: true });
  assert.deepEqual((await library()).si, read.course.si);
  // The scan's own tees come in with it.
  assert.deepEqual((await library()).tees.map(t => t.name), ['Blue', 'Red']);
  assert.equal(waitingFixes(), 1);
  assert.deepEqual({ ...e.DB.raw.prepare("SELECT card_src, src FROM courses WHERE id = 'osmw9'").get() }, { card_src: 'scan', src: 'seed+auto' });
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM history WHERE course = 'osmw9'").get().n, 1);
  // A second scan saying otherwise is a tie: the card stays as it is.
  await scanned({ si: read.course.si.map(v => 19 - v) }, '198.51.1.7');
  assert.deepEqual((await library()).si, read.course.si);
});

test('a typed number goes live when a second sender agrees, and only the numbers they agree on', async () => {
  const { e, post, library, waitingFixes } = await osmond();
  await post({ par: parWith({ 1: 5, 13: 5 }) }, '198.51.1.7');
  assert.deepEqual((await library()).par, PAR);
  // The same sender again is still one sender.
  await post({ par: parWith({ 13: 5 }) }, '198.51.1.7');
  assert.deepEqual((await library()).par, PAR);
  assert.equal(waitingFixes(), 1);
  // A second sender who says the same about hole 13: that goes live. Hole 1 stays: one says 5, and the first
  // sender's newer card (and then a third's) leaves it at 4.
  await post({ par: parWith({ 1: 5, 13: 5 }) }, '198.51.2.7');
  assert.deepEqual([(await library()).par[0], (await library()).par[12]], [4, 5]);
  await post({ par: parWith({ 13: 5 }) }, '198.51.3.7');
  const c = await library();
  assert.deepEqual([c.par[0], c.par[12]], [4, 5]);
  assert.equal(e.DB.raw.prepare("SELECT card_src FROM courses WHERE id = 'osmw9'").get().card_src, 'user');
  // The corrections are kept, so their votes keep counting (the third matched the card by then, so it was not kept).
  assert.equal(waitingFixes(), 2);
});

test('the answer with the most senders wins, and a tie changes nothing', async () => {
  const { post, library } = await osmond();
  await post({ par: parWith({ 13: 5 }) }, '198.51.1.7');
  await post({ par: parWith({ 13: 3 }) }, '198.51.2.7');
  assert.equal((await library()).par[12], 4);
  await post({ par: parWith({ 13: 5 }) }, '198.51.3.7');
  assert.equal((await library()).par[12], 5);
  // Two against two: it stays, so two cards cannot keep swapping.
  await post({ par: parWith({ 13: 3 }) }, '198.51.4.7');
  assert.equal((await library()).par[12], 5);
  await post({ par: parWith({ 13: 3 }) }, '198.51.5.7');
  assert.equal((await library()).par[12], 3);
});

test('a card from the club\'s website needs two senders, even with a clean scan', async () => {
  const { e, read, scanned, post, library } = await osmond();
  e.DB.raw.exec("UPDATE courses SET card_src = 'club' WHERE id = 'osmw9'");
  await scanned();
  assert.equal((await library()).si, null);
  await post({ si: read.course.si }, '198.51.9.7');
  assert.deepEqual((await library()).si, read.course.si);
});

test('a scan of another course\'s card, or with a number changed after the read, is one typed vote', async () => {
  let t = await osmond(ON, { ...OSMOND, name: 'Pinecrest Golf Club' });
  await t.scanned();
  assert.equal((await t.library()).si, null);
  t = await osmond();
  await t.scanned({ si: t.read.course.si.map(v => 19 - v) });
  await t.scanned({ proof: { ...t.read.proof, sig: '00' + t.read.proof.sig.slice(2) } }, '198.51.1.7');
  assert.equal((await t.library()).si, null);
});

test('changing the number of holes takes two senders who send the same card', async () => {
  const { post, library } = await osmond();
  const nine = { par: PAR.slice(0, 9), tees: [{}] };
  await post(nine, '198.51.1.7');
  assert.equal((await library()).par.length, 18);
  await post(nine, '198.51.2.7');
  assert.equal((await library()).par.length, 9);
});

test('before AUTO_FROM a correction just waits, and no sender code is kept', async () => {
  const { e, post, library } = await osmond({});
  await post({ par: parWith({ 13: 5 }) }, '198.51.1.7');
  await post({ par: parWith({ 13: 5 }) }, '198.51.2.7');
  assert.equal((await library()).par[12], 4);
  assert.deepEqual(e.DB.raw.prepare('SELECT who FROM fixes').all().map(r => r.who), [null]);
});

test('a new course goes live from a clean scan with its name, or when three senders add it', async () => {
  // Three senders, the same name and pars: the first goes live, the others are copies. Two are not enough.
  let e = env(ON);
  const add = (name, ip, par = PAR, more = {}) => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ name, par, ...more }) });
  const a = (await body(await add('Wirrina Cove Golf Club', '198.51.1.7'))).id;
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(a).status, 'new');
  const b = (await body(await add('wirrina cove', '198.51.2.7'))).id;
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(a).status, 'new');
  // A neighbour on the same block of addresses is the same sender.
  await add('Wirrina Cove', '198.51.2.99');
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(a).status, 'new');
  const c = (await body(await add('Wirrina Cove Golf Club', '198.51.3.7'))).id;
  assert.deepEqual(e.DB.raw.prepare('SELECT id, status, who FROM courses WHERE id IN (?, ?, ?) ORDER BY status DESC, rowid').all(a, b, c).map(r => [r.id, r.status, r.who]), [[a, 'ok', null], [b, 'no', null], [c, 'no', null]]);
  // Other pars, the same sender twice, or no telling words: it waits.
  e = env(ON);
  await add('Kuitpo Golf Club', '198.51.1.7'); await add('Kuitpo Golf Club', '198.51.1.7'); await add('Kuitpo Golf Club', '198.51.2.7', parWith({ 1: 5 }));
  await add('Golf Club', '198.51.3.7'); await add('Golf Club', '198.51.4.7');
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM courses WHERE status = 'new'").get().n, 5);
  // A name the library already has (Riverside is a demo course): it waits, as it is most likely that course.
  await add('Riverside Golf Club', '198.51.5.7'); await add('Riverside Golf Club', '198.51.6.7');
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM courses WHERE status = 'new' AND name = 'Riverside Golf Club'").get().n, 2);
  // A clean scan whose printed name is the course's name: live at once.
  e = env({ ...one(fakeClaude({ ...OSMOND, name: 'Wirrina Cove Golf Club' })), ...ON });
  const read = await body(await photo(e));
  const out = await body(await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ src: 'scan', ...read.course, proof: read.proof }) }));
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(out.id).status, 'ok');
});

test('a new course takes its place from a nameless course on the map, never from what was sent', async () => {
  const e = env(ON);
  const NINE = [3, 3, 3, 3, 3, 3, 3, 3, 3];
  e.DB.raw.exec(`INSERT INTO spots (id, cc, lat, lng, par) VALUES
    ('osmw50', 'AU', -34.8821, 138.6503, '${JSON.stringify(NINE)}'),
    ('osmw51', 'AU', -34.9500, 138.7000, NULL),
    ('osmw52', 'AU', -34.7000, 138.5000, '${JSON.stringify(PAR)}'),
    ('osmw53', 'AU', -34.8900, 138.6600, '${JSON.stringify(PAR.map(() => 4))}')`);
  const add = (more, cf) => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': '198.51.9.7' }, body: JSON.stringify({ name: 'Lochiel Park Par 3', par: NINE, ...more }) }, cf);
  const place = async res => { const id = (await body(res)).id; return { ...e.DB.raw.prepare('SELECT lat, lng, osm FROM courses WHERE id = ?').get(id) }; };
  // The phone's rounded position, about a kilometre out: the drawing near it, with the map's own position.
  assert.deepEqual(await place(await add({ near: { lat: -34.88, lng: 138.66 }, lat: 1, lng: 1 })), { lat: -34.8821, lng: 138.6503, osm: 'osmw50' });
  // Only the network's rough guess: a drawing whose pars are the card's, within 50 km.
  assert.equal((await place(await add({}, { latitude: '-34.93', longitude: '138.60' }))).osm, 'osmw50');
  // Pars the map has that differ: never that drawing, even right beside the phone.
  assert.equal((await place(await add({ par: PAR.map(() => 4).slice(0, 9).map((p, i) => (i ? p : 5)), near: { lat: -34.89, lng: 138.66 } }))).osm, null);
  // A drawing without holes on the map: only with the phone's position near it.
  assert.equal((await place(await add({ par: PAR, near: { lat: -34.95, lng: 138.70 } }))).osm, 'osmw51');
  assert.equal((await place(await add({ par: PAR.map(() => 5) }, { latitude: '-34.95', longitude: '138.70' }))).osm, null);
  // Nothing sent and no guess, or nothing near: no place, as before.
  assert.deepEqual(await place(await add({ lat: -34.9, lng: 138.6 })), { lat: null, lng: null, osm: null });
  assert.equal((await place(await add({ near: { lat: -20, lng: 130 } }))).osm, null);
  // Before PLACE_FROM, nothing is matched.
  e.PLACE_FROM = '2999-01-01';
  assert.equal((await place(await add({ near: { lat: -34.88, lng: 138.66 } }))).osm, null);
  e.PLACE_FROM = '2026-01-01';
  // Once a course in the library has a drawing, no other course is matched to it.
  e.DB.raw.exec("UPDATE courses SET status = 'ok' WHERE osm = 'osmw50'");
  assert.equal((await place(await add({ near: { lat: -34.88, lng: 138.66 } }))).osm, null);
});

test('when three senders add a course, the copy that goes live takes the place the others found', async () => {
  const e = env(ON);
  e.DB.raw.exec("INSERT INTO spots (id, cc, lat, lng) VALUES ('osmw60', 'AU', -35.5, 138.2)");
  const add = (ip, more = {}) => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ name: 'Wirrina Cove Golf Club', par: PAR, ...more }) });
  const a = (await body(await add('198.51.1.7'))).id;
  await add('198.51.2.7', { near: { lat: -35.5, lng: 138.21 } });
  await add('198.51.3.7', { near: { lat: -35.51, lng: 138.2 } });
  assert.deepEqual({ ...e.DB.raw.prepare('SELECT status, lat, lng, osm FROM courses WHERE id = ?').get(a) }, { status: 'ok', lat: -35.5, lng: 138.2, osm: 'osmw60' });
});

// The towns of the world (worker/town.mjs): a course no drawing fits takes the place of one.
const TOWNS = `INSERT INTO towns (key, name, cc, lat, lng) VALUES
  ('port lincoln', 'Port Lincoln', 'AU', -34.726, 135.874), ('lincoln', 'Lincoln', 'AU', -34.9, 135.9), ('lincoln', 'Lincoln', 'GB', 53.227, -0.538),
  ('tumby bay', 'Tumby Bay', 'AU', -34.375, 136.103), ('cummins', 'Cummins', 'AU', -34.264, 135.726),
  ('lashio', 'Lashio', 'MM', 22.936, 97.75), ('stirling', 'Stirling', 'AU', -35.002, 138.72), ('stirling', 'Stirling', 'GB', 56.119, -3.937)`;

test('a new course no drawing fits takes the place of a town: the one it names, or the nearest to the phone', async () => {
  const e = env({ ...ON, TOWN_FROM: '2026-01-01' });
  e.DB.raw.exec(TOWNS);
  let ip = 10;
  const add = (name, more, cf) => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': '198.51.9.' + ip++ }, body: JSON.stringify({ name, par: PAR, ...more }) }, cf);
  const place = async res => { const id = (await body(res)).id; return { ...e.DB.raw.prepare('SELECT lat, lng, osm, cc, place FROM courses WHERE id = ?').get(id) }; };
  // The phone is beside Tumby Bay, but the name says Port Lincoln, 45 km away: the town it names, and the longer name.
  assert.deepEqual(await place(await add('Port Lincoln Golf Club', { near: { lat: -34.38, lng: 136.1 } })), { lat: -34.726, lng: 135.874, osm: null, cc: 'AU', place: 'Port Lincoln' });
  // Only the network's guess: still the town it names, if that is within 300 km.
  assert.equal((await place(await add('Lincoln Links', {}, { latitude: '-34.9', longitude: '140.6' }))).place, null);
  assert.equal((await place(await add('Lincoln Links', {}, { latitude: '-34.7', longitude: '135.9' }))).place, 'Lincoln');
  // No town in the name: the nearest town to the phone, within 30 km. Never from the network's guess.
  assert.deepEqual(await place(await add('The Dunes', { near: { lat: -34.3, lng: 135.75 } })), { lat: -34.264, lng: 135.726, osm: null, cc: 'AU', place: 'Cummins' });
  assert.equal((await place(await add('The Dunes Two', {}, { latitude: '-34.3', longitude: '135.75' }))).lat, null);
  assert.equal((await place(await add('The Dunes Three', { near: { lat: -30, lng: 130 } }))).lat, null);
  // A position sent in the body is never used, and with nothing to go by there is no place.
  assert.equal((await place(await add('Lashio Golf Club', { lat: 22.9, lng: 97.7 }))).lat, null);
  // A drawing of the course on the map comes first, and brings its country.
  e.DB.raw.exec("INSERT INTO spots (id, cc, lat, lng) VALUES ('osmw70', 'AU', -34.37, 136.11)");
  assert.deepEqual(await place(await add('Tumby Bay Golf Club', { near: { lat: -34.38, lng: 136.1 } })), { lat: -34.37, lng: 136.11, osm: 'osmw70', cc: 'AU', place: null });
  // Before TOWN_FROM, or with no towns loaded, a course is saved with no place as before.
  e.TOWN_FROM = '2999-01-01';
  assert.equal((await place(await add('Cummins Golf Club', { near: { lat: -34.26, lng: 135.73 } }))).lat, null);
  e.TOWN_FROM = '2026-01-01';
  e.DB.raw.exec('DROP TABLE towns');
  const res = await add('Cummins Country Club', { near: { lat: -34.26, lng: 135.73 } });
  assert.equal(res.status, 200);
  assert.equal((await place(res)).lat, null);
});

test('when three senders add a course and none found a drawing, the live copy takes the town another found', async () => {
  const e = env({ ...ON, TOWN_FROM: '2026-01-01' });
  e.DB.raw.exec(TOWNS);
  const add = (ip, more = {}) => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ name: 'Koppio Hills', par: PAR, ...more }) });
  const a = (await body(await add('198.51.1.7'))).id;
  await add('198.51.2.7');
  await add('198.51.3.7', { near: { lat: -34.3, lng: 135.75 } });
  assert.deepEqual({ ...e.DB.raw.prepare('SELECT status, lat, lng, osm, cc, place FROM courses WHERE id = ?').get(a) }, { status: 'ok', lat: -34.264, lng: 135.726, osm: null, cc: 'AU', place: 'Cummins' });
});

test('a live course with no place takes the one town it names, and only if no other town shares the name', async () => {
  const e = env();
  e.DB.raw.exec(TOWNS);
  const put = (id, name, cc) => e.DB.raw.prepare("INSERT INTO courses (id, name, name_lc, find, holes, data, status, src, created, cc) VALUES (?, ?, ?, ?, 18, '{}', 'ok', 'user', '2026-12-01', ?)").run(id, name, name.toLowerCase(), name.toLowerCase(), cc || null);
  put('lashio0000000000', 'Lashio Golf Club');
  put('stirling00000000', 'Stirling Golf Club');
  put('stirlinggb000000', 'Stirling Golf Club', 'GB');
  put('royalpark0000000', 'Royal Park Golf Club');
  assert.equal(await pinLive(e), 2);
  const at = id => ({ ...e.DB.raw.prepare('SELECT lat, lng, cc, place FROM courses WHERE id = ?').get(id) });
  assert.deepEqual(at('lashio0000000000'), { lat: 22.936, lng: 97.75, cc: 'MM', place: 'Lashio' });
  assert.equal(at('stirling00000000').lat, null);            // one in Australia, one in Scotland: nothing tells them apart
  assert.deepEqual(at('stirlinggb000000'), { lat: 56.119, lng: -3.937, cc: 'GB', place: 'Stirling' });
  assert.equal(at('royalpark0000000').lat, null);
  assert.deepEqual(townKeys('Royal Port Lincoln Golf Club'), ['royal port lincoln', 'royal port', 'port lincoln', 'port', 'lincoln']);
  assert.deepEqual(townKeys('The Lakes Golf Club'), []);
});

test('a scan vouches only for the card it read: editing a waiting course afterwards loses it', async () => {
  // A clean scan of a course whose name the library already has: it waits.
  const e = env({ ...one(fakeClaude({ ...OSMOND, name: 'Riverside Golf Club' })), ...ON });
  const read = await body(await photo(e));
  const { id } = await body(await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ src: 'scan', ...read.course, proof: read.proof }) }));
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(id).status, 'new');
  // Its sender renames it and changes its pars, keeping the old proof: it must not go live.
  await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ fix: id, src: 'scan', ...read.course, name: 'Zzqx Rude Name', par: PAR.map(() => 3), proof: read.proof }) });
  const row = e.DB.raw.prepare('SELECT status, proof FROM courses WHERE id = ?').get(id);
  assert.deepEqual([row.status, row.proof], ['new', 0]);
});

test('saving the library\'s own card again takes back a sender\'s waiting correction', async () => {
  const { post, library, waitingFixes } = await osmond();
  await post({ par: parWith({ 13: 5 }) }, '198.51.1.7');
  assert.equal(waitingFixes(), 1);
  await post({}, '198.51.1.7');
  assert.equal(waitingFixes(), 0);
  // So a second sender saying 5 is alone again.
  await post({ par: parWith({ 13: 5 }) }, '198.51.2.7');
  assert.equal((await library()).par[12], 4);
});

test('a number that cannot be right does not vote', async () => {
  let { post, library } = await osmond();
  // Stroke indexes used twice, from two senders: ignored.
  const twice = PAR.map((_, i) => (i % 9) + 1);
  await post({ si: twice }, '198.51.1.7'); await post({ si: twice }, '198.51.2.7');
  assert.equal((await library()).si, null);
  // A par 3 on a 480 m hole (by the sender's own lengths): that par does not count, the rest of the card does.
  ({ post, library } = await osmond());
  const m = PAR.map(p => ({ 3: 150, 4: 360, 5: 480 })[p]);
  const bad = { par: parWith({ 4: 3, 13: 5 }), tees: [{ m: m.map((v, i) => (i === 12 ? 480 : v)) }] };
  await post(bad, '198.51.3.7'); await post(bad, '198.51.4.7');
  const c = await library();
  assert.deepEqual([c.par[3], c.par[12]], [5, 5]);
  // A card whose pars add up to 90: nothing on it counts.
  const silly = { par: PAR.map(() => 5), si: [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 18, 4, 10, 14] };
  await post(silly, '198.51.5.7'); await post(silly, '198.51.6.7');
  assert.equal((await library()).si, null);
});

test('a data centre or VPN service never votes, and keeps nothing', async () => {
  const { e, library, waitingFixes } = await osmond();
  const fromCloud = ip => {
    const req = new Request('https://icant.golf/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ fix: 'osmw9', name: 'Mount Osmond', par: parWith({ 13: 5 }) }) });
    Object.defineProperty(req, 'cf', { value: { asn: 16509 } });
    return worker.fetch(req, e);
  };
  await fromCloud('3.1.1.1'); await fromCloud('3.2.2.2'); await fromCloud('3.3.3.3');
  assert.deepEqual([(await library()).par[12], waitingFixes()], [4, 0]);
});

test('a first card fills an empty course at once only if it could be right', async () => {
  const e = env(ON);
  seed(e.DB, [{ id: 'osmw123', name: 'Echunga Golf Club', par: [] }]);
  const send = (par, ip, cf) => {
    const req = new Request('https://icant.golf/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ for: 'osmw123', name: 'Echunga', par }) });
    if (cf) Object.defineProperty(req, 'cf', { value: cf });
    return worker.fetch(req, e);
  };
  const card = async () => (await body(await call(e, '/api/courses?q=echunga'))).courses[0].par;
  // Pars adding up to 90: not shown. From a data centre: not shown either.
  await send(PAR.map(() => 5), '198.51.1.7');
  await send(PAR, '3.1.1.1', { asn: 16509 });
  assert.deepEqual(await card(), []);
  // A card that could be right: straight away, as before.
  await send(PAR, '198.51.2.7');
  assert.deepEqual(await card(), PAR);
});

test('after 40 changes in a day the library stops changing cards by itself until the next day', async () => {
  const { e, scanned, library, waitingFixes } = await osmond();
  e.DB.raw.prepare("INSERT INTO limits (key, day, n) VALUES ('auto:all', ?, 40)").run(new Date().toISOString().slice(0, 10));
  await scanned();
  assert.deepEqual([(await library()).si, waitingFixes()], [null, 1]);
  // The next day the nightly job counts again, and the change goes through.
  e.DB.raw.exec("DELETE FROM limits WHERE key = 'auto:all'");
  await worker.scheduled({}, e);
  assert.notEqual((await library()).si, null);
});

test('a scan carries only its own printed name: extra words typed after it wait', async () => {
  const e = env({ ...one(fakeClaude({ ...OSMOND, name: 'Wirrina Cove Golf Club' })), ...ON });
  const read = await body(await photo(e));
  const send = name => call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ src: 'scan', ...read.course, name, proof: read.proof }) });
  const { id } = await body(await send('Wirrina Cove John Smith 0412345678 cheats'));
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(id).status, 'new');
  const digits = await body(await send('Wirrina Cove Golf Club 0412 345 678'));
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(digits.id).status, 'new');
  // The printed name with only plain words added or left out is still the printed name.
  const ok = await body(await send('Wirrina Cove'));
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(ok.id).status, 'ok');
});

test('when three senders agree, the copy that goes live is one that passes the checks', async () => {
  const e = env(ON);
  const add = (ip, si) => call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ name: 'Kuitpo Golf Club', par: PAR, si }) });
  const bad = (await body(await add('198.51.1.7', PAR.map(() => 1)))).id;      // every index 1: cannot be right
  const good = (await body(await add('198.51.2.7', null))).id;
  await add('198.51.3.7', null);
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(bad).status, 'new');
  assert.equal(e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(good).status, 'new');
  await add('198.51.4.7', null);
  assert.deepEqual([e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(good).status, e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(bad).status], ['ok', 'new']);
});

test('a rude name never goes live by itself, however many send it', async () => {
  const e = env(ON);
  for (const ip of ['198.51.1.7', '198.51.2.7', '198.51.3.7', '198.51.4.7']) {
    await call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ name: 'Shit Creek Golf Club', par: PAR }) });
  }
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM courses WHERE status = 'ok' AND name LIKE 'Shit%'").get().n, 0);
});

test('what is still unconfirmed after 90 days is deleted, with no copy left', async () => {
  const { e, post } = await osmond();
  await post({ par: parWith({ 13: 5 }) }, '198.51.1.7');
  await call(e, '/api/courses', { method: 'POST', headers: { 'cf-connecting-ip': '198.51.1.7' }, body: JSON.stringify({ id: 'abcdefgh12345678', name: 'Kuitpo Golf Club', par: PAR }) });
  e.DB.raw.exec("UPDATE fixes SET created = '2025-01-01'; UPDATE courses SET created = '2025-01-01' WHERE status = 'new'");
  await worker.scheduled({}, e);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n, 0);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM courses WHERE id = 'abcdefgh12345678'").get().n, 0);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM history WHERE course = 'abcdefgh12345678'").get().n, 0);
});

test('the library can be read in full as open data, approved courses only', async () => {
  const e = env();
  seed(e.DB, [{ id: 'zzhidden', name: 'Hidden', par: PAR, status: 'new' }]);
  const out = await body(await call(e, '/api/export'));
  assert.equal(out.courses.length, 7);
  assert.match(out.licence, /ODbL/);
  assert.match(out.attribution, /OpenStreetMap/);
  assert.equal(out.next, null);
  assert.equal(out.courses[0].source, 'seed');
  assert.equal((await body(await call(e, '/api/export?after=oldquarry0000000'))).courses.length, 2);
});

test('the nightly job forgets old counts', async () => {
  const e = env();
  e.DB.raw.exec("INSERT INTO limits (key, day, n) VALUES ('add:old', '2020-01-01', 5)");
  await call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ name: 'Pinecrest', par: PAR }) });
  await worker.scheduled({}, e);
  assert.deepEqual(e.DB.raw.prepare('SELECT key FROM limits').all().map(r => r.key.slice(0, 4)), ['add:']);
});

test('scanning is off until a key is set', async () => {
  assert.equal((await body(await photo(env()))).error, 'off');
});

test('scanning is off in China mainland, and the photo is never read', async () => {
  const claude = fakeClaude(CARD), e = env(one(claude));
  const init = { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: new Uint8Array([255, 216, 255, 1, 2, 3]) };
  const out = await body(await call(e, '/api/scan', init, { country: 'CN' }));
  assert.equal(out.status, 503);
  assert.equal(out.error, 'off');
  assert.equal(claude.calls.length, 0);
  // Anywhere else it is read as usual, Hong Kong included (its own code, HK).
  assert.equal((await body(await call(e, '/api/scan', init, { country: 'HK' }))).status, 200);
  assert.equal(claude.calls.length, 1);
});

test('a card photo comes back as a course, in metres (quick reader: the small model, no thinking)', async () => {
  const claude = fakeClaude(CARD), e = env(one(claude));
  const out = await body(await photo(e));
  assert.equal(out.status, 200);
  assert.equal(out.course.name, 'Pinecrest Golf Club');
  assert.deepEqual(out.course.par, PAR);
  assert.equal(out.course.si[4], 1);
  assert.equal(out.course.tees[0].m[0], Math.round(400 / 1.09361 * 10) / 10);
  assert.deepEqual([out.course.tees[0].rating, out.course.tees[0].slope, out.course.tees[1].rating], [71.4, 127, null]);
  assert.equal(out.course.tees[1].dot, '#E5604D');
  assert.deepEqual(out.unsure, ['Blue 12']);
  assert.deepEqual(out.tokens, [{ model: 'claude-haiku-5-5', in: 1900, out: 700 }]);
  const req = claude.calls[0];
  assert.equal(req.model, 'claude-haiku-5-5');
  assert.deepEqual(req.thinking, { type: 'disabled' });
  assert.equal(req.output_config.effort, 'low');
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal(req.messages[0].content[0].source.media_type, 'image/jpeg');
  assert.equal(req.messages[0].content[0].source.data, Buffer.from([255, 216, 255, 1, 2, 3]).toString('base64'));
  // The photo is not kept: nothing new in the library, and no table holds it.
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM courses WHERE src != 'seed'").get().n, 0);
});

test('an unreadable par is guessed from the hole length and flagged', async () => {
  const card = { ...CARD, par: PAR.map((p, i) => (i === 6 || i === 8 ? 0 : p)), unsure: [] };   // a par 3 and a par 5
  const out = await body(await photo(env(one(fakeClaude(card)))));
  assert.deepEqual([out.course.par[6], out.course.par[8]], [3, 5]);
  assert.deepEqual(out.unsure, ['par 7', 'par 9']);
  // With no lengths to go on, the guess is 4.
  const bare = await body(await photo(env(one(fakeClaude({ ...card, tees: [] })))));
  assert.equal(bare.course.par[6], 4);
});

test('a scan is cross-checked for free: repeated indexes, lengths that do not suit the par, an odd total', async () => {
  const card = { ...CARD, unsure: [],
    stroke_index: CARD.stroke_index.map((v, i) => (i === 1 ? 7 : v)),                 // holes 1 and 2 both say 7
    tees: [{ name: 'Blue', colour: 'blue', lengths: PAR.map((p, i) => (i === 2 ? 480 : YARDS[p])), rating: 0, slope: 0 }] };  // a 439 m par 3
  const out = await body(await photo(env(one(fakeClaude(card)))));
  assert.deepEqual(out.unsure.sort(), ['Blue 3', 'index 1', 'index 2']);
  const odd = await body(await photo(env(one(fakeClaude({ ...CARD, par: PAR.map(() => 5), par_totals: [], tees: [], unsure: [] })))));
  assert.deepEqual(odd.unsure, ['par total 90']);
  // A clean card raises nothing of its own.
  assert.deepEqual((await body(await photo(env(one(fakeClaude({ ...CARD, unsure: [] })))))).unsure, []);
});

test('a par that is impossible for its hole length is corrected from the length, and flagged', async () => {
  // Holes 1 and 2 swapped with a par 3 and a par 5: 400 yards read as a par 3, and as a par 5.
  const card = { ...CARD, unsure: [], par: PAR.map((p, i) => (i === 0 ? 3 : i === 1 ? 5 : i === 2 ? 4 : p)) };   // hole 3 is 170 yards
  const out = await body(await photo(env(one(fakeClaude(card)))));
  assert.deepEqual(out.course.par, PAR);
  // The front nine as read adds up to 37, not the 36 printed, so that is flagged as well.
  assert.deepEqual(out.unsure, ['par out', 'par 1', 'par 2', 'par 3']);
  // A par that the length allows is left alone, even if another par would also fit.
  const edge = { ...CARD, unsure: [], tees: [{ name: 'Blue', colour: 'blue', lengths: PAR.map((p, i) => (i === 0 ? 470 : YARDS[p])), rating: 0, slope: 0 }] };  // 430 m par 4
  assert.equal((await body(await photo(env(one(fakeClaude(edge)))))).course.par[0], 4);
});

test('the card checks itself: numbers that do not add up to the printed total are flagged', async () => {
  const card = { ...CARD, unsure: [], par: PAR.map((p, i) => (i === 0 ? 5 : p)), tees: [] };          // front nine reads 37, card prints 36
  assert.deepEqual((await body(await photo(env(one(fakeClaude(card)))))).unsure, ['par out']);
  const lengths = PAR.map(p => YARDS[p]), out = lengths.slice(0, 9).reduce((a, b) => a + b, 0), back = lengths.slice(9).reduce((a, b) => a + b, 0);
  const tee = totals => ({ ...CARD, unsure: [], tees: [{ name: 'Blue', colour: 'blue', lengths, totals, rating: 0, slope: 0 }] });
  assert.deepEqual((await body(await photo(env(one(fakeClaude(tee([out, back + 10]))))))).unsure, ['Blue in']);
  assert.deepEqual((await body(await photo(env(one(fakeClaude(tee([out, back]))))))).unsure, []);
});

test('a doubtful first read is read again by the careful model, and the better answer is used', async () => {
  const bad = { ...CARD, unsure: [], par: PAR.map((p, i) => (i === 0 ? 5 : p)) };                     // does not add up
  const good = { ...CARD, unsure: [] };
  let calls = [];
  const claude = { messages: { create: async req => { calls.push(req); const card = calls.length === 1 ? bad : good; return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(card) }], usage: { input_tokens: 100 * calls.length, output_tokens: 50 } }; } } };
  const out = await body(await photo(env({ CLAUDE: claude, SCAN_FIRST: 'quick', SCAN_SECOND: 'careful' })));
  assert.deepEqual(out.course.par, PAR);
  assert.deepEqual(out.unsure, []);
  assert.deepEqual(calls.map(c => [c.model, c.thinking.type, c.output_config.effort]), [['claude-haiku-5-5', 'disabled', 'low'], ['claude-sonnet-5-5', 'adaptive', 'medium']]);
  assert.deepEqual(out.tokens.map(x => x.model), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  // A clean first read is not read again.
  calls = [];
  const clean = { messages: { create: async req => { calls.push(req); return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(good) }], usage: { input_tokens: 1, output_tokens: 1 } }; } } };
  await photo(env({ CLAUDE: clean, SCAN_FIRST: 'quick', SCAN_SECOND: 'careful' }));
  assert.equal(calls.length, 1);
  // If the second read is worse, the first is kept.
  calls = [];
  const worse = { messages: { create: async req => { calls.push(req); const card = calls.length === 1 ? bad : { ...bad, stroke_index: bad.stroke_index.map(() => 1) }; return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(card) }], usage: { input_tokens: 1, output_tokens: 1 } }; } } };
  assert.deepEqual((await body(await photo(env({ CLAUDE: worse, SCAN_FIRST: 'quick', SCAN_SECOND: 'careful' })))).unsure, ['par out', 'par 1']);
});

test('as set up, every photo is read once by the careful model', async () => {
  const claude = fakeClaude({ ...CARD, unsure: ['Blue 12', 'the ladies rows were ignored', 'par 7'] });
  const out = await body(await photo(env({ CLAUDE: claude })));
  assert.equal(claude.calls.length, 1);
  assert.deepEqual([claude.calls[0].model, claude.calls[0].thinking.type, claude.calls[0].output_config.effort], ['claude-sonnet-5-5', 'adaptive', 'medium']);
  // Only notes that name a cell are passed on.
  assert.deepEqual(out.unsure, ['Blue 12', 'par 7']);
});

test('things that are not a readable card are turned away', async () => {
  assert.equal((await body(await photo(env(one(fakeClaude({ ...CARD, is_scorecard: false })))))).error, 'not_a_card');
  assert.equal((await body(await photo(env(one(fakeClaude(CARD, 'refusal')))))).error, 'unreadable');
  assert.equal((await body(await photo(env(one(fakeClaude(CARD, 'max_tokens')))))).error, 'unreadable');
  assert.equal((await photo(env(one(fakeClaude(CARD))), 'application/pdf')).status, 415);
  assert.equal((await photo(env(one(fakeClaude(CARD))), 'image/jpeg', new Uint8Array(3 * 1024 * 1024 + 1))).status, 413);
});

test('scans are limited for one address and for everyone together', async () => {
  const claude = fakeClaude({ ...CARD, unsure: [] }), e = env({ CLAUDE: claude });
  for (let i = 0; i < 12; i++) assert.equal((await photo(e)).status, 200);
  assert.equal((await photo(e)).status, 429);
  assert.equal(claude.calls.length, 12);
  const capped = env({ CLAUDE: fakeClaude({ ...CARD, unsure: [] }), SCANS_A_DAY_ALL: '2' });
  assert.equal((await photo(capped)).status, 200);
  assert.equal((await photo(capped)).status, 200);
  assert.equal((await body(await photo(capped))).error, 'busy');
});

test('the app may call from any origin, and unknown addresses are 404', async () => {
  const res = await call(env(), '/api/courses?q=river');
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal((await call(env(), '/api/scan', { method: 'OPTIONS' })).status, 204);
  assert.equal((await call(env(), '/api/nope')).status, 404);
});

test('an error report from the app is kept once, blanked; a server error is kept too', async () => {
  const e = env();
  const r = await call(e, '/api/oops', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ message: 'TypeError: card is null for kim@example.com', stack: 'at draw (app://pencil/app.js?v=ab12cd34:120:9)', place: '/', platform: 'i', version: '1.1.2' }) });
  assert.equal(r.status, 204);
  await call(e, '/api/oops', { method: 'POST', body: JSON.stringify({ message: 'TypeError: Failed to fetch' }) });
  const rows = e.DB.raw.prepare('SELECT side, platform, version, message, stack FROM oops').all().map(x => ({ ...x }));
  assert.deepEqual(rows, [{ side: 'app', platform: 'ios', version: '1.1.2', message: 'TypeError: card is null for ~@~', stack: 'at draw (/app.js:120:9)' }]);
  const broken = { ...e, DB: { prepare: sql => (/oops/.test(sql) ? e.DB.prepare(sql) : (() => { throw new Error('D1 down'); })()) } };
  const s = await call(broken, '/api/export?after=0');
  assert.equal(s.status, 500);
  await new Promise(done => setTimeout(done, 10));
  assert.equal(e.DB.raw.prepare("SELECT message FROM oops WHERE side = 'server'").get()?.message, 'Error: D1 down');
});

test('a card nobody filled in never reaches other players: an empty library course stays empty', async () => {
  // 10 to 12 December 2026: seven map courses were given the app's starting card (every hole par 4) by players who
  // tapped Save without typing anything, and everyone saw it.
  const e = env();
  seed(e.DB, [{ id: 'osmw7', name: 'Camas Meadows', par: [] }, { id: 'osmw8', name: 'Daniel Island Club', par: [] }, { id: 'osmw6', name: 'Elk Ridge', par: [] }]);
  const send = (id, par, more = {}) => call(e, '/api/courses', { method: 'POST', body: JSON.stringify({ for: id, name: 'Any name', par, ...more }) }).then(body);
  const holes = id => e.DB.raw.prepare('SELECT holes FROM courses WHERE id = ?').get(id).holes;
  // Blank: kept on the sender's phone only. The library takes no notice of it at all.
  assert.equal((await send('osmw7', PAR.map(() => 4))).filled, false);
  assert.equal(holes('osmw7'), 0);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n, 0);
  // One hole changed: not shown to anyone, but kept as a correction for a look.
  assert.equal((await send('osmw8', [3, 4, 4, 4, 4, 4, 4, 4, 4])).filled, false);
  assert.equal(holes('osmw8'), 0);
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM fixes WHERE course = 'osmw8'").get().n, 1);
  // A card somebody did fill in goes in as before; so does every hole par 4 when the rest of the card is there.
  assert.equal((await send('osmw6', PAR)).filled, true);
  assert.equal(holes('osmw6'), 18);
  assert.equal((await send('osmw7', PAR.map(() => 4), { si: PAR.map((_, i) => i + 1) })).filled, true);
});

test('the download link sends a phone to its own store, and anything else to the page with both', async () => {
  const { storeFor, STORES } = await import('../worker/worker.mjs');
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 410.0.0.0';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 16; CPH2699 Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 Instagram 410.0.0.0';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
  assert.equal(storeFor(IPHONE), STORES.apple);
  assert.equal(storeFor('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), STORES.apple);
  assert.equal(storeFor(ANDROID), STORES.play);
  for (const ua of [MAC, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'facebookexternalhit/1.1', '', undefined]) assert.equal(storeFor(ua), '');

  const seen = [];
  const e = { ASSETS: { fetch: async req => { seen.push(new URL(req.url).pathname); return new Response('<h1>Pencil</h1>', { headers: { 'content-type': 'text/html' } }); } } };
  for (const path of ['/download', '/download/']) {
    const apple = await call(e, path, { headers: { 'user-agent': IPHONE } });
    assert.equal(apple.status, 302);
    assert.equal(apple.headers.get('location'), 'https://apps.apple.com/app/id6840923291');
    assert.equal(apple.headers.get('cache-control'), 'no-store');
    const play = await call(e, path, { headers: { 'user-agent': ANDROID } });
    assert.equal(play.status, 302);
    assert.equal(play.headers.get('location'), 'https://play.google.com/store/apps/details?id=com.matisseduffield.pencil');
  }
  assert.deepEqual(seen, [], 'a phone never loads the page');
  const desk = await call(e, '/download', { headers: { 'user-agent': MAC } });
  assert.equal(desk.status, 200);
  assert.match(await desk.text(), /Pencil/);
  // Only the download link looks at the browser: a phone still gets the home page.
  assert.equal((await call(e, '/', { headers: { 'user-agent': IPHONE } })).status, 200);
  assert.deepEqual(seen, ['/download', '/']);
});
