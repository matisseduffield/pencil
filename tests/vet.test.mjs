import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryDb, seed, DEMO_COURSES } from '../scripts/d1.mjs';
import { vetQueue, ownerDecides } from '../worker/vet.mjs';

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];
const env = (extra = { AI_FROM: '2026-01-01' }) => { const DB = memoryDb(); seed(DB, DEMO_COURSES); return { DB, ...extra }; };
// A pretend model: the verdict depends on the name it is shown.
const model = (calls = []) => ({ messages: { create: async req => {
  calls.push(req);
  const text = req.messages[0].content;
  const verdict = /msrybm|Test Course/.test(text) ? 'junk' : /Royal Melbourne|Riverside/.test(text) ? 'real' : 'unsure';
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ verdict, reason: 'because ' + verdict }) }], usage: { input_tokens: 1, output_tokens: 1 } };
} } });
const status = (e, id) => e.DB.raw.prepare('SELECT status FROM courses WHERE id = ?').get(id).status;

test('the AI first look turns junk down, puts real ones live and leaves the unsure for the owner', async () => {
  const e = env(), calls = [];
  seed(e.DB, [
    { id: 'junk000000000001', name: 'msrybm', par: PAR, status: 'new' },
    { id: 'real000000000001', name: 'Royal Melbourne', par: PAR, status: 'new' },
    { id: 'unsr000000000001', name: 'Pine Valley', par: PAR, status: 'new' },
  ]);
  e.DB.raw.prepare("INSERT INTO fixes (id, course, data, created, who, proof) VALUES ('fix1', 'riverside0000000', ?, '2026-12-09', 'abc', 0)").run(JSON.stringify({ name: 'Riverside', par: [5, ...PAR.slice(1)], si: null, tees: [] }));
  const out = await vetQueue(e, { client: model(calls) });
  assert.equal(status(e, 'junk000000000001'), 'no');
  assert.equal(status(e, 'real000000000001'), 'ok');
  assert.equal(status(e, 'unsr000000000001'), 'new');
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM fixes").get().n, 0);           // the correction went in
  assert.equal(JSON.parse(e.DB.raw.prepare("SELECT data FROM courses WHERE id = 'riverside0000000'").get().data).par[0], 5);
  assert.equal(out.live, 2);
  assert.ok(!calls.some(c => JSON.stringify(c).includes('abc')), 'nothing about the sender goes to the model');
  // Nothing is looked at twice.
  const again = [];
  await vetQueue(e, { client: model(again) });
  assert.equal(again.length, 0);
});

test('the owner can put back what the model turned down, and decide the rest', async () => {
  const e = env();
  seed(e.DB, [{ id: 'junk000000000002', name: 'Test Course', par: PAR, status: 'new' }]);
  e.DB.raw.prepare("INSERT INTO fixes (id, course, data, created, who, proof) VALUES ('fix2', 'lakeside00000000', ?, '2026-12-09', 'abc', 0)").run(JSON.stringify({ name: 'Test Course', par: PAR, si: null, tees: [] }));
  await vetQueue(e, { client: model() });
  assert.equal(status(e, 'junk000000000002'), 'no');
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM fixes").get().n, 0);
  await ownerDecides(e, 'course', 'junk000000000002', 'restore');
  await ownerDecides(e, 'fix', 'fix2', 'restore');
  assert.equal(status(e, 'junk000000000002'), 'new');
  assert.equal(e.DB.raw.prepare("SELECT who FROM fixes WHERE id = 'fix2'").get().who, 'abc');
  await ownerDecides(e, 'course', 'junk000000000002', 'approve');
  assert.equal(status(e, 'junk000000000002'), 'ok');
  await ownerDecides(e, 'fix', 'fix2', 'reject');
  assert.equal(e.DB.raw.prepare("SELECT COUNT(*) AS n FROM fixes").get().n, 0);
});

test('a card with impossible numbers never goes live, whatever the name', async () => {
  const e = env();
  seed(e.DB, [{ id: 'real000000000003', name: 'Royal Melbourne', par: [9, ...PAR.slice(1)], status: 'new' }]);
  await vetQueue(e, { client: model() });
  assert.equal(status(e, 'real000000000003'), 'no');
});

