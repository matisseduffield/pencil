// The picture people share: one player's card, or everyone's, drawn on a dark page.
(function () {
  'use strict';
  var L = window.L, P = window.P, S = P.S;
  var W = 1080, H = 1600, PAD = 88;
  var SANS = "'Hanken Grotesk', system-ui, sans-serif", SERIF = "'Source Serif Lining', 'Source Serif 4', Georgia, serif";

  // Nothing on a page uses the lining face, so fetch it now; a share screen that is already open redraws.
  if (document.fonts && document.fonts.load) {
    Promise.all([document.fonts.load("400 48px 'Source Serif Lining'"), document.fonts.load("600 48px 'Source Serif Lining'")]).then(function () { P.render(); }, function () {});
  }

  function pen(g) {
    return {
      text: function (s, x, y, font, color, align) { g.font = font; g.fillStyle = color || '#EAEAEA'; g.textAlign = align || 'left'; g.fillText(String(s), x, y); },
      // A line that must stay inside `max`: set smaller until it fits, and cut short with an ellipsis if it still will not.
      fit: function (s, x, y, weight, size, family, max, color) {
        s = String(s);
        for (; size > 56; size -= 4) { g.font = weight + ' ' + size + 'px ' + family; if (g.measureText(s).width <= max) break; }
        g.font = weight + ' ' + size + 'px ' + family;
        if (g.measureText(s).width > max) {
          while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1).replace(/\s+$/, '');
          s += '…';
        }
        this.text(s, x, y, g.font, color);
      },
      rule: function (x1, y1, x2, y2) { g.strokeStyle = '#BDBDC0'; g.lineWidth = 2; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); },
      // The mark at the foot: a pin with an orange flag, then the name.
      brand: function () {
        var by = H - 72;
        g.fillStyle = '#ECECEE'; g.fillRect(PAD, by - 44, 6, 48);
        g.fillStyle = '#FF8C4A'; g.fillRect(PAD + 6, by - 44, 28, 20);
        this.text('Pencil', PAD + 52, by, '400 44px ' + SERIF);
      }
    };
  }
  function page() {
    var cv = document.createElement('canvas'), g = cv.getContext('2d');
    cv.width = W; cv.height = H;
    g.fillStyle = '#0F0F10'; g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic';
    return { cv: cv, g: g, p: pen(g) };
  }
  function halvesOf(r) {
    var holes = L.holesIn(r);
    return [holes.filter(function (i) { return i < 9; }), holes.filter(function (i) { return i >= 9; })].filter(function (x) { return x.length; });
  }

  // One player's card: the two nines side by side, then their birdies, pars and bogeys.
  function mine(r, who) {
    var o = page(), g = o.g, p = o.p, s = r.players[who].s, par = r.course.par, t = L.totals(r, who), c = L.counts(r, who), totalPar = L.parOf(r);
    p.fit(r.course.name, PAD, 172, '500', 92, SANS, W - PAD * 2);
    p.text(r.players[who].name + ' · ' + (r.fmt === 'stableford' ? S.pts(L.stableford(r, who).points) + ' · ' : '') + t.strokes + (t.over == null ? '' : ' (' + L.vsPar(t.over) + ')'), PAD, 252, '400 52px ' + SANS);
    p.text(L.fmtDate(r.date, 'long') + (totalPar ? ' · Par ' + totalPar : ''), PAD, 322, '400 44px ' + SANS, '#A0A0A3');
    var halves = halvesOf(r), top = 400, colW = (W - PAD * 2) / halves.length, rowH = 74, f = '400 48px ' + SERIF;
    // A single nine has the width to itself, so it also keeps a running count against par, as the summary does.
    var running = halves.length === 1 && halves[0].every(function (h) { return par[h]; }), run = 0;
    halves.forEach(function (idx, k) {
      var x = PAD + k * colW, strokes = 0, parSum = 0;
      var cHole = x + colW * (running ? 0.1 : 0.16), cPar = x + colW * (running ? 0.38 : 0.62), cScore = x + colW * (running ? 0.66 : 1) - 24, cRun = x + colW - 24;
      p.text('Hole', cHole, top + 58, f, '#EAEAEA', 'center');
      p.text('Par', cPar, top + 58, f, '#EAEAEA', 'right');
      p.text('Score', cScore, top + 58, f, '#EAEAEA', 'right');
      if (running) p.text('To par', cRun, top + 58, f, '#EAEAEA', 'right');
      p.rule(x, top + 88, x + colW, top + 88);
      idx.forEach(function (h, i) {
        var y = top + 88 + rowH * (i + 1) - 20, v = s[h];
        p.text(h + 1, cHole, y, f, '#EAEAEA', 'center');
        if (par[h]) p.text(par[h], cPar, y, f, '#EAEAEA', 'right');
        p.text(v == null ? '·' : v, cScore, y, f, v == null ? '#5A5A5D' : L.colorFor(v, par[h]), 'right');
        if (running && v != null) { run += v - par[h]; p.text(L.vsPar(run), cRun, y, f, '#A0A0A3', 'right'); }
        strokes += v || 0; parSum += par[h] || 0;
      });
      var bottom = top + 88 + rowH * 9 + 8;
      p.rule(x, bottom, x + colW, bottom);
      p.text(halves.length === 1 ? 'Total' : (idx[0] === 0 ? 'Out' : 'In'), cHole, bottom + 64, f, '#EAEAEA', 'center');
      if (parSum) p.text(parSum, cPar, bottom + 64, f, '#EAEAEA', 'right');
      p.text(strokes, cScore, bottom + 64, '600 48px ' + SERIF, '#EAEAEA', 'right');
      if (running && t.over != null) p.text(L.vsPar(t.over), cRun, bottom + 64, f, '#EAEAEA', 'right');
      if (k > 0) p.rule(x, top, x, bottom + 92);
    });
    var y = top + 88 + rowH * 9 + 8 + 92 + 96, x = PAD;
    [[c.under, 'birdie', 'birdies', '#6AA8F0'], [c.par, 'par', 'pars', '#4DBB7F'], [c.bogey, 'bogey', 'bogeys', '#E9B949'], [c.worse, 'double+', 'doubles+', '#EF8A4C']]
      .filter(function (q) { return q[0]; }).forEach(function (q, i) {
        g.font = '400 54px ' + SERIF;
        if (i) { p.text(' · ', x, y, g.font, '#EAEAEA'); x += g.measureText(' · ').width; }
        var word = q[0] + ' ' + (q[0] === 1 ? q[1] : q[2]);
        p.text(word, x, y, g.font, q[3]); x += g.measureText(word).width;
      });
    p.brand();
    return o.cv;
  }

  // Everyone's card: a row a hole, a column a player, laid out like the Scorecard screen.
  function group(r) {
    var o = page(), p = o.p, par = r.course.par, n = r.players.length, totalPar = L.parOf(r), halves = halvesOf(r), holes = L.holesIn(r);
    p.fit(r.course.name, PAD, 160, '500', 84, SANS, W - PAD * 2);
    p.text(L.fmtDate(r.date, 'long') + (totalPar ? ' · Par ' + totalPar : ''), PAD, 226, '400 42px ' + SANS, '#A0A0A3');
    var rows = holes.length + halves.length + (halves.length > 1 ? 1 : 0) + (totalPar ? 1 : 0) + (r.fmt === 'stableford' ? 1 : 0);
    var right = W - PAD, colW = Math.min(170, (W - PAD * 2 - 330) / n);
    function col(i) { return right - (n - 1 - i) * colW; }
    // Rows share the page: eighteen holes fill it at 58 a row or less, and a nine is set larger so it fills it
    // too, as long as the longest line on the left still clears the first player's column.
    var top = 280, rowH = Math.min(84, Math.floor((H - 210 - top - 70) / rows)), widest = 'Total · Par ' + (totalPar || '');
    for (; rowH > 40; rowH -= 2) { o.g.font = '600 ' + Math.round(rowH * 0.72) + 'px ' + SERIF; if (o.g.measureText(widest).width <= col(0) - colW - PAD) break; }
    var size = Math.round(rowH * 0.72), f = '400 ' + size + 'px ' + SERIF, bold = '600 ' + size + 'px ' + SERIF, y = top + 56;
    function sum(idx, s) { var got = idx.filter(function (h) { return s[h] != null; }); return got.length ? got.reduce(function (t, h) { return t + s[h]; }, 0) : ''; }
    function label(word, idx) { var q = idx.reduce(function (t, h) { return t + (par[h] || 0); }, 0); return word + (q ? ' · Par ' + q : ''); }
    function line(word, idx, font) {
      y += rowH;
      p.text(label(word, idx), PAD, y, f);
      r.players.forEach(function (pl, i) { p.text(sum(idx, pl.s), col(i), y, font, '#EAEAEA', 'right'); });
    }
    p.text('Hole', PAD, y, f);
    // One size for every name: the largest at which the longest fits, down to seven tenths of an eighteen-hole
    // card's size (a nine's larger rows don't make its names any roomier); past that they are cut.
    var px = size, room = colW - 16;
    for (; px > Math.min(size, 34) * 0.7; px -= 2) {
      o.g.font = '400 ' + px + 'px ' + SERIF;
      if (r.players.every(function (pl) { return o.g.measureText(pl.name).width <= room; })) break;
    }
    r.players.forEach(function (pl, i) {
      var name = pl.name;
      o.g.font = '400 ' + px + 'px ' + SERIF;
      if (o.g.measureText(name).width > room) {
        while (name.length > 1 && o.g.measureText(name + '…').width > room) name = name.slice(0, -1);
        name += '…';
      }
      p.text(name, col(i), y, '400 ' + px + 'px ' + SERIF, '#EAEAEA', 'right');
    });
    p.rule(PAD, y + 18, right, y + 18);
    y += 10;
    halves.forEach(function (idx, k) {
      idx.forEach(function (h) {
        y += rowH;
        p.text((h + 1) + (par[h] ? ' · Par ' + par[h] : ''), PAD, y, f);
        r.players.forEach(function (pl, i) {
          var v = pl.s[h];
          p.text(v == null ? '·' : v, col(i), y, f, v == null ? '#5A5A5D' : L.colorFor(v, par[h]), 'right');
        });
      });
      p.rule(PAD, y + 18, right, y + 18);
      y += 8;
      if (halves.length > 1) { line(idx[0] === 0 ? 'Out' : 'In', idx, bold); if (k === 0) { p.rule(PAD, y + 18, right, y + 18); y += 8; } }
    });
    line('Total', holes, bold);
    if (totalPar) {
      y += rowH;
      p.text('Vs par', PAD, y, f);
      r.players.forEach(function (pl, i) { var t = L.totals(r, i); p.text(t.thru && t.over != null ? L.vsPar(t.over) : '', col(i), y, f, '#EAEAEA', 'right'); });
    }
    if (r.fmt === 'stableford') {
      y += rowH;
      p.text('Points', PAD, y, bold);
      r.players.forEach(function (pl, i) { var x = L.stableford(r, i); p.text(x.thru ? x.points : '', col(i), y, bold, '#EAEAEA', 'right'); });
    }
    p.brand();
    return o.cv;
  }

  P.cardImage = function (r, mode) { return mode === 'group' ? group(r) : mine(r, L.meIndex(r)); };
  // Every share button in the app comes here: pick whose card, see it, then send it.
  P.shareCard = function (st, r) { P.go('#/share/' + r.id); };

  P.views.share = {
    tpl: 'Share',
    vals: function (ctx) {
      var r = S.round(ctx.state, ctx.args[0]);
      if (!r) return { redirect: '#/' };
      if (ctx.ui.mode == null) ctx.ui.mode = ctx.args[1] === 'group' ? 'group' : 'mine';   // '#/share/<id>/group' opens on everyone's card
      var hasGroup = r.players.length > 1, mode = hasGroup && ctx.ui.mode === 'group' ? 'group' : 'mine';
      var cv = P.cardImage(r, mode);
      return {
        title: 'Share', hasGroup: hasGroup, src: cv.toDataURL('image/png'),
        alt: mode === 'group' ? 'Everyone’s scorecard at ' + r.course.name : 'Your scorecard at ' + r.course.name,
        modes: [['mine', 'My card'], ['group', 'Everyone']].map(function (m) {
          var on = m[0] === mode;
          return { label: m[1], on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent', pick: function () { ctx.set({ mode: m[0] }); } };
        }),
        send: function () {
          cv.toBlob(function (blob) {
            P.share.file('pencil-' + r.course.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + r.date + '.png', 'image/png', blob);
          }, 'image/png');
        }
      };
    }
  };
})();
