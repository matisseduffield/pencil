// Home. Three faces: a round in progress, between rounds, and before the first round.
(function () {
  'use strict';
  var L = window.L, P = window.P, S = P.S;

  function byPar(rounds) {
    return L.byPar(rounds).map(function (x, i) {
      var over = x.avg == null ? null : L.round1(x.avg - x.par);
      return {
        label: 'Par ' + x.par + 's', avg: S.num(x.avg),
        over: over == null ? '' : (over >= 0 ? '+' : '−') + Math.abs(over).toFixed(1),
        color: over != null && over >= 0.5 ? '#E9B949' : '#4DBB7F',
        rule: i ? '1px solid #3A3A3D' : '0'
      };
    });
  }

  // 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th ... 18th.
  function ordinal(n) {
    var t = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    return n + t;
  }
  function lastRound(done) {
    var r = done[done.length - 1];
    if (!r) return null;
    var t = L.totals(r, L.meIndex(r)), full = L.isComplete(r) && L.holesIn(r).length === 18;
    return {
      href: '#/summary/' + r.id, course: r.course.name, score: t.strokes,
      // A nine, or a round stopped part way, says so, as it does in Rounds.
      date: L.fmtDate(r.date, 'wshort') + (full ? '' : ' · ' + t.thru + ' holes'), vs: t.over == null ? '' : L.vsPar(t.over), strip: S.strip(r)
    };
  }

  // Courses for the first-day screen: nearest first when the phone knows where it is.
  function firstCourses(st, ctx) {
    var list = S.courseRows(st, '').slice(0, 4).map(function (x) { return x.c; }), located = !!P.lib.here();
    var rows = list.map(function (c) {
      var d = P.lib.km(c);
      return { c: c, name: c.name, note: S.courseLine(c), km: d == null ? '' : L.kmLabel(d) + ' km', href: S.playHref(c), shape: S.shape(c.par) };
    });
    var near = null;
    if (located && rows.length && rows[0].km && S.hasCard(rows[0].c)) {
      var c = rows[0].c, tee = c.tees[S.defaultTee(c, st.settings.tee)] || {};
      var bits = ['Par ' + c.par[0]];
      if (tee.m && tee.m[0]) bits.push(S.dist(tee.m[0], st.settings.units) + ' ' + S.unit(st.settings.units));
      if (c.si && c.si[0]) bits.push('Index ' + c.si[0]);
      near = {
        km: rows[0].km.replace(' km', ''), name: c.name, href: rows[0].href, line: bits.join(' · '),
        shape: c.par.map(function (p, i) { return { h: { 3: 10, 4: 17, 5: 24, 6: 24 }[p] || 17, c: i === 0 ? '#EAEAEA' : S.GREEN[p] || S.GREEN[4] }; })
      };
      rows = rows.slice(1, 3);
    } else rows = rows.slice(0, 3);
    return {
      hasNearest: !!near, near: near, hasList: rows.length > 0, nearby: rows,
      listTitle: near ? 'Also near you' : 'Courses', located: located, canLocate: !located && !!navigator.geolocation,
      locate: function () { P.lib.locate(false); }
    };
  }

  // Home before the first round is measured once it is drawn: while it is taller than the phone, the third
  // course, the card's second nine, the card and then the second course are taken away, in that order.
  function fitHome() {
    var frame = window.requestAnimationFrame || function (f) { return setTimeout(f, 0); };
    frame(function () {
      var el = document.querySelector('.v-HomeEmpty'), root = document.documentElement;
      if (!el) return;
      var steps = ['fit1', 'fit2', 'fit3', 'fit4'];
      steps.forEach(function (c) { el.classList.remove(c); });
      for (var i = 0; i < steps.length && root.scrollHeight > window.innerHeight + 1; i++) el.classList.add(steps[i]);
    });
  }
  window.addEventListener('resize', function () { if (document.querySelector('.v-HomeEmpty')) fitHome(); });

  P.views.home = {
    tab: 'home',
    tpl: function (ctx) {
      if (S.current(ctx.state)) return 'Home';
      return ctx.state.rounds.some(function (r) { return r.done; }) ? 'HomeIdle' : 'HomeEmpty';
    },
    vals: function (ctx) {
      var st = ctx.state, mine = L.myRounds(st.rounds), now = S.current(st), h = S.hcp(st);
      // Scores and the form chart come from full 18-hole rounds, so a nine's 38 never sits beside an 80. The
      // handicap counts nines too, as the World Handicap System does. The last round and the averages by par
      // take in shorter rounds as well.
      var done = S.doneRounds(st), scores = mine.map(L.myScore), ten = mine.slice(-10), lately = done.slice(-10);
      var v = {
        title: 'Home',
        today: L.fmtDate(S.today(), 'day'),
        hcp: h.index == null ? S.DASH : L.fmtHcp(h.index),
        best: scores.length ? Math.min.apply(null, scores) : S.DASH,
        avg: S.num(L.average(scores)),
        hasByPar: lately.length > 0, byPar: byPar(lately),
        byParNote: lately.length === 1 ? 'Last round' : 'Last ' + lately.length + ' rounds',
        hasLast: done.length > 0, last: lastRound(done)
      };

      if (now) {
        var holes = L.holesIn(now), at = Math.min(now.hole == null ? holes[0] : now.hole, holes[holes.length - 1]);
        v.now = {
          course: now.course.name,
          // Of the holes being played: a front nine is "of 9". A back nine starts at 10, so it has no "of".
          // A round started on the 10th says how far round it is instead: hole 9 is "your 18th", not halfway.
          where: 'Hole ' + (at + 1) + (now.start === 9 && holes.length === 18 ? ' \u00b7 your ' + ordinal(L.playOrder(now).indexOf(at) + 1) : holes[0] === 0 ? ' of ' + holes.length : ''),
          label: 'Resume round at ' + now.course.name + ', hole ' + (at + 1),
          players: now.players.map(function (p, i) {
            var t = L.totals(now, i);
            if (now.fmt === 'stableford') return p.name + ' ' + (t.thru ? L.stableford(now, i).points : S.DASH);
            return p.name + ' ' + (t.thru ? (t.over == null ? t.strokes : L.vsPar(t.over)) : S.DASH);
          }),
          strip: S.strip(now)
        };
        return v;
      }

      if (!done.length) {
        if (!ctx.ui.asked) { ctx.ui.asked = true; P.lib.locate(true); P.lib.fetch(''); }
        v.hello = 'Hi ' + st.me.name;
        // The card itself, with nothing on it yet.
        v.blank = [[1, 2, 3, 4, 5, 6, 7, 8, 9], [10, 11, 12, 13, 14, 15, 16, 17, 18]];
        v.who = st.me.name;
        fitHome();
        return Object.assign(v, firstCourses(st, ctx));
      }

      // Between rounds: the handicap leads.
      var month = S.today().slice(0, 8) + '01', before = L.indexBefore(st.rounds, st.me.hcp, month);
      var monthName = L.MONTHS[(Number(month.slice(5, 7)) + 10) % 12];
      v.hcpColor = h.index == null ? '#3A3A3D' : '#EAEAEA';
      if (h.index == null) {
        // Nines count too (two of them make a round until there is a handicap), so no "of 18 holes" here.
        v.trend = h.toGo === 1 ? 'Ready after 1 more round' : 'Ready after ' + h.toGo + ' more rounds';
        v.trendColor = '#A0A0A3';
      } else if (before != null && h.fromRounds && before !== h.index) {
        var d = L.round1(h.index - before);
        v.trend = (d < 0 ? 'Down ' : 'Up ') + Math.abs(d).toFixed(1) + ' since ' + monthName;
        v.trendColor = d < 0 ? '#4DBB7F' : '#E9B949';
      } else {
        v.trend = h.fromRounds ? 'From your last ' + h.last.length + ' rounds' : 'Your starting handicap';
        v.trendColor = '#A0A0A3';
      }
      v.hcpLabel = 'Unofficial handicap ' + v.hcp + '. ' + v.trend;

      var form = ten.map(L.myScore), best = form.length ? Math.min.apply(null, form) : 0, low = best - 4;
      var span = Math.max(8, Math.max.apply(null, form.concat([low])) - low);
      v.hasForm = form.length > 0; v.hasAvg = form.length > 1;
      v.formTitle = form.length === 1 ? 'Your rounds' : 'Last ' + form.length + ' rounds';
      v.avg = S.num(L.average(form));
      v.formLabel = 'Your last ' + form.length + ' scores, oldest to newest: ' + form.join(', ') + '. Opens all rounds.';
      v.form = form.map(function (s, i) {
        var latest = i === form.length - 1;
        return { score: s, h: Math.round((s - low) / span * 108), color: latest ? '#EAEAEA' : (s === best && form.length > 1 ? '#4DBB7F' : '#45454A'), label: latest ? '#EAEAEA' : '#8D8F96', o: 'transparent', op: 1 };
      });
      // Fewer than ten rounds: the rest of the chart is boxes waiting for them, fading as they go.
      for (var g = 0; v.form.length < 10; g++) v.form.push({ score: '', h: 34, color: 'transparent', label: 'transparent', o: '#48484C', op: Math.max(0.25, 1 - g * 0.12) });
      return v;
    }
  };
})();
