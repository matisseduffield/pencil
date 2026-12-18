// First launch, Settings, About and What's new.
(function () {
  'use strict';
  var L = window.L, P = window.P, S = P.S;
  var VERSION = '1.0.0';

  // ---- A store review, once Pencil is in real use ----
  // Asked for in the phone app only, just after a round is finished: from the third
  // round of nine holes or more, played on two days or more. It comes once the
  // summary has been up a moment, never over anything else, and at most once in four
  // months (the app keeps to that too; the stores add their own limits). It is the
  // store's own sheet, with nothing offered for a review.
  P.review = function (st) {
    if (!P.app.on) return;
    var done = st.rounds.filter(function (r) { return r.done && L.holesPlayed(r) >= 9; }), days = {};
    done.forEach(function (r) { days[r.date] = true; });
    if (done.length < 3 || Object.keys(days).length < 2) return;
    var asked = 0;
    try { asked = +localStorage.getItem('pencil.reviewAsked') || 0; } catch (e) {}
    if (Date.now() - asked < 120 * 864e5) return;
    setTimeout(function () {
      if (document.hidden || location.hash.indexOf('#/summary/') !== 0) return;
      try { localStorage.setItem('pencil.reviewAsked', String(Date.now())); } catch (e) {}
      P.app.send({ type: 'review' });
    }, 2500);
  };

  // ---- Welcome: one question a screen ----
  // A new golfer goes from the first screen straight to the questions and on to Home, where the course
  // nearest them is waiting. Signing in is offered on the first screen for someone coming back to Pencil,
  // and to everyone else once they have a finished round to keep (firstLook in 50-account.js).
  P.views.welcome = {
    tpl: 'Welcome',
    vals: function (ctx) {
      if (ctx.state.me && ctx.ui.step == null) return { redirect: '#/' };
      // #/welcome/name: straight to the first question (back from the sign-in screen, or past it).
      if (ctx.ui.step == null && ctx.args[0] === 'name') ctx.ui.step = 1;
      var ui = ctx.ui, step = ui.step || 0, name = (ui.name || '').trim(), hcp = ui.hcp || '';
      var start = L.parseHcp(hcp);
      function finish() {
        ctx.update(function (st) {
          st.me = { name: name || 'Me', hcp: start };
          st.seen = VERSION;
        });
        ctx.go('#/', true);
      }
      // Step 3 asks about courses nearby. It is skipped where the phone has no location, or has already allowed it.
      var canPlace = !!navigator.geolocation && !(P.app.info && P.app.info.location);
      function to(s) {
        if (s === 3 && !canPlace) s = 4;
        if (s >= 4) return finish();
        ctx.set({ step: s });
      }
      function next() {
        if (step === 1 && !name) return;
        // The one place Pencil asks without being on a list of courses: the phone shows its own prompt now.
        if (step === 3) P.lib.locate(false);
        to(step + 1);
      }
      var canSignIn = !!P.account && !P.account.signedIn();
      return {
        title: 'Welcome',
        scene: step,
        isIntro: step === 0, isName: step === 1, isHcp: step === 2, isPlace: step === 3,
        signInVis: step === 0 && canSignIn ? 'visible' : 'hidden',
        signIn: function () { ctx.go('#/signin/first'); },
        name: ui.name || '', hcp: hcp,
        setName: function (e) { ui.name = e.target.value; ctx.set({}); },
        setHcp: function (e) { ui.hcp = e.target.value.replace(/,/g, '.').replace(/[^0-9.+]/g, '').replace(/(?!^)\+/g, '').slice(0, 5); ctx.set({}); },
        onKey: function (e) { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); next(); } },
        backVis: step > 0 ? 'visible' : 'hidden',
        dotsVis: step >= 1 ? 'visible' : 'hidden',
        stepLabel: 'Question ' + Math.max(1, step) + ' of ' + (canPlace ? 3 : 2),
        dots: (canPlace ? [1, 2, 3] : [1, 2]).map(function (i) { return { w: i === step ? 22 : 8, c: i <= step ? '#EAEAEA' : '#3A3A3D' }; }),
        nextLabel: step === 0 ? 'Get started' : step === 3 ? 'Use my location' : 'Next',
        nextOff: step === 1 && !name, nextOpacity: step === 1 && !name ? 0.4 : 1,
        back: function () { ctx.set({ step: Math.max(0, step - 1) }); },
        notNow: finish,
        next: next,
        skip: function () { ui.hcp = ''; start = null; to(3); }
      };
    }
  };

  // ---- Settings: every row is one line of underlined choices ----
  var SAMPLE = [3, 4, 5, 6];
  var GROUPS = [
    { name: 'Scorecard', rows: [
      { key: 'totals', label: 'Totals', options: [['strokes', 'Strokes'], ['vspar', 'Vs par']] }
    ] },
    { name: 'Rounds', rows: [
      { key: 'tee', label: 'Tees', options: [[0, 'Back', '#5B8DEF'], [1, 'Middle', '#EAEAEA'], [2, 'Front', '#E5604D']] },
      { key: 'length', label: 'Length', options: [['all', '18'], ['front', 'Front 9'], ['back', 'Back 9']] },
      { key: 'units', label: 'Distances', options: [['m', 'Metres'], ['yd', 'Yards']] }
    ] },
    { name: 'While playing', rows: [
      { key: 'screen', label: 'Screen', options: [['on', 'Stay on'], ['auto', 'Auto-lock']] },
      { key: 'after', label: 'After a score', options: [['next', 'Next player'], ['stay', 'Stay']] }
    ] }
  ];

  // What a backup holds, in a line: "Sam \u00b7 23 rounds, last 15 Nov".
  function found(state) {
    var n = state.rounds.filter(function (r) { return r.done; }).length, last = state.rounds.map(function (r) { return r.date; }).sort().pop();
    return (state.me ? state.me.name + ' \u00b7 ' : '') + n + (n === 1 ? ' round' : ' rounds') + (last ? ', last ' + L.fmtDate(last) : '') + '. It replaces everything on this phone.';
  }

  // Every finished round as a spreadsheet file, one row a player.
  function exportAll(st) {
    var rows = [['Date', 'Course', 'Tee', 'Player', 'Total', 'Points'].concat(Array.from({ length: 18 }, function (_, i) { return 'H' + (i + 1); }))];
    st.rounds.filter(function (r) { return r.done; }).forEach(function (r) {
      r.players.forEach(function (p, i) {
        rows.push([r.date, r.course.name, (r.course.tee && r.course.tee.name) || '', p.name, L.totals(r, i).strokes, r.fmt === 'stableford' ? L.stableford(r, i).points : '']
          .concat(Array.from({ length: 18 }, function (_, h) { return p.s[h] == null ? '' : p.s[h]; })));
      });
    });
    var csv = rows.map(function (r) { return r.map(function (c) { c = String(c); return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(','); }).join('\n');
    P.share.file('pencil-rounds.csv', 'text/csv', csv);
  }

  // Everything on this phone as one file, to keep somewhere safe or move to another phone.
  function backup(st) {
    P.share.file('pencil-backup-' + S.today() + '.json', 'application/json', JSON.stringify({ app: 'pencil', made: S.today(), state: st }));
  }

  P.views.settings = {
    tpl: 'Settings',
    vals: function (ctx) {
      var set = ctx.state.settings;
      function choose(key, value) { ctx.update(function (st) { st.settings[key] = value; }); }
      var acc = P.account ? P.account.row() : { label: 'Sign in', sub: '', href: '#/signin', on: false };
      return {
        title: 'Settings',
        account: Object.assign({ off: !acc.on }, acc),
        styles: [['colour', 'Colour'], ['classic', 'Classic']].map(function (o, i) {
          var on = set.scores === o[0], classic = o[0] === 'classic';
          return {
            label: o[1], divider: i > 0, on: on ? 'true' : 'false', opacity: on ? 1 : 0.42, line: on ? '#EAEAEA' : 'transparent',
            sample: SAMPLE.map(function (v) { return { v: v, color: classic ? '#EAEAEA' : L.colorFor(v, 4), cls: classic ? L.markFor(v, 4) : '' }; }),
            pick: function () { choose('scores', o[0]); }
          };
        }),
        groups: GROUPS.map(function (g) {
          return { name: g.name, rows: g.rows.map(function (r) {
            return { label: r.label, options: r.options.map(function (o) {
              var on = set[r.key] === o[0];
              return {
                label: o[1], dot: o[2] || 'transparent', dotSize: o[2] ? 8 : 0, gap: o[2] ? 6 : 0,
                on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent',
                pick: function () { choose(r.key, o[0]); }
              };
            }) };
          }) };
        }),
        exportAll: function () { exportAll(ctx.state); },
        backup: function () { backup(ctx.state); },
        // Restore asks for the file first, says what is in it, and replaces what is here on a second tap.
        pickFile: function (e) {
          var file = e.target.files && e.target.files[0];
          e.target.value = '';
          if (!file || file.size > 8e6) { if (file) P.app.no(); return ctx.set({ found: null, bad: !!file }); }
          var reader = new FileReader();
          reader.onload = function () {
            var state = P.read(String(reader.result));
            if (!state) P.app.no();
            ctx.set({ found: state, bad: !state });
          };
          reader.readAsText(file);
        },
        restoreNote: ctx.ui.bad ? 'That isn\u2019t a Pencil backup.' : ctx.ui.found ? found(ctx.ui.found) : '',
        restoreColor: ctx.ui.bad ? '#EC6A6E' : '#A0A0A3',
        canRestore: !!ctx.ui.found,
        restore: function () { if (ctx.ui.found) P.restore(ctx.ui.found); },
        cancelRestore: function () { ctx.set({ found: null, bad: false }); },
        // Everything Pencil keeps is on this phone, so this is how to delete it all: rounds, names, courses, settings.
        eraseLabel: ctx.ui.sure ? 'Tap again to erase everything' : 'Erase', eraseColor: ctx.ui.sure ? '#EC6A6E' : '#A0A0A3',
        erase: function () {
          if (!ctx.ui.sure) return ctx.set({ sure: true });
          P.app.send({ type: 'forget' });
          try { localStorage.removeItem('pencil.watch'); } catch (e) { /* ignore */ }
          P.reset();
        }
      };
    }
  };

  P.views.about = {
    tpl: 'About',
    vals: function () {
      return {
        title: 'About', version: (P.app.info && P.app.info.version) || VERSION,
        // Rate stays grey until the app has a store page to send people to.
        rateOff: !P.storeUrl, rateOpacity: P.storeUrl ? 1 : 0.35,
        rate: function () { if (P.storeUrl) window.open(P.storeUrl, '_blank'); },
        share: function () { P.share.text('Pencil: golf scoring that looks like the card. https://icant.golf'); },
        feedback: function () { location.href = 'mailto:support@teloone.au?subject=' + encodeURIComponent('Pencil ' + ((P.app.info && P.app.info.version) || VERSION)); }
      };
    }
  };

  var WORDS = ['Birdie', 'Par', 'Bogey', 'Double', 'Other'], BARS = [30, 38, 26, 44, 34, 22, 40, 28, 36, 18, 32, 42, 24, 30];
  P.views.whatsnew = {
    tpl: 'WhatsNew',
    vals: function () {
      return {
        title: 'What’s new',
        keys: [3, 4, 5, 6, '+'].map(function (n, i) {
          var on = i === 1;
          return { n: n, w: WORDS[i], c: on ? '#4DBB7F' : '#EAEAEA', lc: on ? '#4DBB7F' : '#6E6E72', line: on ? '#4DBB7F' : '#2E2E31' };
        }),
        bars: BARS.map(function (h) { return { h: h, c: h < 30 ? '#4DBB7F' : '#45454A' }; }),
        // Three players' Stableford points, the leader marked.
        pts: [['Sam', 34], ['Jo', 36], ['Alex', 31]].map(function (x) { return { who: x[0], n: x[1], c: x[1] === 36 ? '#4DBB7F' : '#EAEAEA', line: x[1] === 36 ? '#4DBB7F' : '#3A3A3D' }; })
      };
    }
  };

  // ---- sharing ----
  // The phone apps show their own share sheet; a browser uses what it has.
  P.share = {
    text: function (text) {
      if (P.app.send({ type: 'share', text: text })) return;
      if (navigator.share) navigator.share({ text: text }).catch(function () {});
    },
    file: function (name, type, data) {
      var blob = data instanceof Blob ? data : new Blob([data], { type: type });
      // A phone app is always handed the file the same way: its name, its type, and its bytes as base64 text.
      if (P.app.on) {
        var reader = new FileReader();
        reader.onload = function () { P.app.send({ type: 'shareFile', name: name, mime: type, data: String(reader.result).split(',')[1] || '' }); };
        reader.readAsDataURL(blob);
        return;
      }
      var file = typeof File === 'function' ? new File([blob], name, { type: type }) : null;
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file] }).catch(function () {}); return; }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    }
  };
})();
