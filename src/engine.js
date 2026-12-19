// The small machine under the screens: saved state, addresses, and drawing a view from its template.
// A view is a <template id="v-Name"> in index.html plus a function that returns the values it shows.
// Templates use {{dotted.names}}, <sc-for list="{{rows}}" as="r"> and <sc-if value="{{flag}}">.
(function () {
  'use strict';

  var KEY = 'pencil.v1';
  var ACCENT = '#FF8C4A';
  // Distances start in yards where scorecards are printed in yards (the phone's region says where), else metres.
  var REGION = (function () { try { return (/[-_]([A-Za-z]{2})\b/.exec(navigator.language || '') || [])[1] || ''; } catch (e) { return ''; } })().toUpperCase();
  // Yards: the United States, Britain and its islands, Canada, Japan, much of Asia, the Gulf and Latin America.
  var YARDS = /^(US|GB|CA|IM|JE|GG|PR|JP|TH|PH|IN|PK|LK|HK|CN|TW|VN|AE|SA|QA|BH|KW|OM|MX|AR|BR|CL|CO)$/;
  var DEFAULTS = { scores: 'colour', totals: 'strokes', holeInfo: 'par', tee: 0, length: 'all', units: YARDS.test(REGION) ? 'yd' : 'm', screen: 'on', after: 'next', fmt: 'strokes' };

  // ---- saved state ----

  function fresh() {
    return { v: 1, me: null, settings: Object.assign({}, DEFAULTS), rounds: [], courses: {}, friends: [], hcps: {}, current: null, seen: null, gone: [] };
  }
  // Make sure every part is there and is the right kind of thing, whatever saved it: this phone, an older
  // version, or a backup file that may have been damaged or made by hand. Null if it is not Pencil's.
  // Anything that would stop a screen drawing is left out, not mended.
  var DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  function isList(v, each) { return Array.isArray(v) && v.every(each); }
  function numOrNone(v) { return v == null || typeof v === 'number'; }
  function okTee(t) { return t && typeof t === 'object' && (t.m == null || isList(t.m, numOrNone)); }
  function okRound(r) {
    return r && typeof r.id === 'string' && typeof r.date === 'string' && DATE.test(r.date) && r.course && typeof r.course.name === 'string'
      && isList(r.course.par, numOrNone) && (r.course.si == null || isList(r.course.si, numOrNone)) && (r.course.tee == null || okTee(r.course.tee))
      && Array.isArray(r.players) && r.players.length > 0
      && r.players.every(function (p) { return p && typeof p.name === 'string' && isList(p.s, numOrNone) && numOrNone(p.hcp); });
  }
  function okCourse(c) {
    return c && typeof c.name === 'string' && isList(c.par, numOrNone) && (c.si == null || isList(c.si, numOrNone)) && Array.isArray(c.tees) && c.tees.length > 0 && c.tees.every(okTee);
  }
  function tidy(s) {
    if (!s || typeof s !== 'object' || s.v !== 1) return null;
    s.me = s.me && typeof s.me === 'object' && typeof s.me.name === 'string' ? s.me : null;
    if (s.me && typeof s.me.hcp !== 'number') s.me.hcp = null;
    s.settings = Object.assign({}, DEFAULTS, s.settings && typeof s.settings === 'object' ? s.settings : null);
    s.rounds = Array.isArray(s.rounds) ? s.rounds.filter(okRound) : [];
    var courses = {}, from = s.courses && typeof s.courses === 'object' ? s.courses : {};
    Object.keys(from).forEach(function (id) { if (okCourse(from[id])) { from[id].id = id; courses[id] = from[id]; } });
    s.courses = courses;
    s.friends = Array.isArray(s.friends) ? s.friends.filter(function (f) { return typeof f === 'string'; }) : [];
    // The handicap each friend last played off.
    var hcps = {}, had = s.hcps && typeof s.hcps === 'object' ? s.hcps : {};
    Object.keys(had).forEach(function (name) { if (typeof had[name] === 'number') hcps[name] = had[name]; });
    s.hcps = hcps;
    // The round being played. If that is none, but a round with scores on it was left unfinished (two phones on
    // one account, each part-way through a round: the saved copy brings the other's), the latest of those is
    // taken up again, so it can be finished or discarded and is never left where no screen shows it.
    if (!s.rounds.some(function (r) { return r.id === s.current && !r.done; })) {
      var left = s.rounds.filter(function (r) { return !r.done && r.players.some(function (p) { return p.s.some(function (v) { return v != null; }); }); });
      s.current = left.length ? left[left.length - 1].id : null;
    }
    // Rounds deleted here, so a signed-in phone's saved copy can't bring them back (src/app/50-account.js).
    s.gone = Array.isArray(s.gone) ? s.gone.filter(function (id) { return typeof id === 'string'; }).slice(-500) : [];
    return s;
  }
  function load() {
    try {
      var s = tidy(JSON.parse(localStorage.getItem(KEY)));
      if (s) return s;
    } catch (e) { /* unreadable: start again */ }
    return fresh();
  }
  function store() {
    try { localStorage.setItem(KEY, JSON.stringify(P.state)); return true; } catch (e) { return false; }
  }
  // If the phone has no room, let go of library courses nobody has played here and try once more.
  // If that fails too, say so: the app keeps going in memory, but nothing new is being kept.
  function save() {
    if (P.onSave) { try { P.onSave(); } catch (e) { /* never stops saving */ } }
    var ok = store();
    if (!ok && P.S && P.S.prune) { P.S.prune(0); ok = store(); }
    var w = document.getElementById('warn');
    if (w) w.hidden = ok;
    return ok;
  }

  // ---- templates ----

  var BOOLEAN = { disabled: 1, checked: 1, hidden: 1, readonly: 1 };
  var EVENTS = { onclick: 'click', onchange: 'input', oninput: 'input', onsubmit: 'submit', onblur: 'blur', onkeydown: 'keydown', onfocus: 'focus' };

  function lookup(expr, scope) {
    var parts = expr.trim().split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function whole(str) { var m = /^\s*\{\{([^}]+)\}\}\s*$/.exec(str); return m ? m[1] : null; }
  function fill(str, scope) {
    return str.replace(/\{\{([^}]+)\}\}/g, function (_, e) { var v = lookup(e, scope); return v == null ? '' : String(v); });
  }

  // Each element keeps its handlers in a list of its own, so an element that stays on screen across a
  // redraw can be handed the new ones.
  function relay(e) { var h = this.__h && this.__h[e.type]; if (h) return h.call(this, e); }
  function on(el, type, fn) {
    if (!el.__h) el.__h = {};
    if (!(type in el.__h)) el.addEventListener(type, relay);
    el.__h[type] = fn;
  }

  function build(node, scope, out) {
    if (node.nodeType === 3) {
      out.appendChild(document.createTextNode(node.nodeValue.indexOf('{{') < 0 ? node.nodeValue : fill(node.nodeValue, scope)));
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.localName, i, kids = node.childNodes;
    if (tag === 'sc-for') {
      var list = lookup(whole(node.getAttribute('list')), scope) || [], as = node.getAttribute('as');
      for (var k = 0; k < list.length; k++) {
        var inner = Object.create(scope); inner[as] = list[k];
        for (i = 0; i < kids.length; i++) build(kids[i], inner, out);
      }
      return;
    }
    if (tag === 'sc-if') {
      if (lookup(whole(node.getAttribute('value')), scope)) for (i = 0; i < kids.length; i++) build(kids[i], scope, out);
      return;
    }
    var el = document.createElementNS(node.namespaceURI, tag), attrs = node.attributes;
    for (i = 0; i < attrs.length; i++) {
      var name = attrs[i].name, value = attrs[i].value, one = whole(value);
      if (EVENTS[name] && one) {
        var fn = lookup(one, scope);
        if (typeof fn === 'function') on(el, EVENTS[name], fn);
      } else if (BOOLEAN[name] && one) {
        if (lookup(one, scope)) el.setAttribute(name, '');
      } else {
        el.setAttribute(name, value.indexOf('{{') < 0 ? value : fill(value, scope));
      }
    }
    for (i = 0; i < kids.length; i++) build(kids[i], scope, el);
    out.appendChild(el);
  }

  function draw(id, vals, host, keep) {
    var tpl = document.getElementById('v-' + id), frag = document.createDocumentFragment();
    if (!tpl) throw new Error('No template v-' + id);
    var kids = tpl.content.childNodes;
    for (var i = 0; i < kids.length; i++) build(kids[i], vals, frag);
    if (keep && graft(host, frag, keep)) return true;
    host.replaceChildren(frag);
    return false;
  }

  // Rebuild the screen around the field being typed in. The field, and the boxes it sits in, stay the very
  // same elements, so the phone's keyboard never notices; everything else is replaced. Gives false if the new
  // screen is not laid out the same way round the field.
  function graft(host, frag, keep) {
    var twin = frag.querySelector('[data-k="' + keep.getAttribute('data-k') + '"]'), olds = [], news = [], a, b, i;
    if (!twin) return false;
    for (a = keep, b = twin; a && b && a !== host && b !== frag; a = a.parentNode, b = b.parentNode) {
      if (a.localName !== b.localName) return false;
      olds.push(a); news.push(b);
    }
    if (a !== host || b !== frag) return false;
    var into = host, from = frag;
    for (i = olds.length - 1; i >= 0; i--) {
      var stay = olds[i], fresh = news[i], before = true;
      Array.prototype.slice.call(into.childNodes).forEach(function (n) { if (n !== stay) into.removeChild(n); });
      Array.prototype.slice.call(from.childNodes).forEach(function (n) {
        if (n === fresh) { before = false; return; }
        if (before) into.insertBefore(n, stay); else into.appendChild(n);
      });
      match(stay, fresh);
      into = stay; from = fresh;
    }
    var value = twin.getAttribute('value');
    if (value != null && keep.value !== value) keep.value = value;
    return true;
  }
  // Give an element that stays the attributes and handlers of its freshly built twin.
  function match(el, twin) {
    var i, list = Array.prototype.slice.call(el.attributes), t;
    for (i = 0; i < list.length; i++) if (!twin.hasAttribute(list[i].name)) el.removeAttribute(list[i].name);
    for (i = 0; i < twin.attributes.length; i++) {
      if (el.getAttribute(twin.attributes[i].name) !== twin.attributes[i].value) el.setAttribute(twin.attributes[i].name, twin.attributes[i].value);
    }
    var h = twin.__h || {};
    if (el.__h) for (t in el.__h) if (!(t in h)) el.__h[t] = null;
    for (t in h) on(el, t, h[t]);
  }

  // ---- addresses ----
  // '#/rounds' is the view "rounds"; '#/course/abc' is "course" with args ['abc'].

  var route = { name: null, args: [], key: null }, ui = {}, drawing = false, again = false, wantFocus = null, depth = 0, replacing = false;
  var shown = null;                                  // the screen, layout and step last settled in
  var trail = {}, spent = {}, popped = false;        // which screen each step of history showed; steps Back passes over; this draw came from Back or Forward

  // The screen one step behind led only to this one and has done its job: Back will pass over it.
  // (Start a round and the "choose a course" screen behind it is spent; Back from the round goes Home.)
  function done(name) { if (depth > 1 && trail[depth - 1] === name) spent[depth - 1] = true; }

  function parse() {
    var parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    return { name: parts[0] || 'home', args: parts.slice(1), key: location.hash };
  }
  function go(hash, replace) {
    if (location.hash === hash) return;
    if (replace) { replacing = location.hash !== hash; location.replace(hash); } else location.hash = hash;
  }
  // Back goes where the person came from; a screen opened cold falls back to the address given.
  function back(fallback) {
    if (depth > 0) history.back(); else go(fallback || '#/', true);
  }

  // Typing must survive a redraw. On the same screen the field being typed in (marked data-k) is kept and the
  // screen is rebuilt around it. Where that cannot be done, the cursor is put back in the new field.
  function redraw(id, vals, host, same) {
    var a = document.activeElement, k = same && a && a.getAttribute && host.contains(a) && a.getAttribute('data-k'), s, e;
    if (k) { try { s = a.selectionStart; e = a.selectionEnd; } catch (x) { /* not a text field */ } }
    if (draw(id, vals, host, k ? a : null) || !k) return;
    var b = host.querySelector('[data-k="' + k + '"]');
    if (!b) return;
    b.focus({ preventScroll: true });
    if (s != null) { try { b.setSelectionRange(s, e); } catch (x) { /* ignore */ } }
  }

  function render() {
    if (drawing) { again = true; return; }
    drawing = true;
    try {
      var next = parse();
      if (!P.state.me && next.name !== 'welcome' && next.name !== 'signin') { drawing = false; go('#/welcome', true); return; }
      // An address that names no screen goes Home, and says so, instead of showing Home under the wrong address.
      if (!P.views[next.name]) { drawing = false; go('#/', true); return; }
      // A step of history that only led to what is now done (choosing the course for a round since started)
      // is passed over on the way back.
      if (spent[depth] && depth > 0 && next.key !== route.key) { drawing = false; history.back(); return; }
      var fresh = next.key !== route.key;
      if (fresh) {
        // The screen being left gets a chance to let go of what it holds (the camera, say).
        var old = P.views[route.name];
        if (old && old.leave) { try { old.leave(next); } catch (x) { /* never stops the next screen */ } }
        route = next; ui = {};
      }
      var view = P.views[route.name] || P.views.home;
      trail[depth] = route.name;
      var ctx = {
        state: P.state, args: route.args, ui: ui, accent: ACCENT,
        // A screen's own notes belong to that visit. Something that answers late (a card being read, a timer)
        // after the person has moved on changes the notes it was given and draws nothing: `live` says which.
        set: function (patch) { Object.assign(ctx.ui, patch); if (ctx.ui === ui) render(); },
        live: function () { return ctx.ui === ui; },
        update: update, go: go, back: back, done: done
      };
      var vals = view.vals(ctx) || {};
      // A screen that only passes the person on, reached by stepping back, would bounce them forward again:
      // keep stepping back instead.
      if (vals.redirect) { drawing = false; if (popped && depth > 0) history.back(); else go(vals.redirect, true); return; }
      vals.accent = ACCENT;
      var host = document.getElementById('app'), bar = document.getElementById('tabs');
      var tpl = typeof view.tpl === 'function' ? view.tpl(ctx) : view.tpl;
      var lines = fresh ? null : underlines(host);
      redraw(tpl, vals, host, !fresh);
      if (lines) slide(host, lines);
      if (view.tab) {
        // The bar only changes when a different tab is lit, so it is only rebuilt then, not on every redraw.
        // The icon of a tab just chosen gives a small pop.
        var had = bar.getAttribute('data-tab');
        if (had !== view.tab) {
          draw('Nav', { accent: ACCENT, tabs: P.tabs(view.tab) }, bar);
          bar.setAttribute('data-tab', view.tab);
          bar.classList.toggle('pop', !!had && moving());
        }
        bar.hidden = false;
      } else { bar.hidden = true; bar.replaceChildren(); bar.removeAttribute('data-tab'); }
      if (fresh) window.scrollTo(0, 0);
      // A new screen settles in. So does a new step of the same screen (a different layout, or a view's own
      // `scene`, such as the question the welcome is on); a plain redraw does not. Not inside the screenshot
      // frame, where it would be caught half way.
      var scene = route.key + '\n' + tpl + '\n' + (vals.scene == null ? '' : vals.scene);
      // Back slides the screen in from the left; the pieces of a new screen rise in one after another.
      if (scene !== shown) {
        shown = scene;
        if (window.top === window) {
          var backward = fresh && depth < lastDepth;
          host.classList.remove('in', 'back'); void host.offsetWidth;
          host.classList.toggle('tab', !!view.tab && !backward); host.classList.add(backward ? 'back' : 'in');
          enter(host);
        }
      }
      if (fresh) lastDepth = depth;
      if (wantFocus) {
        var field = host.querySelector('[data-k="' + wantFocus + '"]');
        wantFocus = null;
        if (field) field.focus();
      }
      if (P.awake) P.awake(route.name === 'round' && P.state.settings.screen === 'on');
      if (P.live) P.live();
      document.title = vals.title ? vals.title + ' · Pencil' : 'Pencil';
    } catch (e) {
      if (window.console) console.error(e);
      oops();
    } finally { drawing = false; }
    if (again) { again = false; render(); }
  }

  // ---- Movement ----
  // Only when a screen opens or a choice is made, never when the same screen is drawn again
  // with news (a sync, a timer). Reduce Motion on the phone turns all of it off.
  var calm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var lastDepth = 0, entered = 0;
  function moving() { return !calm.matches && window.top === window; }
  // A screen just opened: its parts rise in turn, charts draw from the left, bars grow, and
  // the big numbers count up. The class goes after a moment, so a redraw keeps still.
  function enter(host) {
    host.classList.remove('enter');
    clearTimeout(entered);
    if (!moving()) return;
    void host.offsetWidth; host.classList.add('enter');
    entered = setTimeout(function () { host.classList.remove('enter'); }, 1300);
    var i, list = host.querySelectorAll('.bars .bar, .bars.hb > span:not([aria-hidden])');
    for (i = 0; i < list.length; i++) list[i].style.setProperty('--i', i);
    list = host.querySelectorAll('.strip > span');
    for (i = 0; i < list.length; i++) list[i].style.setProperty('--i', i);
    // A dot on a chart shows as the line reaches it.
    list = host.querySelectorAll('.wipe ~ .dot');
    for (i = 0; i < list.length; i++) list[i].style.animationDelay = (0.12 + 0.75 * (parseFloat(list[i].style.left) || 0) / 100).toFixed(3) + 's';
    list = host.querySelectorAll('.cu, .tiles > div > span:first-child');
    for (i = 0; i < list.length; i++) count(list[i]);
  }
  // 84, 12.4, +7.5 or −3 counts up from nothing to itself; anything else (a dash, a word) stays.
  function count(el) {
    var end = el.textContent, m = /^\s*([+\u2212-]?)(\d{1,4})(?:\.(\d))?\s*$/.exec(end);
    if (!m || el.children.length) return;
    var sign = m[1], to = Number(m[2] + (m[3] ? '.' + m[3] : '')), dp = m[3] ? 1 : 0;
    if (to < (dp ? 0.3 : 2)) return;
    var start = 0, last = '';
    function step(now) {
      if (!el.isConnected) return;
      if (!start) start = now + 100;
      var k = Math.max(0, Math.min(1, (now - start) / 650)), v = to * (1 - Math.pow(1 - k, 3));
      var text = k < 1 ? sign + v.toFixed(dp) : end;
      if (text !== last) { el.textContent = text; last = text; }
      if (k < 1) requestAnimationFrame(step);
    }
    el.textContent = sign + (0).toFixed(dp);
    requestAnimationFrame(step);
  }
  // Choices underlined in a row (tees, years, whose card): the line slides from the old choice
  // to the new one. Measured before the redraw, moved after it.
  var UL = '[aria-pressed="true"] > span[style*="border-bottom"], [aria-checked="true"] [data-ul]';
  function underlines(host) {
    if (!moving()) return null;
    var out = [], all = host.querySelectorAll(UL);
    for (var i = 0; i < all.length; i++) out.push({ group: groupOf(all[i]), box: all[i].getBoundingClientRect() });
    return out;
  }
  function groupOf(el) {
    var b = el.closest('button'), g = b && b.parentNode;
    return g ? Array.prototype.indexOf.call(document.querySelectorAll('#app button[aria-pressed], #app button[aria-checked]'), g.querySelector('button')) : -1;
  }
  function slide(host, before) {
    var now = host.querySelectorAll(UL);
    for (var i = 0; i < now.length; i++) {
      var el = now[i], g = groupOf(el), old = null;
      for (var j = 0; j < before.length; j++) if (before[j].group === g) old = before[j].box;
      var box = el.getBoundingClientRect();
      if (!old || g < 0 || (Math.abs(old.left - box.left) < 1 && Math.abs(old.top - box.top) < 1)) continue;
      line(el, old, box);
    }
  }
  function line(el, from, to) {
    var cs = getComputedStyle(el), border = parseFloat(cs.borderBottomWidth) || 0;
    var h = border || to.height, colour = border ? cs.borderBottomColor : cs.backgroundColor, prop = border ? 'borderBottomColor' : 'backgroundColor';
    var ghost = document.createElement('i'), keep = el.style[prop];
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.cssText = 'position: fixed; z-index: 4; pointer-events: none; border-radius: 1px; height: ' + h + 'px; background: ' + colour + '; left: 0; top: 0; width: ' + from.width + 'px;' +
      'transform: translate(' + from.left + 'px, ' + (from.bottom - h) + 'px); transition: transform .28s cubic-bezier(.3, .8, .2, 1), width .28s cubic-bezier(.3, .8, .2, 1)';
    document.body.appendChild(ghost);
    el.style[prop] = 'transparent';
    void ghost.offsetWidth;
    ghost.style.transform = 'translate(' + to.left + 'px, ' + (to.bottom - h) + 'px)'; ghost.style.width = to.width + 'px';
    setTimeout(function () { ghost.remove(); if (el.isConnected) el.style[prop] = keep; }, 300);
  }

  // If a screen cannot be drawn, say so and offer a way out, instead of leaving a blank or stale screen.
  // Nothing saved on the phone is touched.
  function oops() {
    var host = document.getElementById('app'), bar = document.getElementById('tabs');
    bar.hidden = true; bar.replaceChildren(); bar.removeAttribute('data-tab');
    host.innerHTML ='<div class="screen" style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center">' +
      '<p style="margin: 0; font-size: 22px; font-weight: 500">That screen didn’t open</p>' +
      '<p style="margin: 0; font-size: 16px; color: #A0A0A3">Your rounds are still saved.</p>' +
      '<a href="#/" style="margin-top: 12px; height: 48px; padding: 0 22px; border-radius: 14px; background: #2C2C30; display: flex; align-items: center; font-size: 17px; text-decoration: none">Back to Home</a></div>';
    route = { name: null, args: [], key: null };       // the same address is tried afresh next time
    shown = null;
  }

  function update(fn) {
    fn(P.state);
    save();
    render();
  }

  var P = window.P = {
    state: load(), views: {}, ACCENT: ACCENT,
    render: render, update: update, go: go, back: back, save: save,
    // Put the cursor in the field with this data-k once the next draw is done.
    focus: function (k) { wantFocus = k; },
    reset: function () { P.state = fresh(); save(); if (P.lib) P.lib.forget(); go('#/welcome'); render(); },
    // What a backup file holds, read back: null if it is not one. `restore` puts it in place of everything here.
    read: function (text) { try { var f = JSON.parse(text); return f && f.app === 'pencil' ? tidy(f.state) : null; } catch (e) { return null; } },
    restore: function (state) { P.state = state; save(); if (P.lib) P.lib.forget(); go(state.me ? '#/' : '#/welcome'); render(); },
    // An account's saved copy, joined with what is here (L.joinStates). Gives whether anything changed.
    join: function (saved) {
      var them = tidy(saved), before = JSON.stringify(P.state);
      if (!them) return false;
      var both = tidy(window.L.joinStates(P.state, them));
      if (!both || JSON.stringify(both) === before) return false;
      P.state = both; save(); render();
      return true;
    },
    tabs: function () { return []; }
  };

  // A link marked data-back is a back button: its href is only where to go when there is no history.
  // A link marked data-replace takes this screen's place in history, so Back does not return to it: for two
  // screens that are ways of doing the same thing (scan the card, or type it in).
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-back], a[data-replace]');
    if (!a) return;
    e.preventDefault();
    if (a.hasAttribute('data-back')) back(a.getAttribute('href')); else go(a.getAttribute('href'), true);
  });
  // Count how deep into the app's own history we are, so Back never leaves the app by surprise.
  // (Moving to a new address also fires popstate, with no state: only a real step back or forward carries one.)
  window.addEventListener('popstate', function (e) { if (e.state && e.state.d != null) { depth = e.state.d; popped = true; } });
  window.addEventListener('hashchange', function () {
    if (!history.state || history.state.d == null) {
      if (!replacing) { depth++; delete spent[depth]; }
      history.replaceState({ d: depth }, '');
    }
    replacing = false;
    render();
    popped = false;
  });
  history.replaceState({ d: 0 }, '');

  document.addEventListener('DOMContentLoaded', render);
})();
