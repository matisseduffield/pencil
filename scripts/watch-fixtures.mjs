// Test rounds for the watch's rules, with the answers src/lib.js gives. The watch works these out again in
// Swift (ios/Watch/Rules.swift); ios/WatchCheck/main.swift reads this file's output and fails if any answer
// differs, so the watch and the phone can never score a round differently.
//   node scripts/watch-fixtures.mjs > fixtures.json
import { createRequire } from 'node:module';
const L = createRequire(import.meta.url)('../src/lib.js');

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];
const SI = [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 18, 4, 10, 14];
const M = [371, 348, 162, 489, 402, 355, 158, 377, 512, 365, 171, 498, 384, 341, 149, 396, 362, 521];
const pad = (s, n = 18) => s.concat(Array(n - s.length).fill(null));
function round(players, extra = {}, course = {}) {
  return {
    id: 'r1', date: '2026-12-14', done: false, play: 'all', hole: 0,
    course: { name: 'Riverside', par: PAR, si: SI, tee: { name: 'Back', m: M, rating: 71.2, slope: 128 }, ...course },
    players, ...extra,
  };
}
const three = () => [
  { name: 'Sam', me: true, s: pad([4, 5, 3, 5, 4, 5]) },
  { name: 'Jo', s: pad([5, 4, 4, 6, 4, 4]) },
  { name: 'Alex', s: pad([4, 4, 3, 3, 5, 4]) },
];
const full = [4, 5, 3, 5, 4, 5, 3, 4, 6, 5, 3, 5, 5, 4, 4, 5, 5, 6];

export const rounds = {
  'a group part-way round': [round(three()), 'yd'],
  'nobody has scored yet': [round([{ name: 'Sam', me: true, s: pad([]) }, { name: 'Jo', s: pad([]) }]), 'm'],
  'alone, every hole in, one hole far past the row': [round([{ name: 'Sam', me: true, s: full.map((v, i) => i === 3 ? 12 : v) }]), 'yd'],
  'Stableford with shots, a plus handicap and a pick up': [round([
    { name: 'Sam', me: true, hcp: 54, s: pad([4, 8, 3, 5, 9, 5, 1, 10]) },
    { name: 'Jo', hcp: 5, s: pad([5, 4, 4, 6, 4, 4]) },
    { name: 'Alex', hcp: -2, s: pad([4, 4, 3, 3, 5, 4, 2]) },
    { name: 'A very long name indeed', hcp: null, s: pad([6, 6, 6]) },
  ], { fmt: 'stableford' }), 'm'],
  'started on the 10th': [round([
    { name: 'Jo', s: [null, null, null, null, null, null, null, null, null, 5, 3, 6, 4, null, null, null, null, null] },
    { name: 'Sam', me: true, s: [null, null, null, null, null, null, null, null, null, 4, 4, 5, 5, 4, null, null, null, null] },
  ], { start: 9, hole: 9 }), 'yd'],
  'the front nine only': [round(three(), { play: 'front' }), 'yd'],
  'the back nine only, started there': [round([{ name: 'Sam', me: true, s: [null, null, null, null, null, null, null, null, null, 4, 2, 7, null, null, null, null, null, null] }], { play: 'back' }), 'm'],
  'a course with no card yet: some holes have no par': [round([
    { name: 'Sam', me: true, s: pad([4, 5, 3, 5]) },
    { name: 'Jo', s: pad([5, 4]) },
  ], { openCard: true }, { par: PAR.map((p, i) => i === 0 || i === 1 ? p : 0), si: null, tee: { name: '', m: null } }), 'm'],
  'a nine-hole course': [round([{ name: 'Sam', me: true, s: [4, 5, 3, null, null, null, null, null, null] }, { name: 'Jo', s: [3, 4, 4, 6, null, null, null, null, null] }],
    {}, { par: PAR.slice(0, 9), si: [5, 7, 9, 1, 3, 2, 8, 4, 6], tee: { name: 'Red', m: M.slice(0, 9) } }), 'yd'],
};

const TONE = { [L.COLORS.under]: 'u', [L.COLORS.par]: 'p', [L.COLORS.bogey]: 'b', [L.COLORS.double]: 'd', [L.COLORS.worse]: 'w' };

export function fixtures() {
  return Object.entries(rounds).map(([name, [r, units]]) => {
    const card = L.watchCard(r, units), live = L.liveCard(r), me = L.meIndex(r), order = L.playOrder(r);
    const others = live.others.slice();
    return {
      name, card,
      expect: {
        standing: r.players.map((_, p) => p === me ? live.me.score : others.shift().score),
        thru: r.players.map((_, p) => L.totals(r, p).thru),
        strip: live.strip,
        tones: r.players.map(pl => order.map(i => pl.s[i] == null ? '-' : TONE[L.colorFor(pl.s[i], r.course.par[i])] || 'n').join('')),
        played: L.holesPlayed(r),
        everyoneDone: r.players.every((_, p) => L.isComplete(r, p)),
        playing: live.at,
        keys: r.players.map((_, p) => order.map(i => L.scoreKeys(r, p, i).map(k => [k.kind, k.value, k.label, k.word].join('|')))),
      },
    };
  });
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  process.stdout.write(JSON.stringify(fixtures(), null, 1) + '\n');
}
