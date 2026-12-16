// The round as a watch gets it (L.watchCard), scores coming back from one (L.watchApply), and the row of
// scores both the phone and the watch draw (L.scoreKeys). The watch's own copy of these rules, in Swift,
// is checked against lib.js on a Mac (scripts/watch-fixtures.mjs, ios/WatchCheck).
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/lib.js');

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];
const SI = [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 18, 4, 10, 14];
const M = [371, 348, 162, 489, 402, 355, 158, 377, 512, 365, 171, 498, 384, 341, 149, 396, 362, 521];
const pad = s => s.concat(Array(18 - s.length).fill(null));
function round(extra = {}) {
  return {
    id: 'now', date: '2026-12-14', done: false, play: 'all', hole: 0,
    course: { name: 'Riverside', par: PAR, si: SI, tee: { name: 'Back', m: M } },
    players: [
      { name: 'Jo', s: pad([5, 4, 4, 6, 4, 4]) },
      { name: 'Sam', me: true, s: pad([4, 5, 3, 5, 4, 5]) },
    ],
    ...extra,
  };
}

test('the watch gets every hole in the order played, and every score', () => {
  const card = L.watchCard(round(), 'yd');
  assert.equal(card.id, 'now');
  assert.equal(card.course, 'Riverside');
  assert.equal(card.unit, 'yd');
  assert.equal(card.at, 6);
  assert.equal(card.holes.length, 18);
  assert.deepEqual(card.holes[6], { i: 6, n: 7, par: 3, len: 173 });
  assert.deepEqual(card.players.map(p => [p.name, p.me]), [['Jo', false], ['Sam', true]]);
  assert.deepEqual(card.players[1].s, [4, 5, 3, 5, 4, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(card.players[0].shots, undefined);
  assert.equal(L.watchCard(round(), 'm').holes[6].len, 158);
});

test('a round started on the 10th reaches the watch in that order', () => {
  const card = L.watchCard(round({ start: 9 }), 'yd');
  assert.deepEqual(card.holes.map(h => h.n), [10, 11, 12, 13, 14, 15, 16, 17, 18, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(card.players[1].s.slice(9, 15), [4, 5, 3, 5, 4, 5]);
  assert.equal(card.holes[9].i, 0);
});

test('nine holes of eighteen, no lengths, no pars, long names and Stableford shots', () => {
  const r = round({ play: 'back', fmt: 'stableford' });
  r.course.tee = null;
  r.course.par = PAR.map((p, i) => i === 10 ? 0 : p);
  r.players[0].name = 'Bartholomew Fitzgerald';
  r.players[0].hcp = 18;
  const card = L.watchCard(r, 'yd');
  assert.equal(card.stableford, true);
  assert.deepEqual(card.holes.map(h => h.n), [10, 11, 12, 13, 14, 15, 16, 17, 18]);
  assert.deepEqual(card.holes[1], { i: 10, n: 11, par: 0, len: 0 });
  assert.equal(card.players[0].name, 'Bartholomew F…');
  assert.deepEqual(card.players[0].shots, [1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(card.players[1].shots, [0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test('scores from the watch go on the card', () => {
  const r = round();
  const res = L.watchApply(r, [
    { n: 1, round: 'now', p: 1, h: 6, v: 3, at: 100 },
    { n: 2, round: 'now', p: 0, h: 6, v: 4, at: 101 },
    { n: 3, round: 'now', p: 0, h: 0, v: 0, at: 102 },     // takes Jo's first hole away
  ], {});
  assert.deepEqual(res, { changed: true, done: false });
  assert.equal(r.players[1].s[6], 3);
  assert.equal(r.players[0].s[6], 4);
  assert.equal(r.players[0].s[0], null);
});

test('a watch score that changes nothing, or makes no sense, is left out', () => {
  const r = round(), before = JSON.stringify(r);
  const res = L.watchApply(r, [
    { n: 1, round: 'now', p: 1, h: 0, v: 4, at: 100 },        // already 4
    { n: 2, round: 'another', p: 1, h: 6, v: 3, at: 100 },    // not this round
    { n: 3, round: 'now', p: 5, h: 6, v: 3, at: 100 },        // no such player
    { n: 4, round: 'now', p: 0, h: 40, v: 3, at: 100 },       // no such hole
    { n: 5, round: 'now', p: 0, h: 6, v: 31, at: 100 },       // not a score
    { n: 6, round: 'now', p: 0, h: 6, v: 2.5, at: 100 },
    { n: 7, round: 'now', p: 0, h: 6, v: '3', at: 100 },
    null,
  ], {});
  assert.deepEqual(res, { changed: false, done: false });
  assert.equal(JSON.stringify(r), before);
  assert.deepEqual(L.watchApply(r, null, null), { changed: false, done: false });
});

test('a hole outside the nine being played is not scored from the watch', () => {
  const r = round({ play: 'front' });
  assert.equal(L.watchApply(r, [{ n: 1, round: 'now', p: 0, h: 12, v: 4, at: 1 }], {}).changed, false);
  assert.equal(r.players[0].s[12], null);
});

test('the later change wins: a watch score tapped before the phone changed that hole is left out', () => {
  const r = round();
  r.players[1].s[6] = 5;                                      // put in on the phone at time 200
  const touched = { '1:6': 200 };
  assert.equal(L.watchApply(r, [{ n: 1, round: 'now', p: 1, h: 6, v: 3, at: 150 }], touched).changed, false);
  assert.equal(r.players[1].s[6], 5);
  assert.equal(L.watchApply(r, [{ n: 2, round: 'now', p: 1, h: 6, v: 3, at: 250 }], touched).changed, true);
  assert.equal(r.players[1].s[6], 3);
  // Another player's hole was not touched on the phone at all.
  assert.equal(L.watchApply(r, [{ n: 3, round: 'now', p: 0, h: 6, v: 4, at: 1 }], touched).changed, true);
});

test('Finish on the watch is passed on, and scores sent with it still count', () => {
  const r = round();
  const res = L.watchApply(r, [{ n: 1, round: 'now', p: 1, h: 6, v: 3, at: 1 }, { n: 2, round: 'now', done: true, at: 2 }], {});
  assert.deepEqual(res, { changed: true, done: true });
  assert.equal(L.watchApply(r, [{ n: 3, round: 'another', done: true, at: 3 }], {}).done, false);
});

test('the row of scores: an ace to four over, par in the middle, then one more', () => {
  const r = round();
  const keys = L.scoreKeys(r, 1, 6);                          // a par 3, no score yet
  assert.deepEqual(keys.map(k => k.label), ['1', '2', '3', '4', '5', '6', '7', '+']);
  assert.deepEqual(keys.map(k => k.word), ['Ace', 'Birdie', 'Par', 'Bogey', 'Double', 'Triple', '+4', 'More']);
  assert.deepEqual(keys[keys.length - 1], { kind: 'more', value: 8, label: '+', word: 'More' });
  r.players[1].s[6] = 9;                                      // past the row: the last key shows the score
  assert.deepEqual(L.scoreKeys(r, 1, 6).pop(), { kind: 'more', value: 10, label: '9', word: 'Add one' });
  r.players[1].s[6] = 30;
  assert.equal(L.scoreKeys(r, 1, 6).pop().value, 30);
  r.course.par = PAR.map(() => 0);                            // no par: eight plain scores
  assert.deepEqual(L.scoreKeys(r, 0, 0).map(k => k.word), ['', '', '', '', '', '', '', '', 'More']);
});

test('the row of scores in Stableford: points for words, and Pick up where it is past the row', () => {
  const r = round({ fmt: 'stableford' });
  r.players[1].hcp = 54;                                      // three shots a hole
  const keys = L.scoreKeys(r, 1, 6);
  assert.deepEqual(keys.map(k => k.word), ['7 pts', '6 pts', '5 pts', '4 pts', '3 pts', '2 pts', '1 pt', 'Pick up', 'More']);
  assert.deepEqual(keys[7], { kind: 'pickUp', value: 8, label: '8', word: 'Pick up' });
  r.players[1].s[6] = 8;                                      // picked up: not "past the row"
  assert.deepEqual(L.scoreKeys(r, 1, 6).pop(), { kind: 'more', value: 9, label: '+', word: 'More' });
});

test('the test rounds for the watch can be made', async () => {
  const { fixtures } = await import('../scripts/watch-fixtures.mjs');
  const all = fixtures();
  assert.ok(all.length >= 8);
  for (const f of all) {
    assert.equal(f.expect.standing.length, f.card.players.length, f.name);
    assert.equal(f.expect.strip.length, f.card.holes.length, f.name);
    assert.equal(f.expect.playing, f.card.at, f.name);
  }
});
