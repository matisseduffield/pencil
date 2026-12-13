// What is always true of a scorecard, used wherever a card comes in: a photo read by the server
// (worker.mjs), the map import and the cards copied from clubs' own websites (scripts/osm-import.mjs).
// No network, no database: plain arithmetic, so `node --test` runs all of it.

// The colour of a tee's dot in the app.
export const DOTS = { black: '#3A3A3D', blue: '#5B8DEF', white: '#EAEAEA', yellow: '#E9B949', red: '#E5604D', green: '#4DBB7F', gold: '#D19A33', orange: '#EF8A4C', other: '#A0A0A3' };

// How long a hole of each par can believably be, in metres.
export const LENGTHS = { 3: [60, 260], 4: [200, 480], 5: [380, 620], 6: [520, 800] };
// The longest tee is held to those. A tee further forward may be shorter for the same par (a 185 m par 4 off the
// front tee is ordinary), down to FORWARD of the shortest.
export const FORWARD = 0.7;
// Which of a card's tees is the longest (the first, if none has lengths).
export function longestTee(tees) {
  let best = 0, top = -1;
  (tees || []).forEach((t, k) => { const total = t.m ? t.m.reduce((a, v) => a + (v || 0), 0) : -1; if (total > top) { top = total; best = k; } });
  return best;
}
// Whether a hole of `m` metres can be that par, off the longest tee or one further forward.
export function suits(par, m, forward) {
  const range = LENGTHS[par];
  return !range || (m >= range[0] * (forward ? FORWARD : 1) && m <= range[1]);
}

// How many holes of a card are still the par 4 the app starts every hole on, when nothing else was filled in
// either (no stroke index, no tee details); -1 if something was. All of them: nobody entered the card.
export const untouched = card => ((card.si && card.si.some(v => v)) || (card.tees || []).some(t => t.m || t.rating || t.slope) ? -1 : card.par.filter(p => p === 4).length);

// Cells worth a second look on a card that has already been tidied (see cleanCourse in src/lib.js).
export function doubts(course) {
  const out = [], n = course.par.length, total = course.par.reduce((t, p) => t + p, 0);
  // A nine is par 27 to 38, eighteen 62 to 74. Outside that, a par has been misread somewhere.
  if (total < (n === 9 ? 27 : 62) || total > (n === 9 ? 38 : 74)) out.push('par total ' + total);
  // Each stroke index appears once on a card.
  if (course.si) {
    const seen = new Map();
    course.si.forEach((v, i) => { if (v != null) seen.set(v, (seen.get(v) || []).concat(i + 1)); });
    for (const holes of seen.values()) if (holes.length > 1) holes.forEach(h => out.push('index ' + h));
    course.si.forEach((v, i) => { if (v == null || (n === 18 && v > 18)) out.push('index ' + (i + 1)); });
  }
  // A hole's length has to suit its par.
  const long = longestTee(course.tees);
  course.tees.forEach((t, k) => {
    if (!t.m) return;
    const label = t.name || 'Tee ' + (k + 1);
    t.m.forEach((v, i) => { if (v == null || !suits(course.par[i], v, k !== long)) out.push(label + ' ' + (i + 1)); });
  });
  return out;
}

// Stroke indexes as a card prints them: every hole has one, and no number is used twice. Eighteen holes
// use 1 to 18. Nine holes use nine different numbers from 1 to 18 (a nine played twice is often printed
// with the odd numbers).
export function fullIndex(si, n) {
  return Array.isArray(si) && si.length === n && si.every(v => Number.isInteger(v) && v >= 1 && v <= 18) && new Set(si).size === n;
}

const sum = list => list.reduce((t, v) => t + v, 0);
// The totals printed on a card, as [out, in] for eighteen holes or [total] for nine, against the row they
// are the totals of. Gives the nines that do not add up.
function unequal(row, printed) {
  const out = [];
  if (!printed) return out;
  if (printed.length === 1 && row.length === 18) return sum(row) === printed[0] ? out : ['total'];
  printed.slice(0, 2).forEach((want, k) => {
    const part = row.slice(k * 9, k * 9 + 9);
    if (want != null && sum(part) !== want) out.push(row.length === 9 ? 'total' : k ? 'in' : 'out');
  });
  return out;
}

