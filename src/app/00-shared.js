// Things more than one screen needs: the tab bar, colours for a hole strip, the course library and location.
(function () {
  'use strict';
  var L = window.L, P = window.P;

  var GREEN = { 3: '#2F6B45', 4: '#3E9A61', 5: '#6FD08F', 6: '#6FD08F' };
  var EMPTY = '#333336';
  var DASH = '–';

  var TABS = [
    { id: 'home', label: 'Home', href: '#/', d1: 'M4 11l8-7 8 7', d2: 'M6 10v10h12V10' },
    { id: 'rounds', label: 'Rounds', href: '#/rounds', d1: 'M6 21V4', d2: 'M6 4h11l-2.5 4L17 12H6' },
    { plus: true },
    { id: 'handicap', label: 'Handicap', href: '#/handicap', d1: 'M4 17l5-5 4 3 7-8', d2: 'M15 7h5v5' },
    { id: 'courses', label: 'Courses', href: '#/courses', d1: 'M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10z', d2: 'M14 11a2 2 0 1 1-4 0 2 2 0 0 1 4 0z' }
  ];
  P.tabs = function (active) {
    return TABS.map(function (t) {
      if (t.plus) return { plus: true };
      var on = t.id === active;
      return { tab: true, label: t.label, href: t.href, d1: t.d1, d2: t.d2, current: on ? 'page' : 'false', color: on ? '#EAEAEA' : '#8D8F96' };
    });
  };

  var measure = null;
  var S = P.S = {
    DASH: DASH, EMPTY: EMPTY, GREEN: GREEN,

    today: function () { return L.isoDate(new Date()); },
    round: function (st, id) {
      for (var i = 0; i < st.rounds.length; i++) if (st.rounds[i].id === id) return st.rounds[i];
      return null;
    },
    current: function (st) { return st.current ? S.round(st, st.current) : null; },
    // The round an address means: its id if it gives one, else the one being played.
    roundFor: function (ctx) { return ctx.args[0] ? S.round(ctx.state, ctx.args[0]) : S.current(ctx.state); },
    hcp: function (st) { return L.handicap(st.rounds, st.me && st.me.hcp != null ? st.me.hcp : null); },
    // How wide a piece of text is, in CSS pixels, in a font given the way a canvas takes it ("500 16px Hanken Grotesk").
    textW: function (text, font) {
      try {
        measure = measure || document.createElement('canvas').getContext('2d');
        measure.font = font;
        return measure.measureText(String(text)).width;
      } catch (e) { return String(text).length * 9; }
    },
    // The size, between `min` and `max` pixels, at which every one of `texts` fits in `room` pixels.
    sizeFor: function (texts, room, max, min, face) {
      for (var size = max; size > min; size--) {
        if (texts.every(function (t) { return S.textW(t, size + 'px ' + face) <= room; })) return size;
      }
      return min;
    },
    num: function (v, places) { return v == null ? DASH : v.toFixed(places == null ? 1 : places); },

    // Bars for a course's pars: taller and lighter for longer holes.
    shape: function (par, heights, dim) {
      var h = heights || { 3: 6, 4: 10, 5: 14, 6: 14 };
      // No card yet: eighteen empty boxes of one height, a card waiting to be pencilled in.
      if (!par.length) return Array.from({ length: 18 }, function () { return { h: h[4], c: 'transparent', o: '#48484C' }; });
      return par.map(function (p, i) {
        return { h: h[p] || h[4], c: dim && dim(i) ? '#2A2A2D' : (GREEN[p] || GREEN[4]), o: 'transparent' };
      });
    },
    // One colour per hole in play for a player; holes without a score are grey.
    strip: function (round, p) {
      var s = round.players[p == null ? L.meIndex(round) : p].s, par = round.course.par;
      return L.holesIn(round).map(function (i) { return s[i] == null ? EMPTY : (par[i] ? L.colorFor(s[i], par[i]) : '#6E6E72'); });
    },
    paint: function (st, v, par) { return st.settings.scores === 'classic' ? '#EAEAEA' : L.colorFor(v, par); },
    mark: function (st, v, par) { return st.settings.scores === 'classic' ? L.markFor(v, par) : ''; },

    // A course can be in the library with a name and a place but no card yet.
    hasCard: function (c) { return c.par.length > 0; },
    // Where tapping a course goes when starting a round: straight in, or to typing its card first.
    playHref: function (c) { return c.par.length ? '#/new/' + c.id : '#/scan/for/' + c.id; },
    // A round at a course with no card yet: nothing is scanned or typed first, and each hole is given its par
    // as it is played (`round.openCard`; the hole screen offers 3, 4 and 5). What is learned is kept on the
    // course as `draft`, a par a hole with 0 where none is known, until every hole has one: then it is the card.
    openHref: function (c) { return '#/new/' + c.id + '/open'; },
    draftOf: function (c) { return c && !c.par.length && Array.isArray(c.draft) && (c.draft.length === 9 || c.draft.length === 18) ? c.draft : null; },
    // A round played that way has ended: its pars go into the course's draft, and a draft with every hole in it
    // becomes the course's card, here and (returned, for sending on) in the library. Null when there is no new card.
    settleCard: function (st, r) {
      var c = st.courses[r.courseId], got = L.learnCard(c, r);
      if (!got) return null;
      if (!got.card) { c.draft = got.draft; return null; }
      var card = got.card;
      card.id = c.id; card.name = c.name; card.mine = true; card.lib = true;
      st.courses[c.id] = card;
      return card;
    },
    courseLine: function (c) {
      if (!c.par.length) return 'No card yet';
      var par = c.par.reduce(function (t, p) { return t + p; }, 0);
      return (par ? 'Par ' + par + ' · ' : '') + c.par.length + ' holes';
    },
    // My finished rounds over the whole of a course (all 9 of a nine-hole course count), newest first.
    roundsAt: function (st, courseId) {
      return st.rounds.filter(function (r) { return r.done && r.courseId === courseId && L.isComplete(r) && L.holesIn(r).length === r.course.par.length; })
        .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    },
    // Finished rounds of any length, oldest first.
    doneRounds: function (st) {
      return st.rounds.filter(function (r) { return r.done; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    },
    dist: function (m, units) { return units === 'yd' ? L.toYards(m) : Math.round(m); },
    // The length of holes `from` up to `to`, as the sum of the numbers shown hole by hole. Null if any is missing.
    total: function (m, from, to, units) {
      if (!m) return null;
      for (var t = 0, i = from; i < to; i++) { if (!m[i]) return null; t += S.dist(m[i], units); }
      return t;
    },
    // Library courses pile up as people search. Keep the newest `limit` that are neither played nor typed in here.
    prune: function (limit) {
      var st = P.state, used = {};
      st.rounds.forEach(function (r) { used[r.courseId] = true; });
      var spare = Object.keys(st.courses).filter(function (id) { return !st.courses[id].mine && !used[id]; });
      spare.slice(0, Math.max(0, spare.length - limit)).forEach(function (id) { delete st.courses[id]; });
    },
    unit: function (units) { return units === 'yd' ? 'yd' : 'm'; }
  };

  // ---- the phone app around the page ----
  // Inside the phone app there is a window.pencilApp to pass messages through; in a browser there
  // is none, and each caller falls back to what a browser can do.
  var port = window.pencilApp && window.pencilApp.postMessage ? window.pencilApp : null, quietLocate = false;
  P.app = {
    on: !!port, info: null,
    send: function (msg) {
      if (!port) return false;
      try { port.postMessage(JSON.stringify(msg)); } catch (e) { return false; }
      return true;
    },
    // A tick under the thumb, where the phone allows it: for a score key or a small change. The other
    // three are for the moments that matter: a firm tap as something starts, the phone's "done" as
    // something is saved, and its "no" when something could not be done.
    tick: function () { P.app.send({ type: 'haptic' }); },
    tap: function () { P.app.send({ type: 'haptic', kind: 'tap' }); },
    ok: function () { P.app.send({ type: 'haptic', kind: 'ok' }); },
    no: function () { P.app.send({ type: 'haptic', kind: 'no' }); }
  };
  // Hold to delete: a button marked data-hold fills up while it is pressed, and only once it is full does
  // its tap count. A quick tap just shows the fill start, so it is clear what to do.
  var HOLD = 900, holdTimer = 0, holding = null;
  function letGo() {
    clearTimeout(holdTimer); holdTimer = 0;
    if (holding) { holding.classList.remove('holding'); holding = null; }
  }
  document.addEventListener('pointerdown', function (e) {
    var el = e.target.closest && e.target.closest('[data-hold]');
    if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
    letGo();
    holding = el; el.classList.add('holding');
    holdTimer = setTimeout(function () {
      if (holding !== el) return;
      P.app.tick();
      el.__held = true; letGo(); el.click();
    }, HOLD);
  });
  ['pointerup', 'pointercancel'].forEach(function (t) { document.addEventListener(t, letGo); });
  document.addEventListener('pointerout', function (e) { if (holding && e.target.closest && e.target.closest('[data-hold]') === holding && !holding.contains(e.relatedTarget)) letGo(); });
  document.addEventListener('contextmenu', function (e) { if (e.target.closest && e.target.closest('[data-hold]')) e.preventDefault(); });
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-hold]');
    if (!el) return;
    if (el.__held) { el.__held = false; return; }
    e.preventDefault(); e.stopPropagation();
  }, true);

  if (port) {
    port.onmessage = function (e) {
      var msg;
      try { msg = JSON.parse(e.data); } catch (x) { return; }
      // Continue with Apple or Google, answered (src/app/50-account.js).
      if (msg.type === 'signIn') { if (P.account) P.account.answer(msg); return; }
      // Scores put in on the watch (the iPhone app keeps them until this page has taken them).
      if (msg.type === 'watch') { fromWatch(msg.edits); return; }
      if (msg.type !== 'info') return;
      var was = P.app.info, same = was && was.version === msg.version && was.location === msg.location && was.camera === msg.camera && String(was.signIn) === String(msg.signIn) && !!was.watch === !!msg.watch;
      try { localStorage.setItem('oops.v', String(msg.version || '')); } catch (x) {}   // for error reports (oops.js)
      P.app.info = msg;                                // { version, location, camera, signIn, watch }: location and camera say what the phone already allows; signIn, the ways into an account it can do itself
      if (quietLocate && msg.location) { quietLocate = false; P.lib.locate(true); }
      // The phone says this again each time the app comes back to the front. Only what changed needs a redraw.
      // The round's live score is sent again either way: notifications or Live Activities may have just been
      // turned on in the phone's settings, and it should show now, not after the next score.
      shownLive = shownWatch = undefined;
      if (!same) P.render(); else P.live();
    };
    P.app.send({ type: 'hello' });
  }

  // The round being played, on the lock screen and on a watch. After each draw the phone is told what to
  // show, but only when that has changed; null takes it away (the round was finished, deleted, or there is none).
  // The watch gets more than the lock screen: every hole and every score, so it can score the round itself.
  var shownLive, shownWatch;
  P.live = function () {
    if (!port) return;
    var r = S.current(P.state), on = r && !r.done;
    var card = on ? L.liveCard(r) : null, text = JSON.stringify(card);
    if (text !== shownLive) { shownLive = text; P.app.send({ type: 'live', round: card }); }
    // Only where the app says a watch with Pencil on it is paired (`info.watch`).
    if (!wrist()) return;
    var mini = on ? L.watchCard(r, P.state.settings.units) : null, wtext = JSON.stringify(mini);
    if (wtext !== shownWatch) { shownWatch = wtext; P.app.send({ type: 'watch', round: mini }); }
  };
  function wrist() { return !!(P.app.info && P.app.info.watch); }

  // A score changed on this phone: remembered with the time, so a score tapped on the watch before it,
  // but arriving after, does not undo it (L.watchApply). Kept for the round being played only.
  var TOUCH = 'pencil.watch';
  function touches(id) {
    try { var t = JSON.parse(localStorage.getItem(TOUCH)); if (t && t.id === id && t.t && typeof t.t === 'object') return t; } catch (e) { /* start again */ }
    return { id: id, t: {} };
  }
  P.touch = function (r, p, h) {
    if (!port || !wrist() || !r || r.done) return;
    var t = touches(r.id);
    t.t[p + ':' + h] = Date.now();
    try { localStorage.setItem(TOUCH, JSON.stringify(t)); } catch (e) { /* full: the watch's score may win */ }
  };

  // Scores from the watch, added to the round being played. The app is told the last one taken (`n`, which
  // only ever rises), so it can stop keeping them and tell the watch they have arrived.
  function fromWatch(edits) {
    if (!Array.isArray(edits) || !edits.length) return;
    var st = P.state, r = S.current(st), seen = 0;
    edits.forEach(function (e) { if (e && typeof e.n === 'number' && e.n > seen) seen = e.n; });
    if (r && !r.done) {
      var res = L.watchApply(r, edits, touches(r.id).t);
      if (res.changed || res.done) {
        P.update(function (s) {
          if (res.done && L.holesPlayed(r) > 0 && P.finishRound) P.finishRound(s, r);
        });
      }
    }
    if (seen) P.app.send({ type: 'watchSeen', n: seen });
  }
  P.fromWatch = fromWatch;

  // "Rating 71.4 · Slope 128", or as much of it as the card gave.
  S.rated = function (tee) {
    var bits = [];
    if (tee && tee.rating) bits.push('Rating ' + tee.rating.toFixed(1));
    if (tee && tee.slope) bits.push('Slope ' + tee.slope);
    return bits.join(' \u00b7 ');
  };

  // ---- the shared course library ----
  // Courses the phone has seen are kept in state.courses so they work with no signal.
  // The app's own pages are bundled in the app, so the server is always named in full.

  // (Only the preview on this computer, which is on a numbered port, talks to itself.)
  var API = (location.protocol === 'http:' && location.port && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) ? '' : 'https://icant.golf';
  var lib = { list: [], at: 0, busy: false, failed: false, q: '', next: null, stale: false };
  var here = null;                                   // { lat, lng } once the phone has said where it is
  var locating = false;                              // a question to the phone is out

  // Only the course itself is saved: its name, pars, indexes, tees and where it is.
  function keep(courses) {
    courses.forEach(function (c) {
      if (P.state.courses[c.id] && P.state.courses[c.id].mine) return;
      var saved = { id: c.id, name: c.name, par: c.par, si: c.si || null, tees: c.tees };
      if (c.lat != null && c.lng != null) { saved.lat = c.lat; saved.lng = c.lng; }
      // Pars found by playing a course that still has no card stay with it (S.draftOf).
      var draft = S.draftOf(P.state.courses[c.id]);
      if (draft && !saved.par.length) saved.draft = draft;
      delete P.state.courses[c.id];                  // put back at the end: the most lately seen are kept longest
      P.state.courses[c.id] = saved;
    });
    S.prune(200);
    P.save();
  }

  P.lib = {
    here: function () { return here; },
    list: function () { return lib.list; },
    busy: function () { return lib.busy; },
    failed: function () { return lib.failed && !lib.busy; },
    // The server has answered, and what it sent is what the list shows.
    loaded: function (q) { return lib.at > 0 && !lib.busy && !lib.failed && lib.q === (q || '').trim(); },
    again: function () { lib.failed = false; P.render(); P.lib.fetch(lib.q); },
    // Ask the server for courses: near the phone if it knows where it is, matching `q` if given.
    // The position is rounded to two decimal places (about a kilometre) before it leaves the phone.
    fetch: function (q) {
      q = (q || '').trim();
      if (lib.busy) { lib.next = q; return; }        // one is out already: ask again when it is back
      if (lib.at && q === lib.q && Date.now() - lib.at < 60000 && !lib.failed && !lib.stale) return;
      lib.busy = true; lib.q = q; lib.stale = false; lib.next = null;
      var url = API + '/api/courses?limit=30' + (q ? '&q=' + encodeURIComponent(q) : '') + (here ? '&lat=' + here.lat.toFixed(2) + '&lng=' + here.lng.toFixed(2) : '');
      var stop = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (stop) stop.abort(); }, 12000);
      fetch(url, stop ? { signal: stop.signal } : undefined).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (body) {
        lib.list = body.courses || []; lib.failed = false; keep(lib.list);
      }).catch(function () { lib.failed = true; }).then(function () {
        clearTimeout(timer);
        var next = lib.next;
        lib.busy = false; lib.at = Date.now(); lib.next = null;
        P.render();
        if (next != null && (next !== lib.q || lib.stale)) P.lib.fetch(next);
      });
    },
    // Send a typed-in course to the library. It stays on this phone whether or not that works.
    // A new course (not a card or a correction for one the library has) goes with the phone's position, if Pencil
    // already holds one, rounded like a search's: the server uses it once to find the course on the map.
    add: function (course) {
      if (here && course.for == null && course.fix == null) {
        course = Object.assign({ near: { lat: Number(here.lat.toFixed(2)), lng: Number(here.lng.toFixed(2)) } }, course);
      }
      fetch(API + '/api/courses', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(course) }).catch(function () {});
    },
    // Send a photo of a scorecard (already shrunk) to be read. Gives { course, unsure }, or fails with the
    // server's word for what went wrong ('not_a_card', 'slow_down', ...), or 'offline'.
    scan: function (blob) {
      return fetch(API + '/api/scan', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob }).then(function (r) {
        return r.json().then(function (body) {
          if (!r.ok || !body.course) throw new Error(body.error || 'reader_failed');
          return body;
        });
      }, function () { throw new Error('offline'); });
    },
    // Ask the phone where it is. `quiet` only uses a permission already given.
    locate: function (quiet) {
      if (!navigator.geolocation) return;
      // A phone that has only just been allowed to say where it is often has no position ready: the first
      // answer can be "not available" or come too late. So a failed try is followed by two more, each given
      // the same ten seconds, and only while a screen that lists courses is still showing.
      var ask = function (tries) {
        if (locating && !tries) return;
        locating = true;
        navigator.geolocation.getCurrentPosition(function (pos) {
          locating = false;
          here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          lib.stale = true; P.lib.fetch(lib.next != null ? lib.next : lib.q);
        }, function (err) {
          tries = tries || 0;
          var listing = /^(#\/(play|courses|welcome)?)?$/.test(location.hash);
          if (err && err.code !== 1 && tries < 2 && listing) return setTimeout(function () { ask(tries + 1); }, 1500 + tries * 2500);
          locating = false;
        }, { maximumAge: 600000, timeout: 10000 });
      };
      if (!quiet) return ask(0);
      // In the phone app, the app says whether location has already been allowed.
      if (P.app.on) { if (!P.app.info) quietLocate = true; else if (P.app.info.location) ask(0); return; }
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' }).then(function (p) { if (p.state === 'granted') ask(0); }).catch(function () {});
      }
    },
    // Erase: drop what is only held in memory too.
    forget: function () { here = null; lib.list = []; lib.at = 0; lib.q = ''; lib.next = null; lib.stale = false; },
    km: function (c) { return here && c.lat != null ? L.km(here.lat, here.lng, c.lat, c.lng) : null; }
  };
})();