test('plain rules turn down test names and key-mashing without asking the model, and the model is asked at most 60 times a day', async () => {
  const e = env(), calls = [];
  seed(e.DB, [
    { id: 'rule000000000001', name: 'Test Course', par: PAR, status: 'new' },
    { id: 'rule000000000002', name: 'mwkqcz', par: PAR, status: 'new' },
  ]);
  await vetQueue(e, { client: model(calls) });
  assert.equal(calls.length, 0);
  assert.equal(status(e, 'rule000000000001'), 'no');
  assert.equal(status(e, 'rule000000000002'), 'no');
  const many = Array.from({ length: 70 }, (_, i) => ({ id: 'many' + String(i).padStart(12, '0'), name: 'Pine Valley ' + 'abcdefghij'[i % 10] + i, par: PAR, status: 'new' }));
  seed(e.DB, many);
  for (let k = 0; k < 5; k++) await vetQueue(e, { client: model(calls) });
  assert.equal(calls.length, 60);
});

test('before AI_FROM only the free rules run: nothing goes to the model', async () => {
  const e = env({ AI_FROM: '2999-01-01' }), calls = [];
  seed(e.DB, [{ id: 'wait000000000001', name: 'Royal Melbourne', par: PAR, status: 'new' }, { id: 'wait000000000002', name: 'Test Course', par: PAR, status: 'new' }]);
  await vetQueue(e, { client: model(calls) });
  assert.equal(calls.length, 0);
  assert.equal(status(e, 'wait000000000001'), 'new');
  assert.equal(status(e, 'wait000000000002'), 'no');
});

test('names of random letters are turned down by the free rules, real one-word names are not', async () => {
  const e = env({ AI_FROM: '2999-01-01' });
  const touched = [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 3, 4, 4, 4, 4, 4, 4];
  seed(e.DB, [
    { id: 'mash000000000001', name: 'ztsymr', par: PAR, status: 'new' },          // these three came in for real
    { id: 'mash000000000002', name: 'msrybm', par: touched, status: 'new' },
    { id: 'mash000000000003', name: 'mwkuqc', par: touched, status: 'new' },
    { id: 'name000000000001', name: 'lashio', par: PAR, status: 'new' },          // and so did this: a real course
    { id: 'name000000000002', name: 'Pwllheli', par: PAR, status: 'new' },
    { id: 'name000000000003', name: 'Wentworth', par: touched, status: 'new' },
  ]);
  await vetQueue(e);
  for (const id of ['mash000000000001', 'mash000000000002', 'mash000000000003']) assert.equal(status(e, id), 'no', id);
  for (const id of ['name000000000001', 'name000000000002', 'name000000000003']) assert.equal(status(e, id), 'new', id);
  assert.equal(e.DB.raw.prepare("SELECT reason FROM vetting WHERE id = 'mash000000000002'").get().reason, 'Rule: Random letters');
});

test('a card nobody filled in is turned down after two days, unless a correction to it waits', async () => {
  const e = env({ AI_FROM: '2999-01-01' }), blank = PAR.map(() => 4), today = new Date().toISOString().slice(0, 10);
  seed(e.DB, [
    { id: 'blank00000000001', name: 'Pine Valley', par: blank, status: 'new' },
    { id: 'blank00000000002', name: 'Pine Ridge', par: blank, status: 'new' },     // sent today: the player may still fill it in
    { id: 'blank00000000003', name: 'Lashio', par: blank, status: 'new' },         // filled in since, as a correction
    { id: 'blank00000000004', name: 'Cedar Hollow', par: blank, si: PAR.map((_, i) => i + 1), status: 'new' },      // not blank: it has indexes
  ]);
  e.DB.raw.prepare("UPDATE courses SET created = ? WHERE id = 'blank00000000002'").run(today);
  e.DB.raw.prepare("INSERT INTO fixes (id, course, data, created) VALUES ('fix5', 'blank00000000003', ?, '2026-12-03')").run(JSON.stringify({ name: 'Lashio', par: PAR, si: null, tees: [] }));
  await vetQueue(e);
  assert.equal(status(e, 'blank00000000001'), 'no');
  assert.equal(e.DB.raw.prepare("SELECT reason FROM vetting WHERE id = 'blank00000000001'").get().reason, 'Rule: Blank card');
  for (const id of ['blank00000000002', 'blank00000000003', 'blank00000000004']) assert.equal(status(e, id), 'new', id);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n, 1);
});

