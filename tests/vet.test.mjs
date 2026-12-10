import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryDb, seed, DEMO_COURSES } from '../scripts/d1.mjs';
import { vetQueue, ownerDecides } from '../worker/vet.mjs';

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];
const env = () => { const DB = memoryDb(); seed(DB, DEMO_COURSES); return { DB }; };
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

test('a real verdict does not put a card with impossible numbers live', async () => {
  const e = env();
  seed(e.DB, [{ id: 'real000000000003', name: 'Royal Melbourne', par: [9, ...PAR.slice(1)], status: 'new' }]);
  await vetQueue(e, { client: model() });
  assert.equal(status(e, 'real000000000003'), 'new');
});
