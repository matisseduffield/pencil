// How the library decides for itself, with nobody checking by hand (from AUTO_FROM in wrangler.toml, 16 December
// 2026). The owner asked for this on 2 December 2026: nothing is to wait for a person.
//
// Every correction still waiting for a course (one for each sender: a newer one replaces their older one, and each
// is kept 90 days) is a vote on every number of the card: each hole's par, the stroke indexes, the tees. A
// sender's vote counts once; a clean scan of the course's own card (proofOK() in worker.mjs) counts twice, unless
// the card came from the club's own website, which a single photo should not overrule. For each number, the
// answer with the most votes wins if it has at least two and strictly more than any other answer; if it differs
// from the card, the card changes. So:
// - one clean scan changes a card at once; one typed correction never does, but two senders who agree do;
// - once a number has changed, it changes back only when more senders say so than said it before, so two
//   cards cannot keep swapping places;
// - a change to the number of holes takes two senders who send the same whole card.
// A correction sent with no sender code (before AUTO_FROM) never votes.
import L from '../src/lib.js';

const key = v => JSON.stringify(v ?? null);
const teeOf = t => ({ name: t.name || '', dot: t.dot || '#EAEAEA', m: t.m || null, rating: t.rating ?? null, slope: t.slope ?? null });
const wholeOf = c => ({ par: c.par, si: c.si || null, tees: (c.tees || []).map(teeOf) });

// The winning answer for one number among `votes` ([{ value (JSON), weight, who }]), or null: at least two votes,
// and strictly more than any other answer. `alone` is true when the winner rests on one sender.
function winner(votes) {
  const tally = new Map();
  for (const v of votes) {
    if (!tally.has(v.value)) tally.set(v.value, { weight: 0, who: new Set() });
    const t = tally.get(v.value);
    t.weight += v.weight; t.who.add(v.who);
  }
  let best = null, top = 0, second = 0;
  for (const [value, t] of tally) {
    if (t.weight > top) { second = top; top = t.weight; best = { value, alone: t.who.size < 2 }; }
    else if (t.weight > second) second = t.weight;
  }
  return top >= 2 && top > second ? best : null;
}

// The card the waiting corrections make of `now`, or null if they change nothing. `fixes` is
// [{ data (the card), who, proof }]; `club` is true when the card came from the club's own website.
// `byScan` is true when something changed on one scan's word rather than two senders'.
export function decide(now, fixes, club) {
  const voters = fixes.filter(f => f.who);
  const once = () => 1, weight = f => (f.proof && !club ? 2 : 1);
  const poll = (pool, valueOf, w = weight) => winner(pool.map(f => ({ value: key(valueOf(f.data)), weight: w(f), who: f.who })));
  let byScan = false;
  const take = (win, was) => { if (!win || win.value === key(was)) return undefined; if (win.alone) byScan = true; return JSON.parse(win.value); };

  // A different number of holes: two senders, the same whole card.
  const holes = poll(voters, c => c.par.length, once);
  if (holes && JSON.parse(holes.value) !== now.par.length) {
    const whole = poll(voters.filter(f => f.data.par.length === JSON.parse(holes.value)), wholeOf, once);
    return whole ? { next: { name: now.name, ...JSON.parse(whole.value) }, byScan: false } : null;
  }
  const same = voters.filter(f => f.data.par.length === now.par.length);
  const next = { name: now.name, par: now.par.slice(), si: now.si ? now.si.slice() : null, tees: (now.tees || []).map(teeOf) };
  let changed = false;
  now.par.forEach((p, i) => { const v = take(poll(same, c => c.par[i]), p); if (v !== undefined) { next.par[i] = v; changed = true; } });
  const si = take(poll(same, c => c.si || null), now.si || null);
  if (si !== undefined) { next.si = si; changed = true; }
  // The tees as a whole (a scan brings its own set), then each tee's numbers from those that kept the same tees.
  const tees = take(poll(same, c => (c.tees || []).map(teeOf)), next.tees);
  if (tees !== undefined) { next.tees = tees; changed = true; }
  else {
    const kept = same.filter(f => (f.data.tees || []).length === next.tees.length);
    next.tees.forEach((t, k) => {
      for (const part of ['m', 'rating', 'slope']) {
        const v = take(poll(kept, c => teeOf(c.tees[k])[part]), t[part]);
        if (v !== undefined) { t[part] = v; changed = true; }
      }
    });
  }
  return changed ? { next, byScan } : null;
}

// The telling words of a course's name, as one key: "Sandy Creek Golf Club" and "sandy creek" both give
// "creek sandy". Words every course has ("golf", "club") do not count; a name with nothing else gives ''.
const PLAIN_WORDS = new Set(['golf', 'club', 'course', 'courses', 'country', 'the', 'and', 'of', 'at', 'links', 'resort', 'inc', 'incorporated', 'gc', 'cc', 'g', 'c', 'scorecard', 'card', 'score', 'holes', 'hole', 'par', 'men', 'mens', 'women', 'womens', 'ladies']);
export function tellingWords(name) {
  return L.searchKey(name).split(' ').filter(w => w && !PLAIN_WORDS.has(w) && !/^\d+$/.test(w));
}
export const nameKey = name => tellingWords(name).sort().join(' ');
// Whether a name read off a card is this course's: every telling word of it is in the course's search text.
export function namesThis(read, find) {
  const words = tellingWords(read), have = ' ' + (find || '') + ' ';
  return words.length > 0 && words.every(w => have.includes(' ' + w + ' '));
}
