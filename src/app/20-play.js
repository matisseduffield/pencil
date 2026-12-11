// Playing a round: choose a course, set it up, score each hole, end it, and look back at the card.
(function () {
  'use strict';
  var L = window.L, P = window.P, S = P.S;

  function choice(on) { return { on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent' }; }
  function sum(list) { return list.reduce(function (t, v) { return t + (v || 0); }, 0); }

  // What the phone knows about each course it has rounds on: when last played, the best full score, how many rounds.
  function playedAt(st) {
    var out = {};
    st.rounds.forEach(function (r) {
      if (!r.done) return;
      var p = out[r.courseId] || (out[r.courseId] = { last: '', best: null, n: 0 });
      p.n++;
      if (r.date > p.last) p.last = r.date;
      if (L.isComplete(r) && L.holesIn(r).length === r.course.par.length) {
        var s = L.myScore(r);
        if (p.best == null || s < p.best) p.best = s;
      }
    });
    return out;
  }

  // Courses matching what is typed: played ones first (latest first), then nearest, then by name.
  S.courseRows = function (st, q) {
    var played = playedAt(st), typed = (q || '').trim(), seen = {}, rows = [];
    // Every word typed has to be in the name, in any order, however it is spelt out ("st michaels").
    // What the library sent back for exactly these words has been matched there already, on more than the
    // name (a club's other names, its town), so it is shown as it came.
    function take(sure) {
      return function (c) {
        if (seen[c.id] || (typed && !sure && !L.found(L.searchKey(c.name), typed))) return;
        seen[c.id] = true;
        rows.push({ c: c, played: played[c.id] || null, km: P.lib.km(c) });
      };
    }
    Object.keys(st.courses).map(function (id) { return st.courses[id]; }).forEach(take(false));
    P.lib.list().forEach(take(P.lib.loaded(typed)));
    rows.sort(function (a, b) {
      if (!!a.played !== !!b.played) return a.played ? -1 : 1;
      if (a.played) return a.played.last < b.played.last ? 1 : -1;
      if ((a.km == null) !== (b.km == null)) return a.km == null ? 1 : -1;
      if (a.km != null && a.km !== b.km) return a.km - b.km;
      return a.c.name.localeCompare(b.c.name);
    });
    return rows;
  };

  var typing = null;
  S.search = function (ctx) {
    return function (e) {
      ctx.ui.q = e.target.value;
      clearTimeout(typing);
      typing = setTimeout(function () { P.lib.fetch(ctx.ui.q); }, 350);
      ctx.set({});
    };
  };

  // ---- Choose a course (the + in the tab bar) ----
  P.views.play = {
    tpl: 'ChooseCourse',
    vals: function (ctx) {
      var st = ctx.state, q = ctx.ui.q || '';
      if (S.current(st)) return { redirect: '#/round' };
      if (!ctx.ui.asked) { ctx.ui.asked = true; P.lib.locate(true); P.lib.fetch(q); }
      var rows = S.courseRows(st, q);
      return {
        title: 'Choose a course', q: q, setQ: S.search(ctx),
        locate: function () { P.lib.locate(false); },
        addHref: '#/scan' + (q.trim() ? '/named/' + encodeURIComponent(q.trim()) : ''),
        addLabel: q.trim() ? 'Add “' + q.trim() + '”' : 'Add a course',
        unreached: !rows.length && P.lib.failed(), again: P.lib.again,
        none: !q.trim() && !rows.length && P.lib.loaded(q) ? 'No courses near you yet. Search by name, or add yours.' : '',
        courses: rows.slice(0, 40).map(function (row) {
          var c = row.c, p = row.played, best = p && p.best != null;
          return {
            name: c.name, href: S.playHref(c), shape: S.shape(c.par),
            note: S.courseLine(c) + (p ? ' · played ' + L.fmtDate(p.last) : ''), noteColor: '#A0A0A3',
            right: best ? p.best : (row.km != null ? L.kmLabel(row.km) : ''),
            rightLabel: best ? 'your best' : (row.km != null ? 'km away' : ''),
            rightColor: best ? '#EAEAEA' : '#A0A0A3',
            aria: c.name + ', ' + S.courseLine(c)
          };
        })
      };
    }
  };

  // ---- New round ----
  function defaultTee(course, pref) {
    var n = course.tees.length;
    return pref === 0 ? 0 : pref === 2 ? n - 1 : Math.floor((n - 1) / 2);
  }
  S.defaultTee = defaultTee;
  function usualGroup(st) {
    var me = { name: st.me.name, me: true }, last = st.rounds[st.rounds.length - 1];
    if (!last) return [me];
    return last.players.map(function (p) { return p.me ? me : { name: p.name, hcp: hcpText(st.hcps[p.name]) }; }).slice(0, 4);
  }
  function hcpText(v) { return v == null ? '' : v < 0 ? '+' + (-v) : String(v); }
  // What was typed as a handicap for the day, as a whole number ("+2" is two better than scratch).
  function hcpOf(text) {
    var t = String(text == null ? '' : text).trim(), plus = t.charAt(0) === '+', n = parseInt(plus ? t.slice(1) : t, 10);
    return isNaN(n) ? null : plus ? -Math.min(9, n) : Math.min(54, n);
  }
  function pts(n) { return n + (n === 1 ? ' pt' : ' pts'); }
  S.pts = pts;

  P.views.new = {
    tpl: 'NewRound',
    vals: function (ctx) {
      var st = ctx.state, ui = ctx.ui, c = st.courses[ctx.args[0]];
      if (!c) return { redirect: '#/play' };
      // '#/new/<id>/open': a course with no card, played anyway. The round starts with no pars (or the ones
      // earlier rounds found) and the hole screen takes each hole's par as it is played.
      var open = !S.hasCard(c) && ctx.args[1] === 'open', known = open ? S.draftOf(c) : null;
      if (!S.hasCard(c) && !open) return { redirect: S.playHref(c) };
      if (S.current(st)) return { redirect: '#/round' };
      if (open) {
        if (!ui.count) ui.count = known ? known.length : 18;
        c = Object.assign({}, c, { par: known || Array.from({ length: ui.count }, function () { return 0; }), si: null });
      }
      if (!ui.players) {
        ui.players = usualGroup(st);
        ui.tee = defaultTee(c, st.settings.tee);
        ui.play = c.par.length === 18 ? st.settings.length : 'all';
        ui.fmt = st.settings.fmt === 'stableford' ? 'stableford' : 'strokes';
        ui.start = 0;
      }
      var n = c.par.length, tee = c.tees[ui.tee] || c.tees[0], players = ui.players;
      var from = ui.play === 'back' ? 9 : 0, to = ui.play === 'front' ? 9 : n;
      var onTen = n === 18 && ui.play === 'all' && ui.start === 9;
      var par = sum(c.par.slice(from, to)), length = S.total(tee.m, from, to, st.settings.units);
      var bits = [];
      if (par) bits.push('Par ' + par);
      if (length) bits.push(L.fmtInt(length) + ' ' + S.unit(st.settings.units));
      bits.push((to - from) + ' holes');

      function addPlayer(name) {
        name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
        if (!name || players.length >= 4) return;
        if (players.some(function (p) { return p.name.toLowerCase() === name.toLowerCase(); })) return;
        players.push({ name: name, hcp: hcpText(st.hcps[name]) });
      }
      function commit() {
        if (!ui.adding) return;
        addPlayer(ui.draft);
        ctx.set({ adding: false, draft: '' });
      }
      // Leaving the name field keeps the name. It waits a moment first: redrawing at once would take the
      // button away from under the finger that is tapping it.
      function leave() { setTimeout(function () { if (ctx.live() && /^#\/new\//.test(location.hash)) commit(); }, 250); }
      var hasTees = c.tees.length > 1, hasHoles = n === 18, stb = ui.fmt === 'stableford';
      var unknown = open && c.par.some(function (p) { return !p; });
      // My own handicap for the day follows the tee until I type one.
      // A nine-hole course is reckoned as played twice (Stableford then halves it), so a rating for the nine on
      // its own, in the thirties, is doubled to match.
      var rateTee = n === 9 && tee.rating && tee.rating <= 50 ? { rating: tee.rating * 2, slope: tee.slope } : tee;
      var myHcp = L.courseHandicap(S.hcp(st).index, rateTee, sum(c.par) * (n === 9 ? 2 : 1));
      var lastHere = st.rounds.filter(function (r) { return r.done && r.courseId === c.id; }).pop();
      var friends = st.friends.filter(function (f) { return !players.some(function (p) { return p.name === f; }); }).slice(0, 6);

      return {
        title: 'New round', course: c.name, line: bits.join(' · '),
        hasTees: hasTees, hasHoles: hasHoles, teeCols: c.tees.length <= 4 ? c.tees.length : 3,
        setRule: '1px solid #BDBDC0', setPad: 6,
        formats: [['strokes', 'Strokes'], ['stableford', 'Stableford']].map(function (f) {
          var o = choice(ui.fmt === f[0]);
          o.label = f[1];
          o.pick = function () { ctx.set({ fmt: f[0] }); };
          return o;
        }),
        // With no card, nothing says whether the course has nine holes or eighteen: the player does.
        hasSizes: open && !known, hasOpenNote: unknown, hasShape: !unknown,
        sizes: [18, 9].map(function (k) {
          var o = choice(n === k);
          o.label = k + ' holes';
          o.pick = function () { ctx.set({ count: k, play: 'all', start: 0 }); };
          return o;
        }),
        orderTitle: stb ? 'Tee order and handicaps' : 'Tee order',
        tees: c.tees.map(function (t, i) {
          var o = choice(i === ui.tee);
          o.label = t.name || 'Tee ' + (i + 1); o.dot = t.dot;
          o.pick = function () { ctx.set({ tee: i }); };
          return o;
        }),
        holes: [['all', 'All 18'], ['front', 'Front 9'], ['back', 'Back 9']].map(function (h) {
          var o = choice(ui.play === h[0]);
          o.label = h[1];
          o.pick = function () { ctx.set({ play: h[0] }); };
          return o;
        }),
        // All 18 can start on the 10th: the hole screen then runs 10 to 18 and carries on to 1.
        hasStart: hasHoles && ui.play === 'all',
        starts: [[0, 'Hole 1'], [9, 'Hole 10']].map(function (h) {
          var o = choice((ui.start || 0) === h[0]);
          o.label = h[1];
          o.pick = function () { ctx.set({ start: h[0] }); };
          return o;
        }),
        order: players.map(function (p, i) {
          return {
            n: i + 1, name: p.name, canRemove: !p.me, removeLabel: 'Remove ' + p.name,
            hasHcp: stb, gap: stb && !!p.me, hcpKey: 'hcp' + i, hcpLabel: p.name + ', handicap today',
            hcp: p.hcp != null ? p.hcp : (p.me ? hcpText(myHcp) : ''),
            setHcp: function (e) {
              var t = e.target.value.replace(/[^0-9+]/g, '').replace(/(?!^)\+/g, '').slice(0, 3), v = hcpOf(t);
              if (v != null && Math.abs(v) !== parseInt(t.replace('+', ''), 10)) t = hcpText(v);     // past the limit: brought back to it
              p.hcp = t;
              if (t !== e.target.value) e.target.value = t;
            },
            remove: function () { players.splice(i, 1); ctx.set({}); },
            moveLabel: i === 0 ? 'Move ' + p.name + ' to last' : 'Move ' + p.name + ' up',
            moveUp: function () {
              players.splice(i, 1);
              if (i === 0) players.push(p); else players.splice(i - 1, 0, p);
              ctx.set({});
            }
          };
        }),
        canAdd: players.length < 4 && !ui.adding,
        add: function () { P.focus('pname'); ctx.set({ adding: true, draft: '' }); },
        adding: !!ui.adding, addN: players.length + 1, draft: ui.draft || '',
        setDraft: function (e) { ui.draft = e.target.value; },
        draftKey: function (e) { if (e.key === 'Enter') { e.preventDefault(); commit(); } },
        draftDone: leave,
        hasFriends: friends.length > 0 && players.length < 4,
        friends: friends.map(function (f) { return { name: f, add: function () { addPlayer(f); ctx.set({}); } }; }),
        holeN: n,
        shapeNote: unknown ? 'Par set as you play' : n === 9 ? (par ? 'Par ' + par : '') : ui.play === 'all' ? (par ? 'Out ' + sum(c.par.slice(0, 9)) + ' · In ' + sum(c.par.slice(9)) : '') : ui.play === 'front' ? 'Holes 1 to 9' : 'Holes 10 to 18',
        shape: c.par.map(function (p, i) {
          var on = i >= from && i < to;
          // A hole with no par yet is a low grey mark.
          if (!p) return { h: 4, c: on ? '#48484C' : '#2A2A2D', label: n === 9 || [0, 8, 9, 17].indexOf(i) >= 0 ? i + 1 : '' };
          return { h: { 3: 10, 4: 18, 5: 26, 6: 26 }[p] || 18, c: on ? (S.GREEN[p] || S.GREEN[4]) : '#2A2A2D', label: n === 9 || [0, 8, 9, 17].indexOf(i) >= 0 ? i + 1 : '' };     // nine holes have room for every number
        }),
        hasLast: !!lastHere,
        last: lastHere && (function (r) {
          var t = L.totals(r, L.meIndex(r));
          return { date: L.fmtDate(r.date), href: '#/summary/' + r.id, who: st.me.name, score: t.strokes, vs: t.over == null ? '' : L.vsPar(t.over), strip: S.strip(r) };
        })(lastHere),
        start: function () {
          addPlayer(ui.adding ? ui.draft : '');
          ui.adding = false;
          var id = L.newId();
          ctx.update(function (s) {
            s.rounds.push({
              id: id, date: S.today(), courseId: c.id, play: ui.play, hole: onTen ? 9 : from, done: false,
              course: { name: c.name, par: c.par.slice(), si: c.si ? c.si.slice() : null, tee: { name: tee.name, dot: tee.dot, m: tee.m ? tee.m.slice() : null, rating: tee.rating, slope: tee.slope } },
              players: players.map(function (p) {
                var out = { name: p.name, me: !!p.me, s: c.par.map(function () { return null; }) };
                if (stb) out.hcp = p.hcp != null && p.hcp !== '' ? hcpOf(p.hcp) : (p.me && (p.hcp == null) ? myHcp : null);
                return out;
              })
            });
            var made = s.rounds[s.rounds.length - 1];
            if (onTen) made.start = 9;
            if (open) made.openCard = true;
            if (stb) {
              made.fmt = 'stableford';
              made.players.forEach(function (p) { if (!p.me && p.hcp != null) s.hcps[p.name] = p.hcp; });
            }
            s.settings.fmt = ui.fmt;
            s.current = id;
            // The people in this round go to the front of the remembered names, so regular partners are never the ones dropped.
            var playing = players.filter(function (p) { return !p.me; }).map(function (p) { return p.name; });
            s.friends = playing.concat(s.friends.filter(function (name) { return playing.indexOf(name) < 0; }));
            s.friends = s.friends.slice(0, 12);
            Object.keys(s.hcps).forEach(function (name) { if (s.friends.indexOf(name) < 0) delete s.hcps[name]; });
          });
          P.app.tap();
          ctx.go('#/round', true);
          ctx.done('play');
        }
      };
    }
  };

  // ---- Hole entry ----
  function facts(st, r, h) {
    var out = [], c = r.course;
    if (c.par[h] && !r.openCard) out.push({ t: 'Par ' + c.par[h], c: '#EAEAEA' });
    if (c.tee && c.tee.m && c.tee.m[h]) out.push({ t: S.dist(c.tee.m[h], st.settings.units) + ' ' + S.unit(st.settings.units), c: '#EAEAEA' });
    if (c.si && c.si[h]) out.push({ t: 'Index ' + c.si[h], c: '#A0A0A3' });
    return out;
  }
  // Take a round away, and forget the names of players who are in no other round.
  function removeRound(st, id) {
    st.rounds = st.rounds.filter(function (x) { return x.id !== id; });
    if (st.current === id) st.current = null;
    st.gone = (st.gone || []).concat(id).slice(-500);
    st.friends = st.friends.filter(function (name) {
      return st.rounds.some(function (r) { return r.players.some(function (p) { return p.name === name; }); });
    });
    Object.keys(st.hcps).forEach(function (name) { if (st.friends.indexOf(name) < 0) delete st.hcps[name]; });
  }
  P.removeRound = removeRound;
  function shotsWord(n) { return n > 0 ? ' \u00b7 ' + n + (n === 1 ? ' shot' : ' shots') : n < 0 ? ' \u00b7 gives one' : ''; }
  function everyoneDone(r) { return r.players.every(function (_, i) { return L.isComplete(r, i); }); }
  function finish(st, r) {
    r.done = true;
    if (st.current === r.id) st.current = null;
    // Played at a course with no card: once every hole has its par, that is the course's card, sent on like one typed in.
    var card = S.settleCard(st, r);
    if (card) P.lib.add(Object.assign({ for: card.id }, card));
    P.review(st);
  }

  P.views.round = {
    tpl: 'Main',
    vals: function (ctx) {
      var st = ctx.state, ui = ctx.ui, r = S.roundFor(ctx);
      if (!r) return { redirect: '#/' };
      var holes = L.holesIn(r), order = L.playOrder(r), first = order[0], lastHole = order[order.length - 1];
      var h = holes.indexOf(r.hole) >= 0 ? r.hole : first;
      var sel = Math.min(ui.sel || 0, r.players.length - 1), par = r.course.par[h], COL = '#232326';
      var vsMode = st.settings.totals === 'vspar';
      var stb = r.fmt === 'stableford', sf = stb ? r.players.map(function (_, i) { return L.stableford(r, i); }) : null;

      function go(to) {
        ctx.ui.sel = 0; ctx.ui.menu = false; ctx.ui.more = false;
        ctx.update(function () { if (holes.indexOf(to) >= 0) r.hole = to; });
      }
      function pick(v) {
        var row = r.players[sel].s, clear = row[h] === v;
        ui.more = false;
        P.app.tick();
        ctx.update(function () {
          row[h] = clear ? null : v;
          if (!clear && st.settings.after === 'next') ui.sel = L.nextPlayer(r, h, sel);
        });
      }

      var SANS = "'Hanken Grotesk', system-ui, sans-serif", who = r.players.map(function (p) { return p.name; });
      var widest = function (size) { return Math.max.apply(null, who.map(function (n) { return S.textW(n, '600 ' + size + 'px ' + SANS); })); };
      var nameSize = widest(16) > 74 ? 14 : 16, nameW = Math.max(50, Math.min(78, Math.ceil(widest(nameSize)) + 8));
      var nines = [];
      for (var from = holes[0]; from <= holes[holes.length - 1]; from += 9) nines.push(holes.filter(function (i) { return i >= from && i < from + 9; }));
      // Started on the 10th: the back nine is played first, so it sits on top.
      if (nines.length === 2 && order[0] === 9) nines.reverse();
      var blocks = nines.map(function (idx, k) {
        var parSum = sum(idx.map(function (j) { return r.course.par[j]; }));
        return {
          sumLabel: stb ? 'Pts' : holes.length === 9 && r.course.par.length === 9 ? 'Tot' : (idx[0] === 0 ? 'Out' : 'In'),
          parSum: stb ? '' : parSum || '',
          heads: idx.map(function (j) {
            var cur = j === h;
            return { n: j + 1, label: 'Go to hole ' + (j + 1), fg: cur ? '#EAEAEA' : '#A0A0A3', bg: cur ? COL : 'transparent', go: function () { go(j); } };
          }),
          pars: idx.map(function (j) { return { v: r.course.par[j] || '', bg: j === h ? COL : 'transparent' }; }),
          rows: r.players.map(function (pl, i) {
            var total = 0, over = 0, any = false, on = i === sel;
            var cells = idx.map(function (j) {
              var v = pl.s[j], here = j === h && on;
              if (v != null) { total += v; over += v - (r.course.par[j] || v); any = true; }
              return {
                v: v == null ? (here ? '_' : '·') : v,
                color: v == null ? (here ? ctx.accent : '#5A5A5D') : S.paint(st, v, r.course.par[j]),
                cls: v == null ? '' : S.mark(st, v, r.course.par[j]),
                bg: j === h ? COL : 'transparent', j: j
              };
            });
            return {
              name: pl.name, cells: cells, sum: !any ? '' : stb ? sum(idx.map(function (j) { return sf[i].each[j]; })) : (vsMode && parSum ? L.vsPar(over) : total),
              selected: on ? 'true' : 'false', label: 'Score ' + pl.name,
              bg: on ? '#1F1F22' : 'transparent', weight: on ? 600 : 400, nameColor: on ? ctx.accent : '#EAEAEA',
              // Tapping a hole's cell goes to that hole for this player; tapping the name just picks the player.
              select: function (e) {
                var c = e && e.target && e.target.closest ? e.target.closest('[data-h]') : null, j = c ? Number(c.getAttribute('data-h')) : h;
                if (j === h || holes.indexOf(j) < 0) return ctx.set({ sel: i });
                ctx.ui.menu = false; ctx.ui.more = false; ctx.ui.sel = i;
                ctx.update(function () { r.hole = j; });
              }
            };
          })
        };
      });

      var current = r.players[sel].s[h], base = par || 4;
      // Every score from an ace to four over sits in one row, par in the middle and lit first. It swipes sideways,
      // and opens on the score already given (or par), so the common scores are always under the thumb.
      function key(v, word, aria, onPick, on) {
        var col = par ? S.paint(st, v, par) : '#EAEAEA';
        return {
          n: v, word: word, on: on ? 'true' : 'false', mid: v === base && !word.match(/^Pick|^More/) ? 'true' : 'false', aria: aria,
          color: col, tint: col + '22', cls: S.mark(st, v, par), pick: onPick
        };
      }
      var dial = [], v, top = base + 4;
      for (v = 1; v <= top; v++) (function (v) {
        var word = !par ? '' : stb ? pts(L.points(v, par, sf[sel].shots[h])) : L.wordFor(v, par);
        dial.push(key(v, word, v + (word ? ', ' + word : ''), function () { pick(v); }, current === v));
      })(v);
      // In Stableford nobody counts past the score that earns nothing: picking up records exactly that score.
      var wipe = par ? par + 2 + (stb ? sf[sel].shots[h] : 0) : null;
      if (stb && wipe != null && wipe > top) dial.push(key(wipe, 'Pick up', 'Pick up, no points', function () { pick(wipe); }, current === wipe));
      var past = current != null && current > top && !(stb && current === wipe);
      dial.push(Object.assign(key(past ? current : top + 1, past ? 'Add one' : 'More', 'One more stroke', function () {
        var row = r.players[sel].s;
        P.app.tick();
        ctx.update(function () { row[h] = Math.min(30, Math.max(top, row[h] || 0) + 1); });
      }, past), past ? {} : { n: '+', color: '#A0A0A3', tint: '#A0A0A322', cls: '' }));
      var focus = current == null ? base : current;
      // Keep the lit score in the middle of the row whenever the screen is drawn.
      setTimeout(function () {
        var row = document.querySelector('.v-Main .dial');
        if (!row) return;
        var keysEl = row.querySelectorAll('.key'), k = null;
        for (var i = 0; i < keysEl.length; i++) if (dial[i] && dial[i].n === focus) { k = keysEl[i]; break; }
        if (k) row.scrollLeft = k.offsetLeft - (row.clientWidth - k.offsetWidth) / 2;
      }, 0);
      var t = L.totals(r, sel), at = order.indexOf(h);
      if (ui.shown !== h + ':' + sel) {
        ui.shown = h + ':' + sel;
        setTimeout(function () {
          var rows = document.querySelectorAll('.v-Main .row[data-cur="true"]'), row = rows[rows.length > 1 && (h >= 9) !== (order[0] === 9) ? 1 : 0];
          if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
        }, 0);
      }

      return {
        title: 'Hole ' + (h + 1),
        tableCls: st.settings.scores === 'classic' ? 'cl' : '',
        head: r.course.name + (r.course.tee && r.course.tee.name ? ' · ' + r.course.tee.name + ' tees' : ''),
        holeNo: h + 1, holeTitle: 'Hole ' + (h + 1), facts: facts(st, r, h),
        // A course played before it had a card: this hole's par is one tap, and can be put right the same way.
        hasParPick: !!r.openCard, parAsk: par ? '#EAEAEA' : ctx.accent,
        parPick: [3, 4, 5].map(function (v) {
          var on = par === v;
          return {
            v: v, on: on ? 'true' : 'false', aria: 'Par ' + v, fg: on ? '#171719' : '#EAEAEA', bg: on ? '#EAEAEA' : 'transparent', ring: on ? '#EAEAEA' : '#5A5A5D',
            pick: function () { P.app.tick(); ctx.update(function () { r.course.par[h] = v; }); }
          };
        }),
        nines: blocks, dial: dial,
        // Names get the room they need, up to a point: past that they are set a little smaller, then cut.
        nameW: nameW, nameSize: nameSize,
        pickLabel: r.players[sel].name + ' on hole ' + (h + 1) + (stb ? shotsWord(sf[sel].shots[h]) : ''),
        pickTotal: !t.thru ? 'Not started' : (stb ? pts(sf[sel].points) : t.over == null ? t.strokes : L.vsPar(t.over, 'Level')) + ' thru ' + t.thru,
        menuOpen: !!ui.menu, toggleMenu: function () { ctx.set({ menu: !ui.menu }); },
        share: function () { ctx.set({ menu: false }); P.shareCard(st, r); },
        atStart: at === 0, prevLabel: 'Hole ' + (at === 0 ? h + 1 : order[at - 1] + 1), prevColor: at === 0 ? 'transparent' : '#A0A0A3',
        isLast: h === lastHole, notLast: h !== lastHole, nextLabel: h === lastHole ? '' : 'Hole ' + (order[at + 1] + 1),
        prev: function () { if (at > 0) go(order[at - 1]); }, next: function () { if (h !== lastHole) go(order[at + 1]); },
        playing: st.current === r.id,
        finishLabel: r.done ? 'Done' : 'Finish round',
        finish: function () {
          // A finished round opened to correct a score just goes back to its summary.
          if (r.done) return ctx.back('#/summary/' + r.id);
          if (!everyoneDone(r)) return ctx.go('#/end');
          P.app.ok();
          ctx.update(function (s) { finish(s, r); });
          ctx.go('#/summary/' + r.id, true);
        }
      };
    }
  };

  // ---- End the round (a pop-up over the hole) ----
  P.views.end = {
    tpl: 'EndRound',
    vals: function (ctx) {
      var st = ctx.state, r = S.current(st);
      if (!r) return { redirect: '#/' };
      var holes = L.holesIn(r), h = r.hole == null ? holes[0] : r.hole, played = L.holesPlayed(r), partial = !L.isComplete(r);
      return {
        title: 'End the round', holeNo: h + 1, facts: facts(st, r, h),
        sub: r.course.name + ' · ' + played + ' of ' + holes.length + ' holes',
        strip: S.strip(r), cols: Math.min(4, r.players.length),
        players: r.players.map(function (p, i) {
          var t = L.totals(r, i);
          if (r.fmt === 'stableford') return { name: p.name, total: t.thru ? L.stableford(r, i).points : S.DASH, vs: t.thru ? 'pts' : '', vsC: '#A0A0A3' };
          return { name: p.name, total: t.thru ? t.strokes : S.DASH, vs: t.thru && t.over != null ? L.vsPar(t.over) : '', vsC: t.over < 0 ? '#6AA8F0' : t.over === 0 ? '#4DBB7F' : '#A0A0A3' };
        }),
        partial: partial && played > 0,
        saveLabel: played === 0 ? 'Nothing to save' : partial ? 'Save ' + played + (played === 1 ? ' hole' : ' holes') : 'Save round',
        save: function () {
          if (!played) return;
          P.app.ok();
          ctx.update(function (s) { finish(s, r); });
          ctx.go('#/summary/' + r.id, true);
          ctx.done('round');
        },
        // Held until the fill is full (data-hold), like deleting a saved round.
        discardLabel: 'Hold to discard',
        discard: function () {
          ctx.update(function (s) { removeRound(s, r.id); });
          ctx.go('#/', true);
          ctx.done('round');
        }
      };
    }
  };

  // The old every-player Card screen: its scores now live on the round's summary (one player at a time) and,
  // while playing, on the hole screen. An old address still lands somewhere sensible.
  P.views.card = {
    tpl: 'Summary',
    vals: function (ctx) {
      var r = S.roundFor(ctx);
      return { redirect: !r ? '#/' : r.done ? '#/summary/' + r.id : '#/round' };
    }
  };

  // How the round went against par, hole by hole in the order played: a line, with a dot per hole in its colour.
  function runChart(r, me) {
    var s = r.players[me].s, par = r.course.par, order = L.playOrder(r).filter(function (h) { return s[h] != null && par[h]; });
    if (order.length < 3) return { hasRun: false };
    var run = 0, pts = order.map(function (h) { run += s[h] - par[h]; return { h: h, run: run }; });
    var runs = pts.map(function (p) { return p.run; }), hi = Math.max(0, Math.max.apply(null, runs)) + 1, lo = Math.min(0, Math.min.apply(null, runs)) - 1;
    // Over par climbs: the line ends at the final score against par.
    function y(v) { return ((hi - v) / (hi - lo) * 100); }
    function x(i) { return pts.length === 1 ? 50 : i / (pts.length - 1) * 100; }
    var mid = pts[Math.floor((pts.length - 1) / 2)];
    return {
      hasRun: true, zeroTop: y(0).toFixed(2), runEnd: L.vsPar(run),
      runPath: 'M' + pts.map(function (p, i) { return x(i).toFixed(2) + ' ' + y(p.run).toFixed(2); }).join(' L'),
      runDots: pts.map(function (p, i) { return { x: x(i).toFixed(2), y: y(p.run).toFixed(2), c: L.colorFor(s[p.h], par[p.h]) }; }),
      runFirst: 'Hole ' + (pts[0].h + 1), runMid: 'Hole ' + (mid.h + 1), runLast: 'Hole ' + (pts[pts.length - 1].h + 1),
      runLabel: 'Against par through the round, finishing ' + L.vsPar(run)
    };
  }

  P.runChart = runChart;

  // ---- Round summary: one player's card at a time (yours first); a group round names everyone above it ----
  P.views.summary = {
    tpl: 'Summary',
    vals: function (ctx) {
      var st = ctx.state, r = S.roundFor(ctx);
      if (!r) return { redirect: '#/' };
      var mine0 = L.meIndex(r), me = ctx.ui.who != null && r.players[ctx.ui.who] ? ctx.ui.who : mine0, mine = r.players[me].s, par = r.course.par, holes = L.holesIn(r);
      var front = holes.filter(function (i) { return i < 9; }), back = holes.filter(function (i) { return i >= 9; });
      var two = front.length > 0 && back.length > 0, a = two ? front : holes, t = L.totals(r, me), totalPar = L.parOf(r);
      // A single nine has the width to itself, so it also keeps a running count against par, hole by hole.
      var run = 0, running = !two && holes.every(function (h) { return par[h]; });
      function half(idx) {
        return idx.map(function (h) {
          var v = mine[h];
          if (v != null && par[h]) run += v - par[h];
          var col = v == null ? '#5A5A5D' : S.paint(st, v, par[h]);
          return { n: h + 1, par: par[h] || '', s: v == null ? '·' : v, color: col, cls: v == null ? '' : S.mark(st, v, par[h]),
            // In colour, each score sits on a soft tile of its own colour; classic marks stand on their own.
            bg: v == null || st.settings.scores === 'classic' || !par[h] ? 'transparent' : col + '24',
            run: v == null ? '' : L.vsPar(run) };
        });
      }
      function strokes(idx) { var got = idx.filter(function (h) { return mine[h] != null; }); return got.length ? sum(got.map(function (h) { return mine[h]; })) : ''; }
      function parSum(idx) { return sum(idx.map(function (h) { return par[h]; })) || ''; }
      return Object.assign({
        title: r.course.name,
        tableCls: st.settings.scores === 'classic' ? 'cl' : '',
        share: function () { ctx.set({ menu: false }); P.shareCard(st, r); },
        menuOpen: !!ctx.ui.menu, toggleMenu: function () { ctx.set({ menu: !ctx.ui.menu }); },
        editHref: '#/round/' + r.id,
        // Held until the fill is full (data-hold), so a slip of the thumb never deletes a round.
        remove: function () {
          ctx.update(function (s) { removeRound(s, r.id); });
          ctx.back('#/rounds');
        },
        // A group round: everyone's score in a row, tap a name to see their card.
        group: r.players.length > 1, solo: r.players.length === 1,
        who: r.players.map(function (p, i) {
          var tt = L.totals(r, i), on = i === me;
          return {
            name: p.name, score: r.fmt === 'stableford' ? (L.stableford(r, i).points || 0) + ' pts' : tt.thru ? tt.strokes : S.DASH,
            on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent',
            pick: function () { ctx.set({ who: i, menu: false }); }
          };
        }),
        course: r.course.name,
        line1: r.players[me].name + ' · ' + (r.fmt === 'stableford' ? pts(L.stableford(r, me).points) + ' · ' : '') + t.strokes + (t.over == null ? '' : ' (' + L.vsPar(t.over) + ')'),
        line2: L.fmtDate(r.date, 'long') + (totalPar ? ' · Par ' + totalPar : ''),
        two: two, halfCols: two ? 'minmax(0, 1fr) 1px minmax(0, 1fr)' : 'minmax(0, 1fr)',
        running: running, rowCols: running ? '0.8fr 0.8fr 1fr 1.1fr' : '1fr 1fr 1.15fr', runTotal: t.over == null ? '' : L.vsPar(t.over),
        front: half(a), back: two ? half(back) : [],
        outLabel: two || a[0] === 0 && par.length === 18 ? 'Out' : (a[0] >= 9 ? 'In' : 'Total'),
        out: strokes(a), in: strokes(back), outPar: parSum(a), inPar: parSum(back),
      }, runChart(r, me));
    }
  };

  // ---- keep the screen on while scoring ----
  var lock = null, asking = false, wanted = false;
  P.awake = function (on) {
    on = !!on;
    if (P.app.on) { if (on !== wanted) P.app.send({ type: 'awake', on: on }); wanted = on; return; }
    wanted = on;
    if (!navigator.wakeLock) return;
    if (on && !lock && !asking) {
      asking = true;
      navigator.wakeLock.request('screen').then(function (l) {
        asking = false; lock = l;
        l.addEventListener('release', function () { if (lock === l) lock = null; });
        if (!wanted) { l.release().catch(function () {}); lock = null; }
      }).catch(function () { asking = false; });
    }
    if (!on && lock) { lock.release().catch(function () {}); lock = null; }
  };
})();
