// Home. Three faces: a round in progress, between rounds, and before the first round.
(function () {
  'use strict';
  var L = window.L, P = window.P, S = P.S;

  // 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th ... 18th.
  function ordinal(n) {
    var t = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    return n + t;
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
      // handicap counts nines too, as the World Handicap System does. 
      var done = S.doneRounds(st), scores = mine.map(L.myScore), ten = mine.slice(-10), lately = done.slice(-10);
      var v = {
        title: 'Home',
        today: L.fmtDate(S.today(), 'day'),
        hcp: h.index == null ? S.DASH : L.fmtHcp(h.index),
        best: scores.length ? Math.min.apply(null, scores) : S.DASH,
        avg: S.num(L.average(scores))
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

      // The handicap's path over the rounds that made it, or, before there is one, the rounds still to go.
      var path = h.last.map(function (r) { return r.indexAfter; }).filter(function (x) { return x != null; }).slice(-20);
      v.hasSpark = h.fromRounds && path.length > 1;
      if (v.hasSpark) {
        var lo = Math.min.apply(null, path), hi = Math.max.apply(null, path), rng = Math.max(hi - lo, 1);
        var pts = path.map(function (x, i) { return [(i / (path.length - 1) * 100).toFixed(2), (4 + (x - lo) / rng * 24).toFixed(2)]; });
        v.spark = 'M' + pts.map(function (p) { return p.join(' '); }).join(' L');
        v.sparkArea = v.spark + ' L100 32 L0 32 Z';
        var fell = path[path.length - 1] <= path[0];
        v.sparkColor = fell ? '#4DBB7F' : '#E9B949';
        v.sparkFill = fell ? 'rgba(77,187,127,.10)' : 'rgba(233,185,73,.10)';
      }
      v.hasSteps = h.index == null && h.toGo > 0;
      v.steps = [0, 1, 2].map(function (i) { return i < 3 - h.toGo ? '#EAEAEA' : '#333336'; });

      // The last ten 18-hole rounds, oldest first, as a line across ten places; each point opens its round.
      // A lower score sits higher. Places still to fill are small dots along the bottom.
      var form = ten.map(L.myScore), best = form.length ? Math.min.apply(null, form) : 0;
      // At least twenty shots top to bottom, so a few shots' difference doesn't look like a cliff.
      var lo = Math.min.apply(null, form.concat([best])), hi = Math.max.apply(null, form.concat([best])), pad = Math.max(3, (20 - (hi - lo)) / 2);
      lo -= pad; hi += pad;
      function px(i) { return (i / 9 * 100).toFixed(2); }
      function py(sc) { return form.length < 2 ? 50 : ((sc - lo) / (hi - lo) * 100); }
      v.formTitle = form.length < 2 ? 'Your rounds' : 'Last ' + form.length + ' rounds';
      v.formLabel = form.length ? 'Your last ' + form.length + ' scores, oldest to newest: ' + form.join(', ') : 'No full rounds yet';
      v.form = ten.map(function (r, i) {
        var sc = form[i], latest = i === form.length - 1, top = sc === best && form.length > 1;
        return {
          score: sc, x: px(i), y: py(sc).toFixed(2), href: '#/summary/' + r.id, aria: r.course.name + ', ' + L.fmtDate(r.date, 'wshort') + ', ' + sc,
          d: latest ? 12 : 9, fs: latest ? 15 : 12, lab: py(sc) > 70 ? 'below' : 'above',
          color: latest ? '#EAEAEA' : top ? '#4DBB7F' : '#6E6E72', label: latest ? '#EAEAEA' : top ? '#4DBB7F' : '#8D8F96'
        };
      });
      // A smooth curve through the points (Catmull-Rom, drawn as cubic Béziers).
      var P2 = v.form.map(function (f) { return [Number(f.x), Number(f.y)]; });
      v.line = form.length > 1 ? 'M' + P2[0].join(' ') + P2.slice(1).map(function (p, k) {
        var a = P2[k - 1] || P2[k], b = P2[k], c = p, d = P2[k + 2] || p;
        var c1 = [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6], c2 = [c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6];
        return ' C' + c1.map(function (n) { return n.toFixed(2); }).join(' ') + ' ' + c2.map(function (n) { return n.toFixed(2); }).join(' ') + ' ' + c.join(' ');
      }).join('') : '';
      v.area = form.length > 1 ? v.line + ' L' + v.form[v.form.length - 1].x + ' 100 L0 100 Z' : '';
      v.slots = [];
      // Places still to fill sit level with the latest score, as rings waiting for a round.
      var slotY = form.length ? py(form[form.length - 1]).toFixed(2) : 50;
      for (var g = form.length; g < 10; g++) v.slots.push({ x: px(g), y: slotY, op: Math.max(0.3, 1 - (g - form.length) * 0.1) });
      v.hasAvgLine = form.length > 1;
      v.avg = S.num(L.average(form));
      v.avgTop = form.length > 1 ? py(L.average(form)).toFixed(2) : 0;

      var year = S.today().slice(0, 4);
      v.stats = [
        { v: scores.length ? Math.min.apply(null, scores) : S.DASH, label: 'Best' },
        { v: S.num(L.average(form)), label: 'Average' },
        { v: done.filter(function (r) { return r.date.slice(0, 4) === year; }).length, label: 'Rounds in ' + year }
      ].map(function (x, i) { x.rule = i ? '1px solid #3A3A3D' : '0'; return x; });

      return v;
    }
  };
})();