// A card copied from a club's own website (worker/cards/*.json), checked before it goes anywhere.
//   { id, name?, url, read, par[], si[]?, tees[{ name, colour, m[]?, rating?, slope?, wr?, ws? }],
//     women? { par[], si[]? }, printed? { par: [out, in], <tee name>: [out, in], women: [out, in] } }
// rating and slope are the men's; wr and ws the women's for the same tee. `women` is there only when the
// club prints a different par or index for women.
// Gives { card, problems, notes }: `card` is the course as the library stores it, or null if there is a
// problem. A problem keeps the card out. A note is something to know that does not.
export function checkCard(entry) {
  const problems = [], notes = [];
  const n = Array.isArray(entry.par) ? entry.par.length : 0;
  if (!/^https?:\/\/[^\s"']{4,300}$/.test(entry.url || '')) problems.push('no address for the page it was read from');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.read || '')) problems.push('no date it was read');
  if (n !== 9 && n !== 18) return { card: null, problems: problems.concat('not 9 or 18 pars'), notes };
  if (!entry.par.every(p => [3, 4, 5, 6].includes(p))) problems.push('a par that is not 3 to 6');
  const printed = entry.printed || {};
  for (const part of unequal(entry.par, printed.par)) problems.push('pars do not add up to the printed ' + part);
  if (!printed.par) notes.push('no printed par total to check against');

  let si = null;
  if (entry.si) {
    if (fullIndex(entry.si, n)) si = entry.si;
    else problems.push('stroke indexes are not one each');
  }
  const tees = [];
  for (const [k, t] of (entry.tees || []).entries()) {
    const label = t.name || 'tee ' + (k + 1);
    let m = null;
    if (t.m) {
      if (t.m.length !== n || !t.m.every(v => Number.isFinite(v) && v >= 30 && v <= 800)) { problems.push(label + ': lengths are not one a hole'); continue; }
      m = t.m.map(v => Math.round(v * 10) / 10);
      const off = unequal(m, printed[t.name]);
      for (const part of off) problems.push(label + ': lengths do not add up to the printed ' + part);
      if (!printed[t.name]) notes.push(label + ': no printed total to check against');
      const odd = m.map((v, i) => { const r = LENGTHS[entry.par[i]]; return r && (v < r[0] || v > r[1]) ? i + 1 : 0; }).filter(Boolean);
      if (odd.length) notes.push(label + ': unusual length for the par on hole ' + odd.join(', '));
    }
    const num = v => (v == null ? null : Number(v));
    const rating = num(t.rating), slope = num(t.slope), wr = num(t.wr), ws = num(t.ws);
    for (const [what, v] of [['rating', rating], ["women's rating", wr]]) if (v != null && !(v >= 50 && v <= 85)) problems.push(label + ': ' + what + ' ' + v);
    for (const [what, v] of [['slope', slope], ["women's slope", ws]]) if (v != null && !(Number.isInteger(v) && v >= 55 && v <= 155)) problems.push(label + ': ' + what + ' ' + v);
    if (!m && rating == null && slope == null && wr == null && ws == null) continue;      // a tee with nothing known about it says nothing
    const tee = { name: String(t.name || '').trim().slice(0, 16), dot: DOTS[t.colour] || DOTS.other, m, rating, slope };
    if (wr != null) tee.wr = wr;
    if (ws != null) tee.ws = ws;
    tees.push(tee);
  }
  // Longest first, as a card lists them.
  tees.sort((a, b) => (b.m ? sum(b.m) : 0) - (a.m ? sum(a.m) : 0));
  if (!tees.length) tees.push({ name: '', dot: DOTS.white, m: null, rating: null, slope: null });
  if (tees.length > 6) { notes.push('more than six tees: the six longest are kept'); tees.length = 6; }
  // Women's par and index, where the club prints its own.
  let women = null;
  if (entry.women) {
    const w = entry.women;
    if (!Array.isArray(w.par) || w.par.length !== n || !w.par.every(p => [3, 4, 5, 6].includes(p))) problems.push("women's pars are not one a hole");
    else for (const part of unequal(w.par, printed.women)) problems.push("women's pars do not add up to the printed " + part);
    if (w.si && !fullIndex(w.si, n)) problems.push("women's stroke indexes are not one each");
    women = { par: w.par, si: w.si || null };
  }
  if (problems.length) return { card: null, problems, notes };
  const card = { par: entry.par, si, tees };
  if (women) card.women = women;
  return { card, problems, notes };
}
