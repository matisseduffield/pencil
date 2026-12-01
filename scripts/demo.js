// Made-up rounds for looking at the app on this computer. dev.mjs adds this file when the address has ?demo.
// It replaces whatever is saved in this browser.
(function () {
  'use strict';
  var L = window.L;
  function tees(base) {
    return [['Back', '#5B8DEF', 1, 71.2, 128], ['Middle', '#EAEAEA', 0.935, 69.4, 123], ['Front', '#E5604D', 0.82, 66.8, 116]].map(function (t) {
      return { name: t[0], dot: t[1], m: base.map(function (v) { return Math.round(v * t[2]); }), rating: t[3], slope: t[4] };
    });
  }
  var RIV = [371, 348, 162, 489, 402, 355, 158, 377, 512, 365, 171, 498, 384, 341, 149, 396, 362, 521];
  var COURSES = [
    { id: 'riverside', name: 'Riverside', par: [4,4,3,5,4,4,3,4,5,4,3,5,4,4,3,4,4,5], si: [7,11,15,3,1,9,17,5,13,8,16,2,6,12,18,4,10,14], tees: tees(RIV), lat: -34.905, lng: 138.585 },
    { id: 'lakeside', name: 'Lakeside', par: [5,4,4,3,4,5,4,3,4,4,4,3,5,4,4,3,5,4], si: [3,9,1,15,7,11,5,17,13,8,2,16,4,10,6,18,12,14], tees: tees(RIV.map(function (v, i) { return RIV[(i + 5) % 18] + 6; })), lat: -34.87, lng: 138.52 },
    { id: 'highfield', name: 'Highfield', par: [4,3,4,5,4,4,3,4,4,4,4,3,5,4,4,3,4,5], si: null, tees: [{ name: '', dot: '#EAEAEA', m: null, rating: null, slope: null }], lat: -34.96, lng: 138.61 },
    { id: 'oldquarry', name: 'Old Quarry', par: [4,3,4,4,5,3,4,4,4], si: [3,15,7,1,11,17,5,9,13], tees: [['Men', '#EAEAEA', 1, 33.8, 117], ['Women', '#E5604D', 0.86, 35.2, 121]].map(function (t) {
      return { name: t[0], dot: t[1], m: [352, 148, 331, 389, 457, 131, 318, 344, 366].map(function (v) { return Math.round(v * t[2]); }), rating: t[3], slope: t[4] };
    }), lat: -34.99, lng: 138.65 },
    { id: 'echunga', name: 'Echunga Golf Club', par: [], si: null, tees: [{ name: '', dot: '#EAEAEA', m: null, rating: null, slope: null }], lat: -35.09, lng: 138.79 },
    { id: 'bayview', name: 'Bayview', par: [4,5,3,4,4,4,3,5,4,4,4,3,5,4,4,3,4,5], si: null, tees: tees(RIV).slice(0, 2), lat: -35.02, lng: 138.51 }
  ];
  // [date, course, total] newest first, the same list as the Rounds design board.
  var PLAYED = [
    ['2026-11-15', 0, 78], ['2026-11-07', 1, 81], ['2026-11-01', 0, 80], ['2026-10-25', 0, 84], ['2026-10-18', 1, 83], ['2026-10-11', 0, 82], ['2026-10-04', 1, 85],
    ['2026-09-27', 0, 79], ['2026-09-20', 0, 86], ['2026-09-13', 1, 80], ['2026-09-06', 0, 83], ['2026-08-30', 0, 81], ['2026-08-23', 1, 87], ['2026-08-16', 0, 84],
    ['2026-08-09', 0, 80], ['2026-08-02', 1, 82], ['2026-07-26', 0, 85], ['2026-07-19', 0, 83], ['2026-07-12', 1, 84], ['2026-07-05', 0, 88],
    ['2025-12-14', 0, 86], ['2025-11-23', 0, 84], ['2025-10-26', 1, 85], ['2025-09-21', 0, 86]
  ];
  // Spread a total over 18 holes so it adds up: a repeatable shuffle of bogeys, the odd double and a birdie.
  function scores(par, total, seed) {
    var s = par.slice(), over = total - par.reduce(function (t, p) { return t + p; }, 0), k = seed * 7 + 3;
    if (seed % 3 === 0) { s[(k * 5) % 18]--; over++; }
    // Step 7 visits every hole in turn, so this always ends.
    for (var guard = 0; over > 0 && guard < 200; guard++) { k = (k + 7) % 18; if (s[k] - par[k] < 2 + Math.floor(guard / 36)) { s[k]++; over--; } }
    return s;
  }
  var friends = ['Jo', 'Alex'];
  var rounds = PLAYED.slice().reverse().map(function (p, n) {
    var c = COURSES[p[1]], tee = c.tees[0], mine = scores(c.par, p[2], n);
    return {
      id: 'demo' + n, date: p[0], courseId: c.id, play: 'all', hole: 17, done: true,
      course: { name: c.name, par: c.par, si: c.si, tee: tee },
      players: [{ name: 'Sam', me: true, s: mine }].concat(friends.map(function (f, i) { return { name: f, s: scores(c.par, p[2] + 3 - i * 6 + (n % 4), n + 9 + i) }; }))
    };
  });
  var mode = new URLSearchParams(location.search).get('demo');
  var state = { v: 1, me: { name: 'Sam', hcp: null }, settings: {}, rounds: rounds, courses: {}, friends: ['Jo', 'Alex', 'Robin', 'Kit'], hcps: { Jo: 18, Alex: 4 }, current: null, seen: '1.0.0' };
  COURSES.forEach(function (c) { state.courses[c.id] = c; });
  if (mode === 'new') { state.rounds = []; state.friends = []; }
  if (mode === 'one') state.rounds = rounds.slice(-1);
  if (mode === 'none') { localStorage.removeItem('pencil.v1'); location.replace('/' + location.hash); return; }
  if (mode === 'playing' || mode === 'stb') {
    var c = COURSES[0], blank = function (a) { return a.concat(Array(12).fill(null)); };
    state.rounds.push({
      id: 'now', date: L.isoDate(new Date()), courseId: c.id, play: 'all', hole: 6, done: false,
      course: { name: c.name, par: c.par, si: c.si, tee: c.tees[0] },
      players: [{ name: 'Sam', me: true, s: blank([4, 5, 3, 5, 4, 5]) }, { name: 'Jo', s: blank([5, 4, 4, 6, 4, 4]) }, { name: 'Alex', s: blank([4, 4, 3, 3, 5, 4]) }]
    });
    state.current = 'now';
    // The same round scored in Stableford points, each player off their handicap for the day.
    if (mode === 'stb') { var now = state.rounds[state.rounds.length - 1]; now.fmt = 'stableford'; [8, 18, 4].forEach(function (h, i) { now.players[i].hcp = h; }); }
  }
  // ?demo=nine: three rounds at the nine-hole Old Quarry, the latest on top. ?demo=nineplaying: one under way there.
  if (mode === 'nine' || mode === 'nineplaying') {
    var q = COURSES[3], qc = { name: q.name, par: q.par, si: q.si, tee: q.tees[0] };
    [['2026-11-20', [5, 3, 5, 4, 6, 4, 5, 4, 5], [6, 4, 4, 5, 5, 3, 5, 5, 4]], ['2026-11-22', [4, 4, 5, 5, 5, 3, 4, 5, 4], [5, 3, 5, 4, 7, 4, 4, 4, 5]],
     ['2026-11-28', [4, 3, 4, 5, 6, 3, 5, 4, 4], [5, 4, 5, 6, 5, 3, 4, 5, 5]]].forEach(function (d, i) {
      state.rounds.push({ id: 'nine' + i, date: d[0], courseId: q.id, play: 'all', hole: 8, done: true, course: qc,
        players: [{ name: 'Sam', me: true, s: d[1] }, { name: 'Jo', s: d[2] }] });
    });
    if (mode === 'nineplaying') {
      state.rounds.push({ id: 'now', date: L.isoDate(new Date()), courseId: q.id, play: 'all', hole: 4, done: false, course: qc,
        players: [{ name: 'Sam', me: true, s: [5, 3, 4, 5, null, null, null, null, null] }, { name: 'Jo', s: [4, 4, 5, 4, null, null, null, null, null] }] });
      state.current = 'now';
    }
  }
  // &long: the longest names a person can type, and four players, to see what a crowded screen does.
  var text = JSON.stringify(state);
  if (new URLSearchParams(location.search).get('long') != null) {
    if (state.current) { var r = state.rounds[state.rounds.length - 1]; r.players.push({ name: 'Maximilian', hcp: 27, s: r.players[1].s.slice() }); text = JSON.stringify(state); }
    text = text.replace(/"Sam"/g, '"Christopher"').replace(/"Jo"/g, '"Alexandria"').replace(/"Alex"/g, '"Bartholomew"').replace(/"Jo":/g, '"Alexandria":').replace(/"Alex":/g, '"Bartholomew":')
      .replace(/"Riverside"/g, '"The Grange Golf Club West Course"').replace(/"Lakeside"/g, '"Royal Adelaide Golf Club"');
  }
  localStorage.setItem('pencil.v1', text);
  location.replace('/' + location.hash);
})();
