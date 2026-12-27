// Pencil's rules: scores, totals, handicap and the small formatting helpers.
// No DOM in here, so `node --test` can run all of it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.L = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var COLORS = { under: '#6AA8F0', par: '#4DBB7F', bogey: '#E9B949', double: '#EF8A4C', worse: '#EC6A6E' };
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var WORDS = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', '0': 'Par', '1': 'Bogey', '2': 'Double', '3': 'Triple' };

  // ---- one score ----

  // Under par blue, par green, bogey amber, double orange, triple or worse red.
  // With no par there is nothing to compare with, so the score is plain.
  function colorFor(strokes, par) {
    if (strokes == null || !par) return '#EAEAEA';
    var d = strokes - par;
    if (d < 0) return COLORS.under;
    if (d === 0) return COLORS.par;
    if (d === 1) return COLORS.bogey;
    if (d === 2) return COLORS.double;
    return COLORS.worse;
  }

  // Classic card marks: circle one under, double circle two or more under,
  // square one over, double square two or more over.
  function markFor(strokes, par) {
    if (strokes == null || !par) return '';
    var d = strokes - par;
    if (d <= -2) return 'mk-e';
    if (d === -1) return 'mk-b';
    if (d === 1) return 'mk-o';
    if (d >= 2) return 'mk-d';
    return '';
  }

  function wordFor(strokes, par) {
    if (strokes === 1) return 'Ace';
    var d = strokes - par;
    return WORDS[String(d)] || (d > 0 ? '+' + d : String(d));
  }

  // "+4", "−1" (a real minus sign) or the word for level.
  function vsPar(n, level) {
    if (n === 0) return level == null ? 'E' : level;
    return n > 0 ? '+' + n : '−' + (-n);
  }

  // ---- a round ----
  // round = { id, date, courseId, course: { name, par[], si[]|null, tee: { name, dot, m[]|null, rating, slope } },
  //           play: 'all' | 'front' | 'back', players: [{ name, me, s[], hcp? }], hole, done, fmt?: 'stableford' }

  // Which hole numbers (0-based) this round covers.
  function holesIn(round) {
    var n = round.course.par.length, out = [], from = 0, to = n;
    if (n === 18 && round.play === 'front') to = 9;
    if (n === 18 && round.play === 'back') from = 9;
    for (var i = from; i < to; i++) out.push(i);
    return out;
  }
  // The holes in the order they are played. An 18-hole round can start on the 10th (`round.start` 9):
  // it goes 10 to 18, then 1 to 9. The card itself, totals and stats keep the holes in card order.
  function playOrder(round) {
    var holes = holesIn(round), at = holes.indexOf(round.start);
    return at > 0 ? holes.slice(at).concat(holes.slice(0, at)) : holes;
  }

  function parOf(round) {
    return holesIn(round).reduce(function (t, i) { return t + (round.course.par[i] || 0); }, 0);
  }

  // One player's strokes, how many holes they have a score on, and where they stand against par.
  function totals(round, p) {
    var s = round.players[p].s, par = round.course.par, strokes = 0, thru = 0, over = 0, hasPar = true;
    holesIn(round).forEach(function (i) {
      if (s[i] == null) return;
      strokes += s[i]; thru++;
      if (par[i]) over += s[i] - par[i]; else hasPar = false;
    });
    return { strokes: strokes, thru: thru, over: hasPar ? over : null, holes: holesIn(round).length };
  }

  function isComplete(round, p) {
    var s = round.players[p == null ? meIndex(round) : p].s;
    return holesIn(round).every(function (i) { return s[i] != null; });
  }

  function meIndex(round) {
    for (var i = 0; i < round.players.length; i++) if (round.players[i].me) return i;
    return 0;
  }

  // The holes anyone has scored, in order: used to say "6 of 18".
  function holesPlayed(round) {
    return holesIn(round).filter(function (i) {
      return round.players.some(function (pl) { return pl.s[i] != null; });
    }).length;
  }

  // After a score goes in: the next player on this hole still without one, else stay.
  function nextPlayer(round, hole, from) {
    var n = round.players.length;
    for (var k = 1; k <= n; k++) {
      var c = (from + k) % n;
      if (round.players[c].s[hole] == null) return c;
    }
    return from;
  }

  // Birdies or better, pars, bogeys, doubles or worse.
  function counts(round, p) {
    var out = { under: 0, par: 0, bogey: 0, worse: 0 }, s = round.players[p].s, par = round.course.par;
    holesIn(round).forEach(function (i) {
      if (s[i] == null || !par[i]) return;
      var d = s[i] - par[i];
      if (d < 0) out.under++; else if (d === 0) out.par++; else if (d === 1) out.bogey++; else out.worse++;
    });
    return out;
  }

  // The holes worth showing off: at par or better (in Stableford, two points or more), best first, at most n,
  // given back in the order they were played on the card. Ties go to the harder hole: the lower stroke index,
  // or with no index the longer par.
  function bestHoles(round, p, n) {
    var s = round.players[p].s, par = round.course.par, si = round.course.si || [], stb = round.fmt === 'stableford';
    var each = stb ? stableford(round, p).each : null;
    var good = holesIn(round).filter(function (i) {
      if (s[i] == null || !par[i]) return false;
      return stb ? each[i] >= 2 : s[i] <= par[i];
    });
    good.sort(function (a, b) {
      var d = stb ? each[b] - each[a] : (s[a] - par[a]) - (s[b] - par[b]);
      if (d) return d;
      if (si[a] && si[b] && si[a] !== si[b]) return si[a] - si[b];
      return par[b] - par[a] || a - b;
    });
    return good.slice(0, n || 3).sort(function (a, b) { return a - b; });
  }

  // ---- my rounds ----

  // Finished, full rounds of mine, oldest first. A nine is kept apart: it isn't a score to compare.
  function myRounds(rounds) {
    return rounds.filter(function (r) { return r.done && isComplete(r) && holesIn(r).length === 18; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  function myScore(round) { return totals(round, meIndex(round)).strokes; }

  function average(list) {
    return list.length ? list.reduce(function (t, v) { return t + v; }, 0) / list.length : null;
  }

  // Courses have different pars, so an average over several of them is taken against par: 74 on a par 67
  // and 79 on a par 72 are both seven over. Rounds on a course with a par missing are left out.
  function averageOver(rounds) {
    return average(rounds.map(function (r) { return totals(r, meIndex(r)).over; }).filter(function (x) { return x != null; }));
  }

  // An average against par to one place: "+7.5", "−0.3", or "E" for level. Null stays null.
  function vsParAvg(n) {
    if (n == null) return null;
    var tenths = Math.round(n * 10);
    return tenths === 0 ? 'E' : (tenths > 0 ? '+' : '\u2212') + (Math.abs(tenths) / 10).toFixed(1);
  }

  // Average strokes on par 3s, 4s and 5s over the given rounds.
  function byPar(rounds) {
    var sum = { 3: 0, 4: 0, 5: 0 }, n = { 3: 0, 4: 0, 5: 0 };
    rounds.forEach(function (r) {
      var s = r.players[meIndex(r)].s;
      holesIn(r).forEach(function (i) {
        var p = r.course.par[i];
        if (s[i] == null || !sum.hasOwnProperty(p)) return;
        sum[p] += s[i]; n[p]++;
      });
    });
    return [3, 4, 5].map(function (p) { return { par: p, avg: n[p] ? sum[p] / n[p] : null }; });
  }

  // ---- handicap ----
  // World Handicap System arithmetic. It is a guide for a group, not an official handicap.

  // How many of the lowest differentials count, and the adjustment, for n rounds on record.
  function countRule(n) {
    if (n < 3) return null;
    if (n === 3) return { use: 1, adjust: -2 };
    if (n === 4) return { use: 1, adjust: -1 };
    if (n === 5) return { use: 1, adjust: 0 };
    if (n === 6) return { use: 2, adjust: -1 };
    if (n <= 8) return { use: 2, adjust: 0 };
    if (n <= 11) return { use: 3, adjust: 0 };
    if (n <= 14) return { use: 4, adjust: 0 };
    if (n <= 16) return { use: 5, adjust: 0 };
    if (n <= 18) return { use: 6, adjust: 0 };
    if (n === 19) return { use: 7, adjust: 0 };
    return { use: 8, adjust: 0 };
  }

  function round1(x) { return Math.round(x * 10) / 10; }

  // The rating and slope for the holes a round covers. A course with no rating or slope is treated as neutral:
  // rated at its par, slope 113. A nine takes half an eighteen-hole rating: the front or back nine of an
  // eighteen-hole course has only that, and a nine-hole course's card often gives the rating for playing it twice
  // (anything over 50 is one of those; a nine on its own is rated in the thirties).
  function ratingOf(round) {
    var tee = round.course.tee || {}, rating = tee.rating;
    if (rating && holesIn(round).length === 9 && (round.course.par.length === 18 || rating > 50)) rating = round1(rating / 2);
    return { rating: rating || parOf(round), slope: tee.slope || 113 };
  }
  function isNine(round) { return holesIn(round).length === 9; }

  // Strokes a player gets on each hole, from a handicap index. Without stroke indexes they are spread evenly.
  // Where each hole comes in the order strokes are given: by stroke index, hardest first. A hole with no index
  // comes after every hole that has one, in the order played, so two holes never share a place.
  function rankOf(round) {
    var si = round.course.si, order = round.course.par.map(function (_, i) { return i; }).sort(function (a, b) {
      var x = si && si[a] ? si[a] : 100 + a, y = si && si[b] ? si[b] : 100 + b;
      return x - y || a - b;
    });
    var rank = [];
    order.forEach(function (h, k) { rank[h] = k + 1; });
    return rank;
  }

  // A nine is played off half the index, and its strokes go to the hardest of the nine holes played.
  function strokesGiven(round, index) {
    var rs = ratingOf(round), par = round.course.par, holes = holesIn(round), n = holes.length;
    var ch = index == null ? null : Math.round((n === 9 ? index / 2 : index) * rs.slope / 113 + (rs.rating - parOf(round)));
    var rank = rankOf(round), within = [];
    holes.slice().sort(function (a, b) { return rank[a] - rank[b]; }).forEach(function (h, k) { within[h] = k + 1; });
    return par.map(function (_, i) {
      if (ch == null) return 3;                       // no handicap yet: the cap is par + 5
      if (!within[i]) return 0;                       // a hole not in this round
      var base = Math.floor(ch / n), extra = ch - base * n;
      return base + (within[i] <= extra ? 1 : 0);
    });
  }

  // Each hole counts for at most a net double bogey.
  function adjustedGross(round, index) {
    var me = round.players[meIndex(round)].s, given = strokesGiven(round, index), par = round.course.par;
    return holesIn(round).reduce(function (t, i) {
      var cap = par[i] ? par[i] + 2 + given[i] : me[i];
      return t + Math.min(me[i], cap);
    }, 0);
  }

  // For a nine this is the nine's own differential, against its own rating.
  function differential(round, index) {
    var rs = ratingOf(round);
    return round1((113 / rs.slope) * (adjustedGross(round, index) - rs.rating));
  }

  // What a player of this index would be expected to score, as a differential, on a nine they did not play.
  // The World Handicap System's own table is not published; this line matches its worked example (an index
  // of 14.0 expects 8.5) and is how the system's makers describe it.
  function expectedNine(index) { return round1(index * 0.52 + 1.2); }

  // Two nines played on their own, made into one eighteen-hole differential: their scores and ratings added,
  // at the slope between them.
  function pairedDifferential(a, b, index) {
    var ra = ratingOf(a), rb = ratingOf(b), slope = Math.round((ra.slope + rb.slope) / 2);
    return round1((113 / slope) * (adjustedGross(a, index) + adjustedGross(b, index) - ra.rating - rb.rating));
  }

  // The index from a list of differentials, newest last. Null until there are three.
  function indexFrom(diffs) {
    var last = diffs.slice(-20), rule = countRule(last.length);
    if (!rule) return null;
    var best = last.slice().sort(function (a, b) { return a - b; }).slice(0, rule.use);
    // Worked in whole tenths, so an average that lands exactly on a half rounds up as it should.
    var tenths = best.reduce(function (t, d) { return t + Math.round(d * 10); }, 0);
    return Math.min(54, Math.round(tenths / best.length + rule.adjust * 10) / 10);
  }

  // Whether every hole played has a par. A course with no card gives them only as they are picked, and a round
  // missing some says nothing about a handicap: its strokes would count against the pars there are.
  function parsKnown(round) { return holesIn(round).every(function (i) { return !!round.course.par[i]; }); }

  // Everything the Handicap screen shows. `start` is the handicap typed on first launch, if any.
  // Each round's differential uses the index as it stood before that round.
  //
  // Nines count as the World Handicap System counts them. With an index, a nine's own differential has the
  // expected differential for the other nine added. Without one yet, a nine waits for the next nine and the two
  // count together as one round. A nine still waiting is `held`.
  function handicap(rounds, start) {
    var list = rounds.filter(function (r) { var n = holesIn(r).length; return r.done && isComplete(r) && parsKnown(r) && (n === 18 || n === 9); })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var diffs = [], index = start == null ? null : start, held = null, rows = [];
    list.forEach(function (r) {
      var row = { round: r, score: myScore(r), nine: isNine(r), with: null };
      if (!row.nine) row.diff = differential(r, index);
      else if (held) { row.diff = pairedDifferential(held, r, index); row.with = held; row.score += myScore(held); held = null; }
      else if (index == null) { held = r; return; }
      else row.diff = round1(differential(r, index) + expectedNine(index));
      diffs.push(row.diff);
      var next = indexFrom(diffs);
      if (next != null) index = next;
      row.indexAfter = index;
      rows.push(row);
    });
    var last = rows.slice(-20), rule = countRule(last.length), counting = [];
    if (rule) {
      counting = last.slice().sort(function (a, b) { return a.diff - b.diff; }).slice(0, rule.use);
    }
    return {
      index: rows.length >= 3 ? index : (start == null ? null : start),
      fromRounds: rows.length >= 3,
      played: rows.length,
      toGo: Math.max(0, 3 - rows.length),
      held: held,
      last: last,
      counting: counting
    };
  }

  // The index as it stood at the end of the day before `date` (an ISO date string).
  function indexBefore(rounds, start, date) {
    return handicap(rounds.filter(function (r) { return r.date < date; }), start).index;
  }

  // ---- Stableford ----
  // A round may be scored in points: round.fmt === 'stableford', and each player has `hcp`, the whole
  // number of shots they play off that day (null plays off scratch).

  // The handicap for the day from an index: index x slope / 113 + (rating - par), as for the caps above.
  function courseHandicap(index, tee, par) {
    if (index == null) return null;
    tee = tee || {};
    return Math.round(index * (tee.slope || 113) / 113 + ((tee.rating || par) - par));
  }

  // Shots a player gets on each hole of the course, hardest holes first by stroke index. Holes with no index
  // come after the ones that have one, in hole order. A plus handicap (negative here) gives shots back,
  // easiest holes first. A nine-hole course takes half the handicap.
  function shotsFor(round, hcp) {
    var par = round.course.par, n = par.length, si = round.course.si;
    var ch = hcp == null ? 0 : Math.round(n === 9 ? hcp / 2 : hcp);
    var rank = rankOf(round);
    return par.map(function (_, i) {
      if (ch >= 0) { var base = Math.floor(ch / n), extra = ch - base * n; return base + (rank[i] <= extra ? 1 : 0); }
      return rank[i] > n - Math.min(n, -ch) ? -1 : 0;
    });
  }

  // Net par is 2 points, one better 3, one worse 1, and so on; never less than nothing.
  function points(strokes, par, shots) {
    if (strokes == null || !par) return null;
    return Math.max(0, par + (shots || 0) + 2 - strokes);
  }

  // One player's points: the total, hole by hole, and the shots they get on each hole.
  function stableford(round, p) {
    var pl = round.players[p], shots = shotsFor(round, pl.hcp), par = round.course.par, total = 0, thru = 0;
    var each = par.map(function (_, i) { return points(pl.s[i], par[i], shots[i]); });
    holesIn(round).forEach(function (i) { if (each[i] != null) { total += each[i]; thru++; } });
    return { points: total, thru: thru, each: each, shots: shots };
  }

  // ---- the round on the lock screen ----
  // What the phone shows on its lock screen while a round is on: the course, the hole being played, and
  // where each player stands, the player using the phone first. Kept small: the iPhone takes at most 4 KB.
  function liveCard(round) {
    var holes = holesIn(round), order = playOrder(round);
    // The hole being played is the one after the last hole anyone has a score on, in the order played: scores
    // go in on a hole's own screen, which stays up while everyone walks to the next tee. A hole further on
    // that is open on screen counts instead (one was skipped). With every hole scored it is the last one.
    var scored = -1, shown = order.indexOf(round.hole);
    order.forEach(function (i, k) { if (round.players.some(function (pl) { return pl.s[i] != null; })) scored = k; });
    var at = Math.min(order.length - 1, Math.max(scored + 1, shown)), h = order[at];
    var stb = round.fmt === 'stableford', me = meIndex(round);
    function cut(text, n) { text = String(text || '').trim(); return text.length > n ? text.slice(0, n - 1).trim() + '\u2026' : text; }
    function one(i) {
      var t = totals(round, i), score;
      if (stb) { var sf = stableford(round, i); score = sf.thru ? sf.points + ' pts' : '\u2013'; }
      else score = !t.thru ? '\u2013' : t.over == null ? String(t.strokes) : vsPar(t.over);
      return { name: cut(round.players[i].name, 14), score: score, thru: t.thru };
    }
    var others = [];
    round.players.forEach(function (_, i) { if (i !== me && others.length < 3) others.push(one(i)); });
    // Your card as a strip, one letter a hole in the order played: u under par, p par, b bogey, d double,
    // w worse, n scored on a hole with no par, - not yet. `at` is where the hole being played is in it.
    var mine = round.players[me].s, par = round.course.par;
    var strip = order.map(function (i) {
      if (mine[i] == null) return '-';
      if (!par[i]) return 'n';
      var d = mine[i] - par[i];
      return d < 0 ? 'u' : d === 0 ? 'p' : d === 1 ? 'b' : d === 2 ? 'd' : 'w';
    }).join('');
    return {
      id: round.id, course: cut(round.course.name, 40), hole: h + 1, par: round.course.par[h] || 0,
      holes: holes.length, played: holesPlayed(round), stableford: stb, me: one(me), others: others,
      strip: strip, at: at
    };
  }

  // ---- the row of scores ----
  function pts(n) { return n + (n === 1 ? ' pt' : ' pts'); }

  // The scores a player picks from on one hole, in order: every score from an ace to four over (with no
  // par, to eight), each with its word ("Birdie", or in Stableford "3 pts"; nothing with no par); in
  // Stableford the score that earns nothing, as "Pick up", where it is past those; and a last key that
  // adds a stroke, which shows the score itself once the player is past the row. The phone's hole screen
  // and the watch (ios/Watch/Rules.swift, checked against this) both draw this row.
  function scoreKeys(round, p, h) {
    var par = round.course.par[h], base = par || 4, top = base + 4, stb = round.fmt === 'stableford';
    var current = round.players[p].s[h], shots = stb ? shotsFor(round, round.players[p].hcp)[h] : 0, out = [];
    for (var v = 1; v <= top; v++) {
      out.push({ kind: 'score', value: v, label: String(v), word: !par ? '' : stb ? pts(points(v, par, shots)) : wordFor(v, par) });
    }
    // In Stableford nobody counts past the score that earns nothing: picking up records exactly that score.
    var wipe = par ? par + 2 + shots : null;
    if (stb && wipe != null && wipe > top) out.push({ kind: 'pickUp', value: wipe, label: String(wipe), word: 'Pick up' });
    var past = current != null && current > top && !(stb && current === wipe);
    out.push({ kind: 'more', value: Math.min(30, Math.max(top, current || 0) + 1), label: past ? String(current) : '+', word: past ? 'Add one' : 'More' });
    return out;
  }

  // ---- the round on a watch ----
  // What a watch needs to score the round by itself: the holes in the order played, each with its place on
  // the card (`i`), its number, par (0 with none) and length in the player's units (0 with none), and every
  // player's scores in that same order (0 before a score). In Stableford, the shots each player gets a hole.
  // `at` is where the hole being played is, as on the lock screen.
  function watchCard(round, units) {
    var order = playOrder(round), stb = round.fmt === 'stableford', par = round.course.par, me = meIndex(round);
    var m = round.course.tee && round.course.tee.m, live = liveCard(round), yards = units === 'yd';
    return {
      id: round.id, course: live.course, stableford: stb, unit: yards ? 'yd' : 'm', at: live.at,
      holes: order.map(function (i) {
        return { i: i, n: i + 1, par: par[i] || 0, len: m && m[i] ? (yards ? toYards(m[i]) : Math.round(m[i])) : 0 };
      }),
      players: round.players.map(function (pl, p) {
        var name = String(pl.name || '').trim();
        if (name.length > 14) name = name.slice(0, 13).trim() + '\u2026';
        var one = { name: name, me: p === me, s: order.map(function (i) { return pl.s[i] == null ? 0 : pl.s[i]; }) };
        if (stb) { var shots = shotsFor(round, pl.hcp); one.shots = order.map(function (i) { return shots[i]; }); }
        return one;
      })
    };
  }

  // Scores put in on the watch, added to the round. An edit is { round, p, h, v, at }: player, the hole's
  // place on the card, the score (0 takes it away) and when it was tapped; { round, done: true } finishes.
  // `touched` says when this phone last changed a score itself ('p:h' to a time): a watch score tapped
  // before that is left out, so the later change wins. Edits for another round are ignored.
  // Gives whether anything changed and whether the watch asked to finish.
  function watchApply(round, edits, touched) {
    var holes = holesIn(round), changed = false, done = false;
    (edits || []).forEach(function (e) {
      if (!e || e.round !== round.id) return;
      if (e.done === true) { done = true; return; }
      var pl = round.players[e.p], v = e.v;
      if (!pl || holes.indexOf(e.h) < 0 || typeof v !== 'number' || v !== Math.floor(v) || v < 0 || v > 30) return;
      var mine = touched && touched[e.p + ':' + e.h];
      if (mine && typeof e.at === 'number' && e.at < mine) return;
      var next = v === 0 ? null : v;
      if ((pl.s[e.h] == null ? null : pl.s[e.h]) === next) return;
      pl.s[e.h] = next; changed = true;
    });
    return { changed: changed, done: done };
  }

  // ---- courses ----

  function totalMetres(m, from, to) {
    if (!m) return null;
    var t = 0;
    for (var i = from; i < to; i++) { if (!m[i]) return null; t += m[i]; }
    return t;
  }

  function toYards(m) { return Math.round(m * 1.09361); }
  // Lengths are kept in metres to one decimal place, so a length typed in yards comes back as the same number.
  function fromYards(y) { return Math.round(y / 1.09361 * 10) / 10; }

  // A handicap as people write it: "12.4", "12,4", or "+2.1" for a player better than scratch (kept as -2.1).
  function parseHcp(text) {
    var t = String(text == null ? '' : text).trim().replace(',', '.'), plus = t.charAt(0) === '+';
    var n = parseFloat(plus ? t.slice(1) : t);
    if (!t || isNaN(n) || n < 0) return null;
    n = round1(plus ? -n : n);
    return n >= -9.9 && n <= 54 ? n : null;
  }
  function fmtHcp(v) { return v < 0 ? '+' + (-v).toFixed(1) : v.toFixed(1); }

  // Distance between two points in kilometres.
  function km(lat1, lng1, lat2, lng2) {
    var R = 6371, rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function kmLabel(d) { return d < 10 ? d.toFixed(1) : String(Math.round(d)); }

  // Tidy what someone typed for a course, or say what is wrong with it.
  function cleanCourse(c) {
    var name = String(c.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (name.length < 2) return { error: 'name' };
    var n = c.par ? c.par.length : 0;
    if (n !== 9 && n !== 18) return { error: 'holes' };
    var par = c.par.map(Number);
    if (par.some(function (p) { return p !== 3 && p !== 4 && p !== 5 && p !== 6; })) return { error: 'par' };
    var si = null;
    if (c.si && c.si.some(function (v) { return v; })) {
      // Holes without an index stay blank; strokes for those fall back to hole order.
      si = c.si.map(function (v) { v = Math.round(Number(v)); return v >= 1 && v <= 18 ? v : null; });
      if (si.length !== n || !si.some(function (v) { return v != null; })) si = null;
    }
    var tees = (c.tees || []).slice(0, 6).map(function (t) {
      var m = null;
      if (t.m && t.m.some(function (v) { return v; })) {
        m = t.m.map(function (v) { v = Math.round(Number(v) * 10) / 10; return v >= 30 && v <= 800 ? v : null; });
        if (m.length !== n) m = null;
      }
      var rating = Number(t.rating), slope = Math.round(Number(t.slope));
      return {
        name: String(t.name || '').trim().slice(0, 16),
        dot: /^#[0-9A-Fa-f]{6}$/.test(t.dot || '') ? t.dot : '#EAEAEA',
        m: m,
        // A nine-hole card may print the rating for the nine on its own, in the thirties (ratingOf above).
        rating: rating >= (n === 9 ? 25 : 50) && rating <= 85 ? round1(rating) : null,
        slope: slope >= 55 && slope <= 155 ? slope : null
      };
    });
    if (!tees.length) tees = [{ name: '', dot: '#EAEAEA', m: null, rating: null, slope: null }];
    var out = { name: name, par: par, si: si, tees: tees };
    if (typeof c.lat === 'number' && typeof c.lng === 'number' && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180) {
      out.lat = c.lat; out.lng = c.lng;
    }
    return { course: out };
  }

  // A course with no card, played anyway (`round.openCard`): each hole was given its par as it was played.
  // What is now known of the course's pars, from that round and from earlier ones (`course.draft`, with 0
  // where a hole has none yet), and the course's card once every hole has a par. Null if there is nothing new.
  function learnCard(course, round) {
    var n = round && round.course && round.course.par ? round.course.par.length : 0;
    if (!round.openCard || !course || course.par.length || (n !== 9 && n !== 18)) return null;
    var had = Array.isArray(course.draft) && course.draft.length === n ? course.draft : [];
    var draft = round.course.par.map(function (p, i) { p = Number(p || had[i]); return p >= 3 && p <= 6 ? p : 0; });
    if (!draft.some(function (p) { return p; })) return null;
    if (draft.some(function (p) { return !p; })) return { draft: draft, card: null };
    var out = cleanCourse({ name: course.name, par: draft, si: null, tees: course.tees, lat: course.lat, lng: course.lng });
    return { draft: draft, card: out.error ? null : out.course };
  }

  // A name as it is searched: small letters and digits only, one space between words. "St Michael's" and
  // "st michaels" come out the same, as do "Ōhope" and "ohope", "Coolangatta & Tweed" and "coolangatta and tweed".
  // Letters that stripping the accents leaves alone are spelt out the way they are typed without them ("Rønne" is
  // found by "ronne", "Weißer" by "weisser"). Names in other writing (Japanese, Korean, Chinese, Thai, Greek,
  // Cyrillic, Arabic and so on) keep their own letters, so they are found by typing them as they are written.
  var PLAIN = { 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i' };
  function searchKey(text) {
    var s = String(text == null ? '' : text);
    if (s.normalize) s = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return s.toLowerCase().replace(/[øæœßłđðþı]/g, function (ch) { return PLAIN[ch]; })
      .replace(/&/g, ' and ').replace(/['’`.]/g, '')
      .replace(/[^a-z0-9Ͱ-῿ぁ-ヺー-ヿ㐀-鿿가-힯豈-﫿０-９Ａ-Ｚａ-ｚｦ-ﾟ]+/g, ' ').trim();
  }
  // Whether every word typed is somewhere in the name, in any order. `key` has been through searchKey().
  function found(key, typed) {
    var words = searchKey(typed).split(' ');
    for (var i = 0; i < words.length; i++) if (words[i] && key.indexOf(words[i]) < 0) return false;
    return true;
  }

  // ---- dates ----
  // Dates are kept as 'YYYY-MM-DD' in the phone's own time zone.

  function isoDate(d) {
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function parseDate(iso) {
    var b = iso.split('-');
    return new Date(Number(b[0]), Number(b[1]) - 1, Number(b[2]));
  }
  // 'long' 29 November 2026 · 'day' Sunday 29 November · 'short' 15 Nov · 'wshort' Sun 15 Nov · 'mid' 22 November
  function fmtDate(iso, style) {
    var d = parseDate(iso), mon = MONTHS[d.getMonth()], day = DAYS[d.getDay()];
    if (style === 'long') return d.getDate() + ' ' + mon + ' ' + d.getFullYear();
    if (style === 'day') return day + ' ' + d.getDate() + ' ' + mon;
    if (style === 'wshort') return day.slice(0, 3) + ' ' + d.getDate() + ' ' + mon.slice(0, 3);
    if (style === 'mid') return d.getDate() + ' ' + mon;
    return d.getDate() + ' ' + mon.slice(0, 3);
  }

  function fmtInt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function newId() {
    var a = 'abcdefghijklmnopqrstuvwxyz0123456789', out = '', buf = new Uint8Array(16);
    (typeof crypto !== 'undefined' ? crypto : require('node:crypto').webcrypto).getRandomValues(buf);
    for (var i = 0; i < 16; i++) out += a[buf[i] % 36];
    return out;
  }

  // ---- an account's saved copy coming back (src/app/50-account.js) ----
  // Two phones' Pencil joined so that nothing played on either is lost: every round from both, a round both
  // have keeping the copy changed last (`at`), else the finished one, else the one with more scores; the
  // courses, friends and handicaps of both, this phone's winning a tie. This phone's name and settings stay,
  // unless it has no player yet (a new phone): then it takes the saved ones. A round deleted on either phone
  // (its id in `gone`) stays deleted. Neither state is changed. What this phone has keeps its order, with
  // anything new from the saved copy after it, so a copy that brings nothing new changes nothing at all.
  var GONE_KEPT = 500;
  function scoresIn(r) {
    var n = 0;
    (r.players || []).forEach(function (p) { (p.s || []).forEach(function (v) { if (v != null) n++; }); });
    return n;
  }
  function laterRound(a, b) {
    if ((a.at || 0) !== (b.at || 0)) return (b.at || 0) > (a.at || 0) ? b : a;
    if (!a.done !== !b.done) return b.done ? b : a;
    return scoresIn(b) > scoresIn(a) ? b : a;
  }
  // A course both have: this phone's copy stays, unless the saved one has a card and this phone's has none,
  // or the saved one is a card this player typed in or scanned and this phone's is only the library's.
  function betterCourse(here, saved) {
    var card = function (c) { return !!(c && c.par && c.par.length); };
    if (!card(saved)) return here;
    return !card(here) || (saved.mine && !here.mine) ? saved : here;
  }
  // The keys of both, this phone's first and in its order; `pick` settles a key both have.
  function joinMaps(here, saved, pick) {
    var out = {};
    Object.keys(here || {}).forEach(function (k) { out[k] = saved && k in saved && pick ? pick(here[k], saved[k]) : here[k]; });
    Object.keys(saved || {}).forEach(function (k) { if (!(k in out)) out[k] = saved[k]; });
    return out;
  }
  function joinStates(here, saved) {
    if (!saved || typeof saved !== 'object') return here;
    if (!here || typeof here !== 'object') return saved;
    var gone = [], goneSet = {};
    (here.gone || []).concat(saved.gone || []).forEach(function (id) { if (typeof id === 'string' && !goneSet[id]) { goneSet[id] = 1; gone.push(id); } });
    var byId = {}, order = [];
    [here.rounds || [], saved.rounds || []].forEach(function (list, i) {
      list.forEach(function (r) {
        if (!r || typeof r.id !== 'string' || goneSet[r.id]) return;
        if (!byId[r.id]) { byId[r.id] = r; order.push(r.id); } else if (i === 1) byId[r.id] = laterRound(byId[r.id], r);
      });
    });
    // Oldest first, as rounds are kept; a day's rounds keep the order they came in.
    var rounds = order.map(function (id, i) { return { r: byId[id], i: i }; })
      .sort(function (a, b) { return a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i; })
      .map(function (x) { return x.r; });
    var fresh = !here.me, friends = [], me = fresh ? saved.me || null : here.me;
    // The handicap given on first launch is asked for once: a phone set up without one takes the saved one.
    if (!fresh && me.hcp == null && saved.me && typeof saved.me.hcp === 'number') me = Object.assign({}, me, { hcp: saved.me.hcp });
    (here.friends || []).concat(saved.friends || []).forEach(function (f) { if (friends.indexOf(f) < 0) friends.push(f); });
    var open = function (id) { return id && byId[id] && !byId[id].done ? id : null; };
    return {
      v: 1,
      me: me,
      settings: fresh ? Object.assign({}, here.settings, saved.settings) : here.settings,
      rounds: rounds,
      courses: joinMaps(here.courses, saved.courses, betterCourse),
      friends: friends,
      hcps: joinMaps(here.hcps, saved.hcps),
      current: open(here.current) || open(saved.current),
      seen: fresh ? saved.seen || here.seen || null : here.seen,
      gone: gone.slice(-GONE_KEPT)
    };
  }

  return {
    COLORS: COLORS, MONTHS: MONTHS,
    colorFor: colorFor, markFor: markFor, wordFor: wordFor, vsPar: vsPar,
    holesIn: holesIn, playOrder: playOrder, parOf: parOf, totals: totals, isComplete: isComplete, meIndex: meIndex,
    holesPlayed: holesPlayed, nextPlayer: nextPlayer, counts: counts, bestHoles: bestHoles,
    myRounds: myRounds, myScore: myScore, average: average, averageOver: averageOver, vsParAvg: vsParAvg, byPar: byPar,
    countRule: countRule, strokesGiven: strokesGiven, adjustedGross: adjustedGross, differential: differential,
    expectedNine: expectedNine, pairedDifferential: pairedDifferential, isNine: isNine,
    indexFrom: indexFrom, handicap: handicap, indexBefore: indexBefore, ratingOf: ratingOf,
    courseHandicap: courseHandicap, shotsFor: shotsFor, points: points, stableford: stableford, liveCard: liveCard, watchCard: watchCard, watchApply: watchApply, scoreKeys: scoreKeys, pts: pts,
    totalMetres: totalMetres, toYards: toYards, fromYards: fromYards, parseHcp: parseHcp, fmtHcp: fmtHcp, km: km, kmLabel: kmLabel, cleanCourse: cleanCourse, learnCard: learnCard, searchKey: searchKey, found: found,
    joinStates: joinStates, isoDate: isoDate, parseDate: parseDate, fmtDate: fmtDate, fmtInt: fmtInt, newId: newId, round1: round1
  };
});