test('a scanned card with a short par 4 off the forward tee is not thrown out as junk', async () => {
  // The owner's own scan of Stirling Golf Club, 13 December 2026: the red tee's first hole is a 183 m par 4.
  const e = env({ AI_FROM: '2999-01-01' });
  const par = [4, 4, 3, 4, 4, 3, 4, 4, 5, 3, 4, 4, 3, 4, 3, 4, 3, 4];
  const card = { name: 'Riverside', par, si: [16, 8, 6, 1, 15, 10, 4, 2, 9, 12, 18, 7, 13, 11, 14, 17, 5, 3], tees: [
    { name: '', dot: '#EAEAEA', m: [207, 294, 156, 349, 280, 147, 355, 353, 438, 151, 218, 312, 145, 320, 141, 245, 165, 376], rating: 66, slope: 115 },
    { name: '', dot: '#E5604D', m: [183, 284, 147, 297, 269, 138, 346, 306, 425, 133, 215, 267, 135, 238, 133, 228, 157, 353], rating: 68, slope: 119 }] };
  e.DB.raw.prepare("INSERT INTO fixes (id, course, data, created, how) VALUES ('fix6', 'riverside0000000', ?, '2026-12-12', 'scan')").run(JSON.stringify(card));
  // A length that suits no par at all still waits for a look (it is not junk either); numbers no card has are junk.
  e.DB.raw.prepare("INSERT INTO fixes (id, course, data, created) VALUES ('fix7', 'lakeside00000000', ?, '2026-12-12')").run(JSON.stringify({ ...card, name: 'Lakeside', si: card.si.map(() => 1) }));
  await vetQueue(e);
  assert.deepEqual(e.DB.raw.prepare('SELECT id FROM fixes').all().map(r => r.id), ['fix6']);
  // Approved by the owner, it goes in as a scanned card.
  await ownerDecides(e, 'fix', 'fix6', 'approve');
  const row = e.DB.raw.prepare("SELECT card_src, data FROM courses WHERE id = 'riverside0000000'").get();
  assert.equal(row.card_src, 'scan');
  assert.deepEqual(JSON.parse(row.data).par, par);
});

test('a correction to a course that was turned down goes with it, and can be put back', async () => {
  const e = env({ AI_FROM: '2999-01-01' });
  seed(e.DB, [{ id: 'mash000000000009', name: 'mwkuqc', par: PAR, status: 'new' }]);
  e.DB.raw.prepare("INSERT INTO fixes (id, course, data, created, how) VALUES ('fix8', 'mash000000000009', ?, '2026-12-01', 'scan')").run(JSON.stringify({ name: 'mwkuqc', par: [5, ...PAR.slice(1)], si: null, tees: [] }));
  await vetQueue(e);
  assert.equal(status(e, 'mash000000000009'), 'no');
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM fixes').get().n, 0);
  assert.equal(e.DB.raw.prepare("SELECT reason FROM vetting WHERE kind = 'fix' AND id = 'fix8'").get().reason, 'Rule: Course turned down');
  await ownerDecides(e, 'fix', 'fix8', 'restore');
  assert.equal(e.DB.raw.prepare("SELECT how FROM fixes WHERE id = 'fix8'").get().how, 'scan');
});

test('the model is not asked about a card its player has not had time to fill in', async () => {
  const e = env(), calls = [], today = new Date().toISOString().slice(0, 10);
  seed(e.DB, [{ id: 'blank00000000009', name: 'Test Course Not', par: PAR.map(() => 4), status: 'new' }, { id: 'blank00000000008', name: 'Pine Ridge', par: PAR.map(() => 4), status: 'new' }]);
  e.DB.raw.prepare("UPDATE courses SET created = ? WHERE id LIKE 'blank%'").run(today);
  await vetQueue(e, { client: model(calls) });
  assert.equal(calls.length, 0);
  assert.equal(status(e, 'blank00000000009'), 'no');           // a test name is still turned down at once
  assert.equal(status(e, 'blank00000000008'), 'new');
});
