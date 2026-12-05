// The other three tabs: Rounds, Handicap and Courses (with a course's own page and typing one in).
(function () {
  'use strict';
  var L = window.L, P = window.P, S = P.S;

  function sum(list) { return list.reduce(function (t, v) { return t + (v || 0); }, 0); }
  function full(r) { return L.isComplete(r) && L.holesIn(r).length === 18; }

  // ---- Rounds: a year at a time, grouped by month ----
  P.views.rounds = {
    tab: 'rounds', tpl: 'Rounds',
    vals: function (ctx) {
      var st = ctx.state, done = st.rounds.filter(function (r) { return r.done; });
      var years = [];
      done.forEach(function (r) { var y = r.date.slice(0, 4); if (years.indexOf(y) < 0) years.push(y); });
      years.sort().reverse();
      var year = ctx.ui.year && years.indexOf(ctx.ui.year) >= 0 ? ctx.ui.year : years[0];
      var list = done.filter(function (r) { return r.date.slice(0, 4) === year; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
      var scores = list.filter(full).map(L.myScore), best = scores.length ? Math.min.apply(null, scores) : null;
      var months = [];
      list.forEach(function (r) {
        var name = L.MONTHS[Number(r.date.slice(5, 7)) - 1], m = months[months.length - 1];
        if (!m || m.name !== name) months.push(m = { name: name, list: [] });
        m.list.push(r);
      });
      var facts = [{ dot: '', t: list.length + (list.length === 1 ? ' round' : ' rounds') }];
      if (scores.length) {
        facts.push({ dot: ' · ', t: 'average ' + L.average(scores).toFixed(1) });
        facts.push({ dot: ' · ', t: 'best ' + best });
      }
      return {
        title: 'Rounds',
        empty: !done.length, any: done.length > 0,
        // Before the first round: this year and month as they will look, with the first line an invitation.
        thisYear: String(new Date().getFullYear()), thisMonth: L.MONTHS[new Date().getMonth()],
        ghosts: [1, 0.8, 0.6, 0.4, 0.25],          // lines for rounds to come, fading down the page
        years: years.map(function (y) {
          var on = y === year;
          return { label: y, on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent', pick: function () { ctx.set({ year: y }); window.scrollTo(0, 0); } };
        }),
        facts: done.length ? facts : [{ dot: '', t: 'No rounds yet' }],
        months: months.map(function (m) {
          var ms = m.list.filter(full).map(L.myScore);
          return {
            name: m.name,
            note: m.list.length + (m.list.length === 1 ? ' round' : ' rounds') + (ms.length ? ' · avg ' + L.average(ms).toFixed(1) : ''),
            rounds: m.list.map(function (r) {
              var t = L.totals(r, L.meIndex(r)), isFull = full(r);
              return {
                href: '#/summary/' + r.id, date: L.fmtDate(r.date), course: r.course.name,
                tag: isFull ? '' : ' ' + t.thru + ' holes',
                gross: t.strokes, toPar: t.over == null ? '' : L.vsPar(t.over),
                weight: isFull && t.strokes === best ? 600 : 400,
                aria: r.course.name + ', ' + L.fmtDate(r.date, 'long') + ', ' + t.strokes
              };
            })
          };
        })
      };
    }
  };

  // ---- Handicap ----
  function monthOf(iso) { return L.MONTHS[Number(iso.slice(5, 7)) - 1]; }

  // How a round on the handicap reads: a nine says so, and two nines that count together show both.
  function hcpRound(x) {
    var a = x.with, r = x.round;
    if (a) return {
      name: a.course.name === r.course.name ? r.course.name : a.course.name + ' + ' + r.course.name,
      date: L.fmtDate(a.date) + ' & ' + L.fmtDate(r.date), score: x.score + ', two nines', strip: S.strip(a).concat(S.strip(r))
    };
    return { name: r.course.name, date: L.fmtDate(r.date), score: x.nine ? x.score + ' for 9' : String(x.score), strip: S.strip(r) };
  }

  P.views.handicap = {
    tab: 'handicap',
    tpl: function (ctx) { return S.hcp(ctx.state).fromRounds ? 'Handicap' : 'HandicapEmpty'; },
    vals: function (ctx) {
      var st = ctx.state, h = S.hcp(st);

      if (!h.fromRounds) {
        // Fewer than three rounds: show the way there.
        var all = [];
        // Every hole so far: both nines of a pair, and a nine still waiting for its partner.
        h.last.map(function (x) { return x.round; }).concat(h.last.map(function (x) { return x.with; }), [h.held]).forEach(function (r) {
          if (r) all.push(L.counts(r, L.meIndex(r)));
        });
        var tot = all.reduce(function (t, c) { return { under: t.under + c.under, par: t.par + c.par, bogey: t.bogey + c.bogey, worse: t.worse + c.worse }; }, { under: 0, par: 0, bogey: 0, worse: 0 });
        var n = h.played, NEXT = ['Play your first round', 'Play your next round', 'One more to go'];
        return {
          title: 'Handicap', toGo: h.toGo, played: n, hasStats: n > 0,
          sub: h.index != null ? 'Until then you play off ' + L.fmtHcp(h.index) : h.held ? 'Your nine counts once you play another' : 'Then your handicap shows here',
          ring0: n > 0 ? '#4DBB7F' : '#2E2E31', ring1: n > 1 ? '#4DBB7F' : '#2E2E31', ring2: '#2E2E31',
          rows: [0, 1, 2].map(function (i) {
            var row = { n: i + 1, isPlayed: i < n, isNext: i === n, isBlank: i > n };
            if (i < n) {
              var x = h.last[i], w = hcpRound(x);
              row.name = w.name; row.date = x.with ? w.date + ' · two nines' : L.fmtDate(x.round.date, 'mid') + (x.nine ? ' · 9 holes' : ''); row.score = x.score;
              row.href = '#/summary/' + x.round.id;
              row.strip = w.strip.map(function (c) { return { c: c }; });
            }
            if (i === n) row.label = NEXT[i];
            return row;
          }),
          counts: [['Birdies', tot.under, '#6AA8F0'], ['Pars', tot.par, '#4DBB7F'], ['Bogeys', tot.bogey, '#E9B949'], ['Worse', tot.worse, '#EF8A4C']].map(function (c) {
            return { label: c[0], n: c[1], c: c[2] };
          })
        };
      }

      var month = S.today().slice(0, 8) + '01', before = L.indexBefore(st.rounds, st.me.hcp, month);
      var trend = 'From your last ' + h.last.length + ' rounds', trendColor = '#A0A0A3';
      if (before != null && before !== h.index) {
        var d = L.round1(h.index - before);
        trend = (d < 0 ? 'Down ' : 'Up ') + Math.abs(d).toFixed(1) + ' since ' + L.MONTHS[(Number(month.slice(5, 7)) + 10) % 12];
        trendColor = d < 0 ? '#4DBB7F' : '#E9B949';
      }
      var keep = {}, diffs = h.last.map(function (x) { return x.diff; });
      h.counting.forEach(function (x) { keep[x.round.id] = true; });
      // The chart runs from a little under the best differential to the worst, 96px tall.
      var top = Math.max.apply(null, diffs.concat([h.index + 2])), low = Math.min(0, h.index, Math.min.apply(null, diffs));
      var scale = 96 / Math.max(1, top - low);
      var maxCount = Math.max.apply(null, h.counting.map(function (x) { return Math.abs(x.diff); }).concat([1]));
      var line = Math.max(0, Math.round((h.index - low) * scale));
      return {
        title: 'Handicap',
        index: L.fmtHcp(h.index), trend: trend, trendColor: trendColor,
        chartTitle: 'Last ' + h.last.length + ' rounds',
        chartLabel: 'Differentials for your last ' + h.last.length + ' rounds, oldest to newest. The best ' + h.counting.length + ' count towards ' + L.fmtHcp(h.index) + '.',
        lineBottom: line, labelBottom: line + 3,
        bars: h.last.map(function (x) { return { h: Math.max(3, Math.round((x.diff - low) * scale)), color: keep[x.round.id] ? '#EAEAEA' : '#45454A' }; }),
        firstMonth: monthOf(h.last[0].round.date), lastMonth: monthOf(h.last[h.last.length - 1].round.date),
        countTitle: h.counting.length === 1 ? 'Your best round' : 'Your best ' + h.counting.length,
        counting: h.counting.map(function (x, k) {
          var w = hcpRound(x);
          return {
            rank: k + 1, href: '#/summary/' + x.round.id, course: w.name, date: w.date, score: w.score,
            diff: x.diff.toFixed(1), w: Math.max(7, Math.round(Math.abs(x.diff) / maxCount * 100)), bar: k === 0 ? '#4DBB7F' : '#EAEAEA',
            aria: (k + 1) + ', ' + w.name + ', ' + w.date + ', shot ' + w.score + ', differential ' + x.diff.toFixed(1)
          };
        })
      };
    }
  };

  // ---- Courses ----
  P.views.courses = {
    tab: 'courses', tpl: 'Courses',
    vals: function (ctx) {
      var st = ctx.state, q = ctx.ui.q || '';
      if (!ctx.ui.asked) { ctx.ui.asked = true; P.lib.locate(true); P.lib.fetch(q); }
      var rows = S.courseRows(st, q), located = !!P.lib.here();
      function row(x) {
        var c = x.c, p = x.played;
        return {
          name: c.name, href: S.hasCard(c) ? '#/course/' + c.id : S.playHref(c), shape: S.shape(c.par),
          note: !S.hasCard(c) ? 'No card yet' : S.courseLine(c).split(' · ')[0] + ' · ' + (p ? p.n + (p.n === 1 ? ' round' : ' rounds') : c.par.length + ' holes'),
          best: p && p.best != null ? p.best : '', km: x.km != null ? L.kmLabel(x.km) + ' km' : ''
        };
      }
      var played = rows.filter(function (x) { return x.played; }), rest = rows.filter(function (x) { return !x.played; }).slice(0, 30);
      return {
        title: 'Courses', q: q, setQ: S.search(ctx), locate: function () { P.lib.locate(false); },
        hasPlayed: played.length > 0, played: played.map(row),
        hasNearby: rest.length > 0, nearby: rest.map(row),
        unreached: !rows.length && P.lib.failed(), again: P.lib.again,
        none: !rows.length && P.lib.loaded(q) ? (q.trim() ? 'No course by that name. Add it?' : 'No courses near you yet. Search by name, or add yours.') : '',
        nearTitle: located ? 'Nearby' : (q.trim() ? 'Found' : 'Courses'), nearRight: located ? 'Away' : ''
      };
    }
  };

  // ---- One course ----
  P.views.course = {
    tab: 'courses', tpl: 'CourseDetail',
    vals: function (ctx) {
      var st = ctx.state, c = st.courses[ctx.args[0]];
      if (!c) return { redirect: '#/courses' };
      if (!S.hasCard(c)) return { redirect: S.playHref(c) };
      if (ctx.ui.tee == null || !c.tees[ctx.ui.tee]) ctx.ui.tee = S.defaultTee(c, st.settings.tee);
      var n = c.par.length, tee = c.tees[ctx.ui.tee];
      var units = st.settings.units, par = sum(c.par), length = S.total(tee.m, 0, n, units), bits = [];
      if (par) bits.push('Par ' + par);
      if (length) bits.push(L.fmtInt(length) + ' ' + S.unit(units));
      bits.push(c.tees.length > 1 ? n + ' holes' : tee.name ? tee.name + ' tees' : n + ' holes');
      var mine = S.roundsAt(st, c.id), scores = mine.map(L.myScore);
      var lastHere = st.rounds.filter(function (r) { return r.done && r.courseId === c.id; }).pop();
      // Eighteen holes sit in two halves side by side. A nine has the width to itself, so it also shows each
      // hole's stroke index, where the card has them.
      var halves = [], withSi = n === 9 && !!c.si && c.si.some(Boolean);
      for (var from = 0; from < n; from += 9) {
        var rows = [], len = 0, hasLen = !!tee.m;
        for (var j = from; j < from + 9; j++) {
          rows.push({ n: j + 1, par: c.par[j] || '', si: withSi ? c.si[j] || '' : '', hasSi: withSi, len: tee.m && tee.m[j] ? S.dist(tee.m[j], units) : '' });
          if (tee.m && tee.m[j]) len += S.dist(tee.m[j], units); else hasLen = false;
        }
        halves.push({ divider: from > 0, rows: rows, hasSi: withSi, label: n === 9 ? 'Total' : (from === 0 ? 'Out' : 'In'), par: sum(c.par.slice(from, from + 9)) || '', len: hasLen ? L.fmtInt(len) : '' });
      }
      return {
        title: c.name, name: c.name, line: bits.join(' · '), playHref: '#/new/' + c.id,
        hasRecord: mine.length > 0, rounds: mine.length, best: scores.length ? Math.min.apply(null, scores) : S.DASH, avg: S.num(L.average(scores)),
        halves: halves, halfCols: n === 18 ? 'minmax(0, 1fr) 1px minmax(0, 1fr)' : 'minmax(0, 1fr)', unit: tee.m ? S.unit(units) : '',
        rowCols: withSi ? '0.8fr 0.7fr 0.9fr 1.2fr' : n === 9 ? '1fr 0.8fr 1.2fr' : '0.9fr 0.8fr 1.3fr',
        hasLast: !!lastHere,
        last: lastHere && (function (r) {
          var t = L.totals(r, L.meIndex(r));
          return { date: L.fmtDate(r.date), href: '#/summary/' + r.id, who: st.me.name, score: t.strokes, vs: t.over == null ? '' : L.vsPar(t.over), strip: S.strip(r) };
        })(lastHere),
        hasTees: c.tees.length > 1,
        tees: c.tees.map(function (t, i) {
          var on = i === ctx.ui.tee;
          return { label: t.name || 'Tee ' + (i + 1), dot: t.dot, on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent', pick: function () { ctx.set({ tee: i }); } };
        }),
        rated: S.rated(tee),
        editLabel: c.mine && !c.lib ? 'Edit course' : 'Edit the card', editHref: '#/edit/' + c.id,
        // A library course's card can be corrected from a photo of a newer card, without typing each hole.
        canScan: !!(c.lib || !c.mine), scanHref: '#/scan/fix/' + c.id
      };
    }
  };

  // ---- Typing a course in (and changing one of your own) ----
  var BAR = { 3: 6, 4: 10, 5: 14 };
  function entry(editing) {
    return {
      tpl: 'EnterPars',
      vals: function (ctx) {
        // '#/add/for/<id>' is typing the card for a course the library has by name only.
        var st = ctx.state, ui = ctx.ui, old = editing ? st.courses[ctx.args[0]] : null;
        var base = !editing && ctx.args[0] === 'for' ? st.courses[ctx.args[1]] : null;
        var lib = !!(old && (old.lib || !old.mine));          // a library course, as against one this player added
        if (editing && (!old || !S.hasCard(old))) return { redirect: '#/courses' };
        if (!editing && ctx.args[0] === 'for' && (!base || S.hasCard(base))) return { redirect: base ? '#/new/' + base.id : '#/play' };
        // '#/add/scanned/<hole>' corrects a card that was just scanned, before it is saved: the numbers come
        // from the scan, for the tee being looked at, and Done hands them back to the check screen.
        var scan = !editing && ctx.args[0] === 'scanned' ? S.scan : null;
        if (!editing && ctx.args[0] === 'scanned' && !scan) return { redirect: '#/scan' };
        var yards = st.settings.units === 'yd';
        if (!ui.pars) {
          var blank = function (v) { return Array.from({ length: 18 }, function () { return v; }); };
          var from0 = scan ? scan.course : old;
          var text = function (list, show) { return list.map(function (v) { return v == null ? '' : String(show ? show(v) : v); }).concat(blank('')).slice(0, 18); };
          ui.name = scan ? (scan.base ? scan.base.name : scan.course.name) : old ? old.name : base ? base.name : (ctx.args[0] || '');
          ui.count = from0 ? from0.par.length : 18;
          ui.pars = from0 ? from0.par.concat(blank(4)).slice(0, 18) : blank(4);
          ui.idx = from0 && from0.si ? text(from0.si) : blank('');
          // Each tee's lengths, rating and slope as typed. `ui.len` is the tee being looked at.
          ui.tees = (from0 ? from0.tees : [{}]).map(function (t) {
            return {
              name: t.name || '', dot: t.dot || '#EAEAEA', was: t.m || null,
              len: t.m ? text(t.m, function (v) { return S.dist(v, st.settings.units); }) : blank(''),
              rating: t.rating == null ? '' : String(t.rating), slope: t.slope == null ? '' : String(t.slope)
            };
          });
          ui.tk = scan ? Math.min(scan.tee || 0, ui.tees.length - 1) : 0;
          ui.len = ui.tees[ui.tk].len;
          ui.sel = scan ? Math.max(0, Math.min(ui.count - 1, Number(ctx.args[1]) || 0)) : 0;
          ui.touched = {};
        }
        var count = ui.count, sel = Math.min(ui.sel, count - 1);
        var total = 0, done = 0, i;
        for (i = 0; i < count; i++) { total += ui.pars[i]; if (ui.idx[i] !== '' && ui.len[i] !== '') done++; }
        function hole(j) {
          var p = ui.pars[j], on = j === sel, complete = ui.idx[j] !== '' && ui.len[j] !== '';
          return {
            n: j + 1, par: p, bar: BAR[p], color: S.GREEN[p], on: on ? 'true' : 'false', bg: on ? '#2A2A2E' : 'transparent',
            numColor: on ? '#EAEAEA' : (complete ? '#A0A0A3' : '#5A5A5D'),
            aria: 'Hole ' + (j + 1) + ', par ' + p + (complete ? '' : ', details missing'),
            select: function () { ctx.set({ sel: j }); }
          };
        }
        var nines = [];
        for (var from = 0; from < count; from += 9) { var hs = []; for (var k = from; k < from + 9; k++) hs.push(hole(k)); nines.push({ holes: hs }); }
        var name = (ui.name || '').trim(), ok = name.length >= 2;

        function save() {
          var typed = function (t, was) {
            return Object.assign({}, was || {}, {
              name: t.name, dot: t.dot,
              m: t.len.slice(0, count).map(function (v, i) {
                var kept = t.was && t.was[i];
                if (kept && String(S.dist(kept, st.settings.units)) === String(v)) return kept;
                v = Number(v);
                return v ? (yards ? L.fromYards(v) : v) : 0;
              }),
              rating: Number(String(t.rating).replace(',', '.')) || null, slope: Number(t.slope) || null
            });
          };
          if (scan) {
            // Back to the check screen with the corrected numbers; the holes that were changed are no longer in doubt.
            var c = scan.course, k = scan.tee || 0, teeName = (c.tees[k].name || 'Tee ' + (k + 1)).toLowerCase();
            var fixed = L.cleanCourse({ name: c.name || 'x x', par: ui.pars.slice(0, count), si: ui.idx.slice(0, count).map(Number), tees: c.tees.map(function (t, i) { return i === k ? typed(ui.tees[ui.tk], t) : t; }) });
            if (fixed.error) return;
            if (count !== c.par.length) fixed.course.tees.forEach(function (t, i) { if (i !== k) t.m = null; });
            scan.course = Object.assign({}, fixed.course, { name: c.name });
            scan.unsure = scan.unsure.filter(function (flag) {
              var bits = /^(.*) (\d{1,2}|out|in|total)$/.exec(flag);
              if (!bits) return false;
              var what = bits[1].toLowerCase(), hole = Number(bits[2]) - 1;
              if (isNaN(hole)) return !Object.keys(ui.touched).some(function (h) { return bits[2] === 'total' || (bits[2] === 'in') === (Number(h) >= 9); });
              return !(ui.touched[hole] && (what === 'par' || what === 'index' || what === teeName));
            });
            // A repeated stroke index is flagged on both holes; mending one mends the other.
            var seen = {};
            (scan.course.si || []).forEach(function (v) { if (v != null) seen[v] = (seen[v] || 0) + 1; });
            scan.unsure = scan.unsure.filter(function (flag) {
              var hit = /^index (\d{1,2})$/.exec(flag), v = hit && scan.course.si ? scan.course.si[Number(hit[1]) - 1] : null;
              return !(hit && v != null && seen[v] === 1);
            });
            return ctx.back('#/scan/check');
          }
          if (!ok) return;
          var out = L.cleanCourse({
            name: name, par: ui.pars.slice(0, count), si: ui.idx.slice(0, count).map(Number),
            tees: ui.tees.map(function (t) { return typed(t); })
          });
          if (out.error) return;
          var course = out.course;
          course.id = old ? old.id : base ? base.id : L.newId();
          course.mine = true;
          var kept = base || old;
          if (base || lib) { course.name = kept.name; course.lib = true; }  // a library course keeps its name
          if (kept && kept.lat != null) { course.lat = kept.lat; course.lng = kept.lng; }
          ctx.update(function (s) { s.courses[course.id] = course; });
          // A new course, the first card for a library course, or a correction to a card: all are sent on.
          P.lib.add(Object.assign(base ? { for: base.id } : old ? { fix: old.id } : {}, course));
          // A corrected card steps back to the course page it was opened from; a new course goes on to a round.
          if (old) ctx.back('#/course/' + course.id); else ctx.go('#/new/' + course.id, true);
        }
        function edit(key, value) { ui[key][sel] = value; ui.touched[sel] = true; ctx.set({}); }
        return {
          title: 'Add a course', heading: scan ? 'Fix the card' : old ? (lib ? 'Edit the card' : 'Edit course') : base ? 'Add the card' : 'Add a course',
          nameLocked: !!base || !!scan || lib, saveLabel: scan ? 'Done' : 'Save',
          // A new course, a card for one, or a library course's card can be scanned in place of typing.
          hasSwitch: (!old || lib) && !scan,
          scanHref: '#/scan' + (old ? '/fix/' + old.id : base ? '/for/' + base.id : name ? '/named/' + encodeURIComponent(name) : ''),
          hasSizes: !scan,
          hasNotice: !scan, notice: old ? 'Saved on your phone. Other players see the change once it\u2019s confirmed.' : base ? 'Saved on your phone, and sent on for other players.' : 'Saved on your phone. Other players see it once it\u2019s confirmed.',
          hasTees: ui.tees.length > 1 && !scan,
          tees: ui.tees.map(function (t, i) {
            var on = i === ui.tk;
            return { label: t.name || 'Tee ' + (i + 1), dot: t.dot, on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent', pick: function () { ui.len = ui.tees[i].len; ctx.set({ tk: i }); } };
          }),
          teeTitle: ui.tees[ui.tk].name ? ui.tees[ui.tk].name + ' tees' : 'Tee',
          selRating: ui.tees[ui.tk].rating, selSlope: ui.tees[ui.tk].slope,
          setRating: function (e) { ui.tees[ui.tk].rating = e.target.value.replace(/[^0-9.,]/g, '').slice(0, 4); ctx.set({}); },
          setSlope: function (e) { ui.tees[ui.tk].slope = e.target.value.replace(/[^0-9]/g, '').slice(0, 3); ctx.set({}); },
          name: ui.name || '', setName: function (e) { ui.name = e.target.value; ctx.set({}); },
          save: save, saveOff: !ok && !scan, saveOpacity: ok || scan ? 1 : 0.4,
          total: total, count: count, doneCount: done, nines: nines,
          selTitle: 'Hole ' + (sel + 1), selIdx: ui.idx[sel], selLen: ui.len[sel], lenLabel: yards ? 'Yards' : 'Metres',
          setIdx: function (e) { edit('idx', e.target.value.replace(/[^0-9]/g, '')); },
          setLen: function (e) { edit('len', e.target.value.replace(/[^0-9]/g, '')); },
          parOptions: [3, 4, 5].map(function (v) {
            var on = ui.pars[sel] === v;
            return { v: v, on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent', pick: function () { edit('pars', v); } };
          }),
          prev: function () { ctx.set({ sel: Math.max(0, sel - 1) }); },
          next: function () { ctx.set({ sel: Math.min(count - 1, sel + 1) }); },
          prevColor: sel === 0 ? '#4A4A4D' : '#EAEAEA', nextColor: sel === count - 1 ? '#4A4A4D' : '#EAEAEA',
          sizes: [18, 9].map(function (n) {
            var on = n === count;
            return { label: n + ' holes', on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent', pick: function () { ctx.set({ count: n, sel: Math.min(ui.sel, n - 1) }); } };
          })
        };
      }
    };
  }
  P.views.add = entry(false);
  P.views.edit = entry(true);
})();
