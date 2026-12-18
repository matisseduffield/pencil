// Accounts: optional, and never needed to keep score. Signing in keeps a copy of everything Pencil has saved
// on this phone (pencil.v1: rounds, players, courses, settings) on the Telo One account server, so it comes back
// on a new phone or after a reinstall. The same account as Dailies': one per person, a copy per app under it.
// The server is the dailies Worker (dailies repo, docs/accounts.md); it keeps Pencil's copy under "pencil".
//
// Three ways in, none with a password: a 6-digit code by email, Sign in with Apple (iPhone app), or Sign in
// with Google (both apps). The phone app signs in with Apple or Google itself and hands the page the provider's
// ID token, which the server checks. This phone keeps only the session token and the email, to show.
//
// Two phones signed in to one account are joined, never overwritten (L.joinStates): every round from both,
// a deleted round stays deleted. Signing out forgets the token; Delete account removes the account and every
// saved copy from the server straight away. What is on the phone stays either way.
(function () {
  'use strict';
  var L = window.L, P = window.P;
  var API = 'https://dailies.teloone.au/api/account';
  var APP = 'pencil', KEY = 'account.v1', INTRO = 'account.intro', STATE = 'pencil.v1', CODE_LEN = 6, WAIT = 30;
  // Changes are saved to the account at most every few minutes while the app is open, and always when it goes
  // to the background (the phone keeps everything meanwhile). Fewer saves, fewer writes on the server.
  var EVERY = 4 * 60 * 1000;

  // ---- what this phone keeps ----
  function me() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } }
  function keep(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { /* full */ } }
  function signedIn() { var m = me(); return !!(m && m.token); }

  // What is saved: Pencil's one saved state, less the library courses nobody has played here (the library
  // has them, and they would only take room).
  function snapshot() {
    var st = P.state, used = {};
    st.rounds.forEach(function (r) { if (r.courseId) used[r.courseId] = 1; });
    var courses = {};
    // In id order: the order courses were last seen in changes with every search, and is not worth a save.
    Object.keys(st.courses).sort().forEach(function (id) { var c = st.courses[id]; if (c.mine || used[id]) courses[id] = c; });
    var copy = Object.assign({}, st, { courses: courses });
    var out = {};
    out[STATE] = JSON.stringify(copy);
    return out;
  }

  // A short fingerprint of a copy, so the same copy isn't sent twice (cyrb53).
  function sum(text) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ':' + text.length;
  }

  // ---- the server ----
  function call(path, opts) {
    opts = opts || {};
    var headers = { Accept: 'application/json' };
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
    return fetch(API + path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (res.ok) return { ok: true, data: data || {} };
        if (res.status === 401) return { ok: false, why: 'signed-out' };
        if (res.status === 429) return { ok: false, why: 'many' };
        return { ok: false, why: (data && data.code) || 'net' };
      });
    }, function () { return { ok: false, why: 'net' }; });
  }

  // The account's copy is read (and joined with what is here) before anything is sent: after signing in, each
  // time the app comes to the front, and again before a save if the last read is more than a few minutes old
  // (`readAt` is when). A copy is only ever sent on top of one just read, so a read that failed (no signal on
  // the course, a busy server) is never followed by a save that wipes out what another phone, or this one
  // before a reinstall, kept there; and a phone left open does not save over what another has sent meanwhile.
  // `gen` moves on at a sign in, a sign out and a backup put back: a reply asked for before that is dropped.
  var readAt = 0, gen = 0, pulling = null, retry = 0, tries = 0, RETRY = [15000, 60000], FRESH = 5 * 60 * 1000;
  function fresh() { var d = Date.now() - readAt; return readAt > 0 && d >= 0 && d < FRESH; }
  function forget() { gen++; readAt = 0; pulling = null; clearTimeout(retry); retry = 0; tries = 0; }

  // Signed in: keep the session, bring back what was saved, then save what is here.
  function arrive(data) {
    forget();
    keep({ token: data.token, email: data.email || '', via: data.via || 'email', saved: 0 });
    return both();
  }
  // Read the account's copy, then send what is here if the two differ.
  function both() { return pull().then(function (ok) { return ok ? push() : false; }); }
  // A reply is used only while the phone is still signed in with the session that asked: not after a sign out,
  // an erase or a switch to another account.
  function same(token) { var m = me(); return !!(m && m.token === token); }
  function pull() {
    var m = me();
    if (!m) return Promise.resolve(false);
    // A backup put back here has not reached the account yet: it takes the place of the copy there, so that
    // copy is not read (and joined in) first.
    if (m.replace) return push().then(function (ok) { if (ok) readAt = Date.now(); return ok; });
    if (pulling) return pulling;
    var token = m.token, g = gen;
    clearTimeout(retry); retry = 0;
    var mine = pulling = call('/data/' + APP, { token: token }).then(function (r) {
      if (pulling === mine) pulling = null;
      if (!same(token) || g !== gen) return false;
      if (!r.ok) {
        if (r.why === 'signed-out') { keep(null); forget(); P.render(); }
        // Not reached: tried again shortly, twice, while the app is still open.
        else if (tries < RETRY.length && !document.hidden) retry = setTimeout(both, RETRY[tries++]);
        return false;
      }
      tries = 0;
      var text = r.data.data && r.data.data[STATE];
      // `sum` is the fingerprint of the copy the account holds, as far as this phone knows: the one just read.
      // If another phone saved since this one did, what is here no longer matches it and is sent again.
      var now = me(), print = typeof text === 'string' ? sum(text) : undefined;
      if (now && now.sum !== print) { if (print) now.sum = print; else delete now.sum; keep(now); }
      if (typeof text === 'string') {
        // What comes from the account is not a change made here, so it keeps its own times (see mark).
        joining = true;
        try { P.join(JSON.parse(text)); } catch (e) { /* unreadable: keep what is here */ } finally { joining = false; }
      }
      readAt = Date.now();
      return true;
    });
    return mine;
  }
  // One save at a time. A change made while one is on its way is sent straight after it. A copy the same as
  // the last one the account took isn't sent at all. Nothing is sent before the account's copy has been read.
  var pushing = null, again = false, timer = 0;
  function push() {
    var m = me();
    clearTimeout(timer); timer = 0;
    if (!m) return Promise.resolve(false);
    if (pushing) { again = true; return pushing; }
    if (!fresh() && !m.replace) return both();
    var token = m.token, data = snapshot(), print = sum(data[STATE]);
    again = false;
    if (m.sum === print && !m.replace) {
      // The account already holds exactly this (a phone that has just signed in and brought it all back).
      if (!m.saved) { keep(Object.assign(m, { saved: Date.now() })); if (/^#\/account/.test(location.hash)) P.render(); }
      return Promise.resolve(true);
    }
    pushing = call('/data/' + APP, { method: 'PUT', token: token, body: { data: data } }).then(function (r) {
      pushing = null;
      if (!same(token)) return false;
      if (r.ok) { var now = me(); if (now) { delete now.replace; keep(Object.assign(now, { saved: Date.now(), sum: print })); } }
      else if (r.why === 'signed-out') { keep(null); forget(); again = false; }
      if (/^#\/account/.test(location.hash)) P.render();
      if (again) push();
      return r.ok;
    });
    return pushing;
  }
  function signOut() {
    var m = me();
    keep(null);
    forget();
    clearTimeout(timer); timer = 0; again = false;
    if (m) call('/signout', { method: 'POST', token: m.token });
  }
  function remove() {
    var m = me();
    if (!m) return Promise.resolve({ ok: true });
    return call('', { method: 'DELETE', token: m.token }).then(function (r) {
      if (r.ok || r.why === 'signed-out') { keep(null); forget(); return { ok: true }; }
      return r;
    });
  }

  // A change to a round marks it with when (`at`), so of two phones' copies the one changed last wins.
  // Saves itself a few minutes after a change (later changes ride along), and straight away when the app goes
  // to the background.
  var marks = null, joining = false;
  function mark(st) {
    var next = {};
    st.rounds.forEach(function (r) {
      var copy = Object.assign({}, r);
      delete copy.at;
      var sig = JSON.stringify(copy);
      if (marks && !joining && marks[r.id] !== sig) r.at = Date.now();
      next[r.id] = sig;
    });
    marks = next;
  }
  mark(P.state);
  P.onSave = function () {
    mark(P.state);
    if (!signedIn()) return;
    if (!timer) timer = setTimeout(push, EVERY);
  };
  // Back at the front: another phone may have saved since, so the account's copy is read again, and what is
  // here is sent straight after if the two differ (a change that did not get out last time, say).
  function sync() { readAt = 0; tries = 0; return both(); }
  document.addEventListener('visibilitychange', function () {
    if (!signedIn()) return;
    if (document.hidden) push(); else sync();
  });

  // Erase: what is on this phone goes, and this phone is signed out (the account and its copy stay).
  var reset = P.reset;
  P.reset = function () { signOut(); try { localStorage.removeItem(INTRO); } catch (e) { /* ignore */ } reset(); };
  // A backup put back replaces what is here, and the account's copy with it.
  var restore = P.restore;
  // (`replace` is kept until the account has taken it, so a save that fails now is not joined with the old copy later.)
  P.restore = function (state) {
    restore(state); marks = null; mark(P.state);
    var m = me();
    if (m && m.token) { forget(); keep(Object.assign(m, { replace: 1 })); push(); }
  };

  // ---- the screens ----
  var VIA = { apple: 'Apple', google: 'Google', email: 'email' };
  var NAME = { apple: 'Continue with Apple', google: 'Continue with Google', email: 'Continue with email' };
  var BAD = {
    email: 'That doesn’t look like an email address.',
    code: 'That code isn’t right. Check it and try again.',
    expired: 'That code has run out. Send a new one.',
    many: 'Too many tries. Wait a few minutes and try again.',
    net: 'Can’t connect. Check your connection and try again.',
    unavailable: 'That way in isn’t available on this phone. Try another.',
    'no-mail': 'Email sign-in is busy right now. Try again later, or use another way in.',
    'try-again': 'Sign-in is busy right now. Try again in a little while.',
    'bad-token': 'That sign-in didn’t work. Try again, or use another way in.',
    delete: 'Couldn’t delete just now. Check your connection and try again.'
  };

  // The ways in besides email that this phone's app can do itself (it says in its info).
  function ways() {
    var list = (P.app.info && P.app.info.signIn) || [];
    return list.filter(function (w) { return w === 'apple' || w === 'google'; });
  }
  function ago(t) {
    if (!t) return '';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'just now';
    var m = Math.round(s / 60);
    if (m < 60) return m + (m === 1 ? ' minute ago' : ' minutes ago');
    var h = Math.round(m / 60);
    if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    var d = Math.round(h / 24);
    return d + (d === 1 ? ' day ago' : ' days ago');
  }
  function okEmail(s) { return s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s); }

  // Signed in: a short note, then on. First run goes on with the welcome (or Home, if the account brought
  // back a player); otherwise back to where Sign in was opened from.
  var toast = 0;
  function done(ctx, first) {
    clearTimeout(toast);
    P.app.ok();
    P.account.note = true;
    toast = setTimeout(function () { P.account.note = false; P.render(); }, 2200);
    if (first) ctx.go(P.state.me ? '#/' : '#/welcome/name', true);
    else ctx.go('#/account', true);
  }

  // Apple and Google: the app signs in and answers with { provider, idToken, nonce? } or { provider, error }.
  var pending = null;
  function answer(msg) {
    var p = pending;
    pending = null;
    if (!p || !p.ctx.live()) return;
    var ctx = p.ctx;
    if (!msg || msg.error || !msg.idToken) {
      // Closing Apple's or Google's sheet is a choice, not a failure.
      var shut = msg && msg.error === 'cancel';
      if (!shut) P.app.no();
      return ctx.set({ busy: false, bad: shut ? '' : BAD.unavailable });
    }
    call('/' + msg.provider, { method: 'POST', body: msg.nonce ? { idToken: msg.idToken, nonce: msg.nonce } : { idToken: msg.idToken } }).then(function (r) {
      if (!r.ok) { if (ctx.live()) { P.app.no(); ctx.set({ busy: false, bad: BAD[r.why] || BAD.net }); } return; }
      return arrive(r.data).then(function () { done(ctx, p.first); });
    });
  }

  P.views.signin = {
    tpl: 'SignIn',
    vals: function (ctx) {
      var ui = ctx.ui, first = ctx.args[0] === 'first', step = ui.step || 'out';
      if (signedIn() && step === 'out') return { redirect: first ? '#/' : '#/account' };
      if (first) { try { localStorage.setItem(INTRO, '1'); } catch (e) { /* ignore */ } }
      function say(why) { P.app.no(); ctx.set({ busy: false, bad: BAD[why] || BAD.net }); }
      function send() {
        var email = String(ui.email || '').trim().toLowerCase();
        if (!okEmail(email)) return say('email');
        ctx.set({ busy: true, bad: '' });
        call('/email', { method: 'POST', body: { email: email, app: APP } }).then(function (r) {
          if (!ctx.live()) return;
          if (!r.ok) return say(r.why);
          ctx.set({ busy: false, step: 'code', code: '', email: email, sentAt: Date.now() });
          P.app.tap();
          P.focus('code');
          tick();
        });
      }
      function check() {
        ctx.set({ busy: true, bad: '' });
        call('/email/verify', { method: 'POST', body: { email: ui.email, code: ui.code } }).then(function (r) {
          if (!ctx.live()) return;
          if (!r.ok) { ctx.set({ code: '' }); P.focus('code'); return say(r.why); }
          return arrive(r.data).then(function () { done(ctx, first); });
        });
      }
      // The resend countdown redraws once a second while the code step shows.
      function tick() {
        setTimeout(function () { if (ctx.live() && ctx.ui.step === 'code' && WAIT - (Date.now() - ctx.ui.sentAt) / 1000 > -1) { ctx.set({}); tick(); } }, 1000);
      }
      function provider(w) {
        ctx.set({ busy: true, bad: '' });
        pending = { ctx: ctx, first: first };
        if (!P.app.send({ type: 'signIn', provider: w })) answer({ provider: w, error: 'unavailable' });
      }
      function pill(w, main, wide) {
        return { label: main || wide ? NAME[w] : w === 'email' ? 'Email' : VIA[w], isApple: w === 'apple', isGoogle: w === 'google', isEmail: w === 'email', cls: 'w-' + w, go: function () { if (w === 'email') { ctx.set({ step: 'email', bad: '' }); P.focus('email'); } else provider(w); } };
      }
      var all = ways().concat('email'), rest = all.slice(1);
      var left = Math.max(0, Math.ceil(WAIT - (Date.now() - (ui.sentAt || 0)) / 1000));
      var code = ui.code || '';
      return {
        title: 'Sign in', scene: step,
        isOut: step === 'out', isEmail: step === 'email', isCode: step === 'code',
        first: first, notFirst: !first,
        bad: ui.bad || '', busy: !!ui.busy,
        main: pill(all[0], true), more: rest.length > 1 ? rest.map(function (w) { return pill(w); }) : [], wide: rest.length === 1 ? pill(rest[0], false, true) : null,
        skip: function () { ctx.go(P.state.me ? '#/' : '#/welcome/name', true); },
        back: function () {
          if (step === 'code') { ctx.set({ step: 'email', bad: '' }); P.focus('email'); }
          else if (step === 'email') ctx.set({ step: 'out', bad: '' });
          else if (first) ctx.go(P.state.me ? '#/' : '#/welcome', true);
          else ctx.back('#/settings');
        },
        backVis: first && step === 'out' ? 'hidden' : 'visible',
        email: ui.email || '',
        setEmail: function (e) { ui.email = e.target.value; if (ui.bad) ctx.set({ bad: '' }); },
        submit: function (e) { e.preventDefault(); if (!ui.busy) send(); },
        code: code,
        digits: Array.from({ length: CODE_LEN }, function (_, i) { return { v: code[i] || '', cls: (code[i] ? 'on' : '') + (i === Math.min(code.length, CODE_LEN - 1) ? ' at' : '') }; }),
        setCode: function (e) {
          var v = e.target.value.replace(/\D/g, '').slice(0, CODE_LEN);
          e.target.value = v;
          ctx.set({ code: v, bad: '' });
          if (v.length === CODE_LEN && !ctx.ui.busy) check();
        },
        waiting: left > 0, resendOn: left <= 0, waitText: 'Resend code in 0:' + (left < 10 ? '0' : '') + left,
        resend: function () { if (!ui.busy) send(); },
        change: function () { ctx.set({ step: 'email', bad: '' }); P.focus('email'); }
      };
    }
  };

  P.views.account = {
    tpl: 'Account',
    vals: function (ctx) {
      var m = me();
      if (!m) return { redirect: '#/signin' };
      var ui = ctx.ui;
      if (!ui.pushed) { ui.pushed = true; push(); }
      return {
        title: 'Account',
        email: m.email || 'Signed in', via: 'Signed in with ' + (VIA[m.via] || 'email'),
        note: !!P.account.note,
        savedWhen: m.saved ? ago(m.saved) : '', saving: !m.saved,
        signOut: function () { signOut(); ctx.go('#/settings', true); },
        delLabel: ui.sure ? 'Tap again to delete' : 'Delete account', delColor: '#EC6A6E',
        bad: ui.bad || '',
        del: function () {
          if (!ui.sure) return ctx.set({ sure: true, bad: '' });
          ctx.set({ busy: true });
          remove().then(function (r) {
            if (!ctx.live()) return;
            if (!r.ok) { P.app.no(); return ctx.set({ busy: false, sure: false, bad: BAD.delete }); }
            ctx.go('#/settings', true);
          });
        }
      };
    }
  };

  // Settings' first row: who is signed in, or the way to sign in.
  P.account = {
    note: false,
    signedIn: signedIn,
    introSeen: function () { try { return !!localStorage.getItem(INTRO); } catch (e) { return true; } },
    row: function () {
      var m = me();
      return m && m.token
        ? { label: m.email || 'Account', sub: 'Signed in with ' + (VIA[m.via] || 'email'), href: '#/account', on: true }
        : { label: 'Sign in', sub: 'Keep your rounds on every phone', href: '#/signin', on: false };
    },
    answer: answer,
    pull: pull, push: push
  };

  // Once: the sign-in screen, when Pencil opens with a finished round to keep (the welcome only offers it
  // to someone who has used Pencil before). Never in the middle of a round.
  function firstLook() {
    if (signedIn() || !P.state.me || P.state.current) return;
    if (!P.state.rounds.some(function (r) { return r.done; })) return;
    try { if (localStorage.getItem(INTRO)) return; } catch (e) { return; }
    if (/^(#\/?)?$/.test(location.hash)) P.go('#/signin/first');
  }
  document.addEventListener('DOMContentLoaded', function () { setTimeout(firstLook, 0); });
  if (signedIn()) sync();
})();
