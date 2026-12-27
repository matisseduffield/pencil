const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/lib.js');

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];
const SI = [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 18, 4, 10, 14];
function round(scores, extra = {}) {
  return {
    id: 'r', date: '2026-11-15', done: true, play: 'all',
    course: { name: 'Riverside', par: PAR, si: SI, tee: { name: 'Back', rating: 71.2, slope: 128 } },
    players: [{ name: 'Sam', me: true, s: scores }],
    ...extra,
  };
}
const level = PAR.slice();
const plus = n => PAR.map((p, i) => p + (i < n ? 1 : 0));

test('a round started on the 10th plays 10 to 18, then 1 to 9', () => {
  const order = L.playOrder(round(level, { start: 9 }));
  assert.deepEqual(order, [9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(L.holesIn(round(level, { start: 9 })), L.holesIn(round(level)));     // the card keeps its order
  assert.deepEqual(L.playOrder(round(level)), L.holesIn(round(level)));
  assert.deepEqual(L.playOrder(round(level, { play: 'back', start: 9 })), [9, 10, 11, 12, 13, 14, 15, 16, 17]);
});

test('score colours follow the result', () => {
  assert.equal(L.colorFor(3, 4), L.COLORS.under);
  assert.equal(L.colorFor(2, 5), L.COLORS.under);
  assert.equal(L.colorFor(4, 4), L.COLORS.par);
  assert.equal(L.colorFor(5, 4), L.COLORS.bogey);
  assert.equal(L.colorFor(6, 4), L.COLORS.double);
  assert.equal(L.colorFor(7, 4), L.COLORS.worse);
  assert.equal(L.colorFor(9, 4), L.COLORS.worse);
  assert.equal(L.colorFor(5, null), '#EAEAEA');
});

test('classic marks', () => {
  assert.equal(L.markFor(2, 4), 'mk-e');
  assert.equal(L.markFor(3, 4), 'mk-b');
  assert.equal(L.markFor(4, 4), '');
  assert.equal(L.markFor(5, 4), 'mk-o');
  assert.equal(L.markFor(7, 4), 'mk-d');
  assert.equal(L.markFor(5, 0), '');
});

test('words and vs par', () => {
  assert.equal(L.wordFor(1, 3), 'Ace');
  assert.equal(L.wordFor(3, 5), 'Eagle');
  assert.equal(L.wordFor(6, 4), 'Double');
  assert.equal(L.wordFor(8, 4), '+4');
  assert.equal(L.vsPar(0), 'E');
  assert.equal(L.vsPar(0, 'Level'), 'Level');
  assert.equal(L.vsPar(4), '+4');
  assert.equal(L.vsPar(-1), '−1');
});

test('holes in play', () => {
  assert.equal(L.holesIn(round(level)).length, 18);
  assert.deepEqual(L.holesIn(round(level, { play: 'front' })), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(L.holesIn(round(level, { play: 'back' }))[0], 9);
  const nine = round([4, 3, 4], { play: 'back' });
  nine.course = { name: 'Old Quarry', par: [4, 3, 4, 4, 5, 3, 4, 4, 4] };
  assert.equal(L.holesIn(nine).length, 9);
  assert.equal(L.parOf(nine), 35);
  assert.equal(L.parOf(round(level)), 72);
  assert.equal(L.parOf(round(level, { play: 'front' })), 36);
});

test('totals count only the holes scored', () => {
  const s = [4, 5, 3, 5, 4, 5].concat(Array(12).fill(null));
  const t = L.totals(round(s, { done: false }), 0);
  assert.deepEqual(t, { strokes: 26, thru: 6, over: 2, holes: 18 });
  assert.equal(L.isComplete(round(s)), false);
  assert.equal(L.isComplete(round(level)), true);
  assert.equal(L.holesPlayed(round(s)), 6);
});

test('a course with no par still adds up', () => {
  const r = round([5, 4, 6].concat(Array(15).fill(null)));
  r.course = { name: 'Somewhere', par: Array(18).fill(0) };
  assert.equal(L.totals(r, 0).strokes, 15);
  assert.equal(L.totals(r, 0).over, null);
});

test('next player is the next one without a score on the hole', () => {
  const r = round(level);
  r.players = [{ name: 'Sam', me: true, s: [4] }, { name: 'Jo', s: [] }, { name: 'Alex', s: [5] }];
  assert.equal(L.nextPlayer(r, 0, 0), 1);
  r.players[1].s[0] = 4;
  assert.equal(L.nextPlayer(r, 0, 1), 1);
});

test('result counts', () => {
  const s = level.slice(); s[0] = 3; s[1] = 5; s[2] = 5; s[3] = 8;
  assert.deepEqual(L.counts(round(s), 0), { under: 1, par: 14, bogey: 1, worse: 2 });
});

test('only finished full rounds are mine to compare', () => {
  const list = [
    round(level, { id: 'a', date: '2026-11-01' }),
    round(level, { id: 'b', date: '2026-10-01' }),
    round(level, { id: 'c', done: false }),
    round(level.slice(0, 9).concat(Array(9).fill(null)), { id: 'd', play: 'front' }),
    round([4, 4].concat(Array(16).fill(null)), { id: 'e' }),
  ];
  assert.deepEqual(L.myRounds(list).map(r => r.id), ['b', 'a']);
});

test('scoring by par', () => {
  const out = L.byPar([round(plus(18))]);
  assert.deepEqual(out.map(x => x.avg), [4, 5, 6]);
  assert.equal(L.byPar([])[0].avg, null);
});

test('how many differentials count', () => {
  assert.equal(L.countRule(2), null);
  assert.deepEqual(L.countRule(3), { use: 1, adjust: -2 });
  assert.deepEqual(L.countRule(6), { use: 2, adjust: -1 });
  assert.deepEqual(L.countRule(11), { use: 3, adjust: 0 });
  assert.deepEqual(L.countRule(19), { use: 7, adjust: 0 });
  assert.deepEqual(L.countRule(20), { use: 8, adjust: 0 });
  assert.deepEqual(L.countRule(40), { use: 8, adjust: 0 });
});

test('differential from rating and slope', () => {
  // 78 at 71.2 / 128: (113 / 128) x 6.8 = 6.0
  assert.equal(L.differential(round(plus(6)), 7.4), 6);
  // No rating: the course counts as its par at slope 113.
  const r = round(plus(6)); r.course = { name: 'X', par: PAR };
  assert.equal(L.differential(r, 7.4), 6);
});

test('a blow-up hole is capped at net double bogey', () => {
  const s = level.slice(); s[4] = 12;             // stroke index 1
  // Index 7.4 at 71.2/128 is a course handicap of 8, so one stroke on index 1: cap is 4 + 2 + 1 = 7.
  assert.equal(L.adjustedGross(round(s), 7.4), 72 + 3);
  // With no handicap yet the cap is par + 5.
  assert.equal(L.adjustedGross(round(s), null), 72 + 5);
});

test('index needs three rounds and uses the best of the last twenty', () => {
  assert.equal(L.indexFrom([10, 12]), null);
  assert.equal(L.indexFrom([10, 12, 14]), 8);               // lowest 1, minus 2
  assert.equal(L.indexFrom([10, 12, 14, 9, 20]), 9);        // lowest 1
  const twenty = [20, 6, 7, 8, 9, 10, 11, 12, 13, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
  assert.equal(L.indexFrom(twenty), L.round1((6 + 7 + 8 + 9 + 10 + 11 + 12 + 13) / 8));
  assert.equal(L.indexFrom([1].concat(twenty)), 9.5);       // the 1 has dropped out of the last twenty
});

test('handicap summary', () => {
  const none = L.handicap([], null);
  assert.equal(none.index, null);
  assert.equal(none.toGo, 3);
  assert.equal(L.handicap([], 12.4).index, 12.4);
  const three = [1, 2, 3].map(n => round(plus(10), { id: 'r' + n, date: '2026-11-0' + n }));
  const h = L.handicap(three, null);
  assert.equal(h.played, 3);
  assert.equal(h.toGo, 0);
  assert.equal(h.fromRounds, true);
  assert.equal(h.counting.length, 1);
  assert.equal(typeof h.index, 'number');
  assert.equal(L.indexBefore(three, null, '2026-11-03'), null);
  assert.equal(L.indexBefore(three, 20, '2026-11-03'), 20);
});

// A nine-hole course rated for the nine on its own, as in the demo.
const QPAR = [4, 3, 4, 4, 5, 3, 4, 4, 4], QSI = [3, 15, 7, 1, 11, 17, 5, 9, 13];
function nine(scores, extra = {}, rating = 33.8) {
  return {
    id: 'q', date: '2026-11-20', done: true, play: 'all',
    course: { name: 'Old Quarry', par: QPAR, si: QSI, tee: { name: 'Men', rating, slope: 117 } },
    players: [{ name: 'Sam', me: true, s: scores }],
    ...extra,
  };
}

test('a nine is rated as a nine', () => {
  assert.deepEqual(L.ratingOf(nine(QPAR)), { rating: 33.8, slope: 117 });
  // A nine-hole card giving the rating for playing it twice, and the front nine of an eighteen: half.
  assert.deepEqual(L.ratingOf(nine(QPAR, {}, 67.6)), { rating: 33.8, slope: 117 });
  assert.deepEqual(L.ratingOf(round(level, { play: 'front' })), { rating: 35.6, slope: 128 });
  assert.deepEqual(L.ratingOf(round(level)), { rating: 71.2, slope: 128 });
});

test('a nine is played off half the index, on its own holes', () => {
  // 14.0 / 2 x 117 / 113 + (33.8 - 35) = 6.05, so 6 strokes: the six hardest holes get one each.
  assert.deepEqual(L.strokesGiven(nine(QPAR), 14), QSI.map(s => (s <= 11 ? 1 : 0)));
  // The front nine of an eighteen: strokes only on the nine played, hardest of those first.
  const given = L.strokesGiven(round(level, { play: 'front' }), 14);
  assert.equal(given.slice(9).reduce((t, v) => t + v, 0), 0);
  assert.equal(given.slice(0, 9).reduce((t, v) => t + v, 0), Math.round(7 * 128 / 113 + (35.6 - 36)));
});

test('the expected score for the other nine', () => {
  // The World Handicap System's worked example: an index of 14.0 expects 8.5.
  assert.equal(L.expectedNine(14), 8.5);
  assert.equal(L.expectedNine(0), 1.2);
});

test('a nine counts once there is an index', () => {
  const s = QPAR.map((p, i) => p + (i < 4 ? 1 : 0));          // 39, four over
  const own = L.differential(nine(s), 14);                     // (113 / 117) x (39 - 33.8) = 5.0
  assert.equal(own, 5);
  const h = L.handicap([nine(s)], 14);
  assert.equal(h.played, 1);
  assert.equal(h.last[0].diff, 13.5);                          // 5.0 + 8.5
  assert.equal(h.last[0].nine, true);
  assert.equal(h.held, null);
});

test('without an index, two nines count together', () => {
  const a = nine(QPAR.map(p => p + 1), { id: 'a', date: '2026-11-01' });     // 44
  const b = nine(QPAR.map(p => p + 1), { id: 'b', date: '2026-11-08' });
  const one = L.handicap([a], null);
  assert.equal(one.played, 0);
  assert.equal(one.held.id, 'a');
  assert.equal(one.toGo, 3);
  const two = L.handicap([b, a], null);
  assert.equal(two.played, 1);
  assert.equal(two.held, null);
  assert.equal(two.last[0].with.id, 'a');
  assert.equal(two.last[0].round.id, 'b');
  assert.equal(two.last[0].score, 88);
  // 88 against 67.6 at slope 117
  assert.equal(two.last[0].diff, L.round1(113 / 117 * (88 - 67.6)));
  // Eighteen-hole rounds in between still count on their own.
  const mixed = L.handicap([a, round(plus(10), { date: '2026-11-05' }), b], null);
  assert.equal(mixed.played, 2);
});

test('a round with a par missing does not count towards the handicap', () => {
  const card = par => ({ course: { ...round(level).course, par, tee: null } });
  const full = [1, 2, 3].map(n => round(plus(18), { id: 'r' + n, date: '2026-11-0' + n, ...card(PAR) }));
  const open = round(plus(18), { id: 'o', date: '2026-11-04', ...card(PAR.map((p, i) => (i < 12 ? p : null))) });
  assert.equal(L.handicap([...full, open], null).index, L.handicap(full, null).index);
  assert.equal(L.handicap([...full, open], null).played, 3);
  assert.equal(L.handicap([open], 14).index, 14);
});

test('cleaning a typed course', () => {
  assert.equal(L.cleanCourse({ name: ' ', par: PAR }).error, 'name');
  assert.equal(L.cleanCourse({ name: 'Pinecrest', par: [4, 4] }).error, 'holes');
  assert.equal(L.cleanCourse({ name: 'Pinecrest', par: PAR.map(() => 9) }).error, 'par');
  const ok = L.cleanCourse({ name: '  Pine   crest ', par: PAR, si: SI, tees: [{ name: 'White', dot: '#EAEAEA', m: PAR.map(p => p * 90), rating: 70.1, slope: 121 }] });
  assert.equal(ok.course.name, 'Pine crest');
  assert.equal(ok.course.tees[0].slope, 121);
  assert.equal(ok.course.tees[0].m[3], 450);
  const bare = L.cleanCourse({ name: 'Pinecrest', par: PAR, si: [1, 2] });
  assert.equal(bare.course.si, null);
  const part = L.cleanCourse({ name: 'Pinecrest', par: PAR, si: [1].concat(Array(17).fill(0)) });
  assert.equal(part.course.si[0], 1);
  assert.equal(part.course.si[1], null);
  assert.equal(bare.course.tees.length, 1);
  // A rating has to be one a course could have. A nine-hole card may give the nine's own, in the thirties.
  const rated = (par, rating) => L.cleanCourse({ name: 'Pinecrest', par, tees: [{ name: 'Men', rating, slope: 117 }] }).course.tees[0].rating;
  assert.equal(rated(PAR, 33.8), null);
  assert.equal(rated(PAR, 71.25), 71.3);
  assert.equal(rated(PAR.slice(0, 9), 33.8), 33.8);
  assert.equal(rated(PAR.slice(0, 9), 67.6), 67.6);
  assert.equal(rated(PAR.slice(0, 9), 12), null);
});

test('dates and numbers', () => {
  assert.equal(L.fmtDate('2026-11-29', 'day'), 'Sunday 29 November');
  assert.equal(L.fmtDate('2026-11-29', 'long'), '29 November 2026');
  assert.equal(L.fmtDate('2026-11-15'), '15 Nov');
  assert.equal(L.fmtDate('2026-11-15', 'wshort'), 'Sun 15 Nov');
  assert.equal(L.isoDate(new Date(2026, 10, 9)), '2026-11-09');
  assert.equal(L.fmtInt(6361), '6,361');
  assert.equal(L.kmLabel(2.14), '2.1');
  assert.equal(L.kmLabel(12.3), '12');
  assert.ok(Math.abs(L.km(-34.9285, 138.6007, -34.9285, 138.7007) - 9.12) < 0.2);
  assert.equal(L.newId().length, 16);
});

test('an average that lands on a half rounds up', () => {
  // (1.3 + 5.6) / 2 - 1 is 2.45 on paper, which a plain rounding of the sum gets wrong.
  assert.equal(L.indexFrom([1.3, 5.6, 9, 9, 9, 9]), 2.5);
  assert.equal(L.indexFrom([10.1, 10.2, 30, 30, 30, 30, 30]), 10.2);
});

test('handicaps as people write them', () => {
  assert.equal(L.parseHcp('12.4'), 12.4);
  assert.equal(L.parseHcp('12,4'), 12.4);
  assert.equal(L.parseHcp('+2.1'), -2.1);
  assert.equal(L.parseHcp('54'), 54);
  assert.equal(L.parseHcp('124'), null);
  assert.equal(L.parseHcp(''), null);
  assert.equal(L.parseHcp('+'), null);
  assert.equal(L.fmtHcp(-2.1), '+2.1');
  assert.equal(L.fmtHcp(12), '12.0');
});

test('a player better than scratch gives strokes back in the cap', () => {
  // Off +2 on a neutral course the two easiest holes allow one stroke fewer: par + 1, not par + 2.
  const r = round(PAR.map(p => p + 4), { course: { name: 'Flat', par: PAR, si: SI, tee: {} } });
  assert.equal(L.adjustedGross(r, -2), 72 + 36 - 2);
  assert.equal(L.adjustedGross(r, 0), 72 + 36);
});

test('a length typed in yards comes back as the same number', () => {
  for (let y = 60; y <= 700; y++) assert.equal(L.toYards(L.fromYards(y)), y);
  const out = L.cleanCourse({ name: 'Yards', par: PAR, tees: [{ m: PAR.map(() => L.fromYards(415)) }] });
  assert.equal(L.toYards(out.course.tees[0].m[0]), 415);
});

test('Stableford: shots go to the hardest holes first, and a plus handicap gives them back on the easiest', () => {
  const si = [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 18, 4, 10, 14];
  const round = { play: 'all', course: { par: Array(18).fill(4), si }, players: [] };
  assert.equal(L.shotsFor(round, 0).reduce((t, v) => t + v, 0), 0);
  const eight = L.shotsFor(round, 8);
  assert.deepEqual(eight.map((v, i) => (v ? si[i] : 0)).filter(Boolean).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  const high = L.shotsFor(round, 22);                       // one everywhere, two on the four hardest
  assert.deepEqual([Math.min(...high), high.filter(v => v === 2).length, high[4]], [1, 4, 2]);
  const plus = L.shotsFor(round, -2);
  assert.deepEqual(plus.map((v, i) => (v ? si[i] : 0)).filter(Boolean).sort((a, b) => a - b), [17, 18]);
  assert.equal(plus[14], -1);
  // No indexes on the card: hole order stands in. A nine-hole course takes half.
  assert.deepEqual(L.shotsFor({ course: { par: Array(18).fill(4), si: null } }, 3).slice(0, 4), [1, 1, 1, 0]);
  assert.deepEqual(L.shotsFor({ course: { par: Array(9).fill(4), si: null } }, 9), [1, 1, 1, 1, 1, 0, 0, 0, 0]);
});

test('Stableford: net par is two points, and a hole never costs points', () => {
  assert.deepEqual([3, 4, 5, 6, 7, 9].map(s => L.points(s, 4, 0)), [3, 2, 1, 0, 0, 0]);
  assert.deepEqual([L.points(5, 4, 1), L.points(4, 4, 1), L.points(4, 4, -1), L.points(null, 4, 1), L.points(4, 0, 0)], [2, 3, 1, null, null]);
  const round = { play: 'front', course: { par: [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5], si: null }, players: [{ me: true, hcp: 18, s: [5, 5, 4, 6, 5, null, 2, 9, 5].concat(Array(9).fill(null)) }] };
  const out = L.stableford(round, 0);
  assert.deepEqual([out.points, out.thru, out.each[6], out.each[7], out.each[5]], [2 * 5 + 4 + 0 + 3, 8, 4, 0, null]);
});

test('the handicap for the day follows the tee: index x slope / 113, plus rating less par', () => {
  assert.equal(L.courseHandicap(12.4, { rating: 73.1, slope: 131 }, 72), 15);
  assert.equal(L.courseHandicap(12.4, {}, 72), 12);
  assert.equal(L.courseHandicap(null, {}, 72), null);
  assert.equal(L.courseHandicap(-1.5, { rating: 70.2, slope: 120 }, 72), -3);
});

test('handicap strokes: a hole with no index comes after those that have one, never on top of them', () => {
  const si = PAR.map((_, i) => (i === 2 ? 1 : i === 4 ? 2 : null));
  const r = round(PAR.slice(), { course: { name: 'Typed in', par: PAR, si, tee: { rating: 72, slope: 113 } } });
  const given = L.strokesGiven(r, 3);
  assert.equal(given.reduce((t, v) => t + v, 0), 3);
  assert.deepEqual([given[2], given[4], given[0], given[1]], [1, 1, 1, 0]);
});

test('the lock screen card follows the round', () => {
  const r = round([5, 4, 3, null, ...Array(14).fill(null)], { done: false, hole: 3,
    players: [{ name: 'Alexandria Montgomery', s: [4, 4, 3, ...Array(15).fill(null)] }, { name: 'Sam', me: true, s: [5, 4, 3, ...Array(15).fill(null)] }] });
  const c = L.liveCard(r);
  assert.equal(c.hole, 4);
  assert.equal(c.par, 5);
  assert.equal(c.played, 3);
  assert.deepEqual(c.me, { name: 'Sam', score: '+1', thru: 3 });
  assert.equal(c.others[0].score, 'E');
  assert.equal(c.others[0].name.length, 14);
  assert.ok(JSON.stringify(c).length < 1000);
});

test('the lock screen card on a back nine with nothing scored', () => {
  const r = round(Array(18).fill(null), { done: false, play: 'back' });
  const c = L.liveCard(r);
  assert.equal(c.hole, 10);
  assert.equal(c.holes, 9);
  assert.equal(c.me.score, '–');
  assert.deepEqual(c.others, []);
});

test('the lock screen card starts on the 10th for a round started there', () => {
  const c = L.liveCard(round(Array(18).fill(null), { done: false, start: 9 }));
  assert.equal(c.hole, 10);
  assert.equal(c.holes, 18);
});

test('the lock screen strip is your card in the order played', () => {
  const s = Array(18).fill(null); s[9] = 3; s[10] = 3; s[11] = 7;
  const c = L.liveCard(round(s, { done: false, start: 9, hole: 12 }));
  assert.equal(c.strip, 'upd' + '-'.repeat(15));
  assert.equal(c.at, 3);
});

test('the lock screen card shows the hole being played, not the hole left on screen', () => {
  const s = [5, 4, 3, 6, 4, 5, 2, ...Array(11).fill(null)];
  // Scores for the 7th just went in, on the 7th's screen: the group is off to the 8th.
  let c = L.liveCard(round(s, { done: false, hole: 6 }));
  assert.equal(c.hole, 8);
  assert.equal(c.par, PAR[7]);
  assert.equal(c.at, 7);
  // Looking back at an earlier hole does not move it.
  assert.equal(L.liveCard(round(s, { done: false, hole: 1 })).hole, 8);
  // A hole further on, open on screen, is the one being played (the 8th was skipped).
  assert.equal(L.liveCard(round(s, { done: false, hole: 9 })).hole, 10);
  // Every hole scored: it stays on the last.
  c = L.liveCard(round(PAR.slice(), { done: false, hole: 17 }));
  assert.equal(c.hole, 18);
  assert.equal(c.at, 17);
  // Started on the 10th with 10 to 18 scored: the 1st is next.
  const back = PAR.map((p, i) => (i >= 9 ? p : null));
  c = L.liveCard(round(back, { done: false, start: 9, hole: 17 }));
  assert.equal(c.hole, 1);
  assert.equal(c.at, 9);
});

test('best holes: under par first, then the harder par, in card order', () => {
  const s = PAR.map(p => p + 1);
  s[3] = 4;   // birdie on the 4th (index 3)
  s[4] = 4;   // par on the 5th (index 1)
  s[11] = 5;  // par on the 12th (index 2)
  s[14] = 3;  // par on the 15th (index 18)
  assert.deepEqual(L.bestHoles(round(s), 0), [3, 4, 11]);
  assert.deepEqual(L.bestHoles(round(s), 0, 1), [3]);
  assert.deepEqual(L.bestHoles(round(PAR.map(p => p + 1)), 0), []);
});

test('best holes in Stableford go by points', () => {
  const s = PAR.map(p => p + 2);
  s[6] = 2;   // 4 points on the par 3 7th
  s[0] = 4;   // par on the 1st
  const r = round(s, { fmt: 'stableford' });
  r.players[0].hcp = 0;
  assert.deepEqual(L.bestHoles(r, 0), [0, 6]);
});

test('an account copy joins with this phone: nothing played on either is lost', () => {
  const r = (id, date, s, extra = {}) => ({ id, date, course: { name: 'C', par: [4, 4] }, players: [{ name: 'Sam', me: true, s }], ...extra });
  const here = {
    v: 1, me: { name: 'Sam', hcp: 10 }, settings: { units: 'yd' }, friends: ['Jo'], hcps: { Jo: 12 }, courses: { a: { name: 'A' } },
    rounds: [r('1', '2026-11-01', [4, 5], { done: true }), r('3', '2026-12-01', [4, null]), r('5', '2026-12-02', [3, 3], { done: true })],
    current: '3', gone: ['9'], seen: '1.0.17',
  };
  const saved = {
    v: 1, me: { name: 'Samuel', hcp: 9 }, settings: { units: 'm' }, friends: ['Al', 'Jo'], hcps: { Jo: 14, Al: 20 }, courses: { a: { name: 'Old A' }, b: { name: 'B' } },
    rounds: [r('2', '2026-11-15', [4, 4], { done: true }), r('3', '2026-12-01', [4, 4]), r('9', '2026-10-01', [5, 5], { done: true })],
    current: '3', gone: ['5'], seen: '1.0.16',
  };
  const out = L.joinStates(here, saved);
  assert.deepEqual(out.rounds.map(x => x.id), ['1', '2', '3']);          // in date order; 9 and 5 were deleted
  assert.deepEqual(out.rounds[2].players[0].s, [4, 4]);                  // the copy with more scores
  assert.equal(out.me.name, 'Sam');
  assert.equal(out.settings.units, 'yd');
  assert.deepEqual(out.friends, ['Jo', 'Al']);
  assert.deepEqual(out.hcps, { Jo: 12, Al: 20 });
  assert.equal(out.courses.a.name, 'A');
  assert.ok(out.courses.b);
  assert.equal(out.current, '3');
  assert.deepEqual(out.gone.sort(), ['5', '9']);
  // The copy changed last wins, even with fewer scores.
  const later = L.joinStates({ ...here, rounds: [r('3', '2026-12-01', [4, null], { at: 20 })] }, { ...saved, rounds: [r('3', '2026-12-01', [4, 4], { at: 10 })] });
  assert.deepEqual(later.rounds[0].players[0].s, [4, null]);
  // A new phone (no player yet) takes the saved name and settings.
  const fresh = L.joinStates({ v: 1, me: null, settings: { units: 'm', tee: 0 }, rounds: [], courses: {}, friends: [], hcps: {}, current: null }, saved);
  assert.equal(fresh.me.name, 'Samuel');
  assert.equal(fresh.settings.units, 'm');
  assert.deepEqual(fresh.rounds.map(x => x.id), ['9', '2', '3']);
  // Nothing saved: this phone as it is.
  assert.equal(L.joinStates(here, null), here);
});

test('joining keeps a card typed on the other phone, and changes nothing when the copy brings nothing new', () => {
  const card = (extra = {}) => ({ name: 'A', par: [4, 4, 3, 5, 4, 4, 3, 4, 5], si: null, tees: [{}], ...extra });
  const base = { v: 1, me: { name: 'Sam', hcp: null }, settings: { units: 'm' }, rounds: [], friends: [], current: null, seen: null, gone: [] };
  const here = { ...base, hcps: { Jo: 12, Al: 20 }, courses: { z: card(), a: card({ par: [] }), lib: card(), own: card({ mine: true, name: 'Mine here' }) } };
  const saved = { ...base, me: { name: 'Sam', hcp: 14.2 }, hcps: { Al: 9, Jo: 3 }, courses: { own: card({ mine: true, name: 'Mine there' }), lib: card({ mine: true, name: 'Typed there' }), a: card({ name: 'Card there' }), z: card({ par: [] }), n: card() } };
  const out = L.joinStates(here, saved);
  assert.equal(out.courses.a.name, 'Card there');          // the saved copy has the card this phone lacks
  assert.equal(out.courses.lib.name, 'Typed there');       // the player's own card, over the library's
  assert.equal(out.courses.own.name, 'Mine here');         // both the player's own: this phone's
  assert.equal(out.courses.z.par.length, 9);               // never a card lost to a copy without one
  assert.deepEqual(Object.keys(out.courses), ['z', 'a', 'lib', 'own', 'n']);    // this phone's order, new ones after
  assert.deepEqual(Object.keys(out.hcps), ['Jo', 'Al']);
  assert.deepEqual(out.hcps, { Jo: 12, Al: 20 });
  // A phone set up without a starting handicap takes the saved one; one that has its own keeps it.
  assert.equal(out.me.hcp, 14.2);
  assert.equal(L.joinStates({ ...here, me: { name: 'Sam', hcp: 20 } }, saved).me.hcp, 20);
  // Joined again with the same copy, in whatever order that copy keeps things: exactly what is here already.
  assert.equal(JSON.stringify(L.joinStates(out, saved)), JSON.stringify(out));
  assert.equal(JSON.stringify(L.joinStates(out, JSON.parse(JSON.stringify(out)))), JSON.stringify(out));
});

// ---- a course with no card, played anyway: each hole is given its par as it is played ----
const BLANK_TEE = [{ name: '', dot: '#EAEAEA', m: null, rating: null, slope: null }];
const noCard = (extra = {}) => ({ id: 'echunga', name: 'Echunga Golf Club', par: [], si: null, tees: BLANK_TEE, lat: -35.1, lng: 138.79, ...extra });
const openRound = (par, extra = {}) => ({ id: 'o', date: '2026-12-12', done: true, play: 'all', courseId: 'echunga', openCard: true, course: { name: 'Echunga Golf Club', par, si: null, tee: BLANK_TEE[0] }, players: [{ name: 'Sam', me: true, s: par.map(p => p || null) }], ...extra });

test('a round with a par on every hole gives a course with no card its card', () => {
  const got = L.learnCard(noCard(), openRound(PAR));
  assert.deepEqual(got.card.par, PAR);
  assert.equal(got.card.name, 'Echunga Golf Club');
  assert.equal(got.card.si, null);
  assert.equal(got.card.lat, -35.1);
  assert.equal(L.learnCard(noCard(), openRound(PAR.slice(0, 9))).card.par.length, 9);
});

test('pars for some of the holes are kept until the rest are known', () => {
  const front = PAR.map((p, i) => (i < 9 ? p : 0));
  const first = L.learnCard(noCard(), openRound(front, { play: 'front' }));
  assert.equal(first.card, null);
  assert.deepEqual(first.draft, front);
  // The back nine another day: the two together are the card. A par given again replaces the old one.
  const back = PAR.map((p, i) => (i >= 9 ? p : i === 0 ? 5 : 0));
  const second = L.learnCard(noCard({ draft: first.draft }), openRound(back, { play: 'back' }));
  assert.deepEqual(second.card.par, [5].concat(PAR.slice(1)));
});

test('nothing is learned from an ordinary round, a course that has its card, or a round with no pars', () => {
  assert.equal(L.learnCard(noCard(), openRound(PAR, { openCard: undefined })), null);
  assert.equal(L.learnCard(noCard({ par: PAR }), openRound(PAR)), null);
  assert.equal(L.learnCard(undefined, openRound(PAR)), null);
  assert.equal(L.learnCard(noCard(), openRound(PAR.map(() => 0))), null);
  // A draft of another size (nine holes then, eighteen now) is not mixed in, and a par no hole has is left out.
  const odd = L.learnCard(noCard({ draft: [3, 3, 3, 3, 3, 3, 3, 3, 3] }), openRound(PAR.map((p, i) => (i === 0 ? 9 : i === 1 ? 4 : 0))));
  assert.deepEqual(odd.draft, [0, 4].concat(PAR.slice(2).map(() => 0)));
  assert.equal(odd.card, null);
});

test('a round with holes that have no par yet still adds up', () => {
  const r = openRound([4, 0, 3].concat(PAR.slice(3).map(() => 0)), { done: false });
  r.players[0].s = [5, 6, 3].concat(PAR.slice(3).map(() => null));
  const t = L.totals(r, 0);
  assert.equal(t.strokes, 14);
  assert.equal(t.thru, 3);
  assert.equal(L.colorFor(6, 0), '#EAEAEA');
});

test('an average over different courses is taken against par', () => {
  const on = (par, shot) => ({ play: 'all', done: true, course: { par: Array(18).fill(par) }, players: [{ me: true, s: Array(18).fill(shot) }] });
  // 90 on a par 72 and 72 on a par 54 are both eighteen over.
  assert.equal(L.averageOver([on(4, 5), on(3, 4)]), 18);
  // A course with no pars has nothing to compare against, so it is left out.
  assert.equal(L.averageOver([on(4, 5), on(0, 4)]), 18);
  assert.equal(L.averageOver([on(0, 4)]), null);
  assert.equal(L.vsParAvg(7.5), '+7.5');
  assert.equal(L.vsParAvg(12), '+12.0');
  assert.equal(L.vsParAvg(-0.34), '−0.3');
  assert.equal(L.vsParAvg(0.04), 'E');
  assert.equal(L.vsParAvg(null), null);
});
