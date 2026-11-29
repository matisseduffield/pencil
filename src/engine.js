// The small machine under the screens: saved state, addresses, and drawing a view from its template.
// A view is a <template id="v-Name"> in index.html plus a function that returns the values it shows.
// Templates use {{dotted.names}}, <sc-for list="{{rows}}" as="r"> and <sc-if value="{{flag}}">.
(function () {
  'use strict';

  var KEY = 'pencil.v1';
  var ACCENT = '#FF8C4A';
  var DEFAULTS = { scores: 'colour', totals: 'strokes', holeInfo: 'par', tee: 0, length: 'all', units: 'm', screen: 'on', after: 'next', fmt: 'strokes' };

  // ---- saved state ----

  function fresh() {
    return { v: 1, me: null, settings: Object.assign({}, DEFAULTS), rounds: [], courses: {}, friends: [], hcps: {}, current: null, seen: null };
  }
  // Make sure every part is there and is the right kind of thing, whatever saved it: this phone, an older
  // version, or a backup file that may have been damaged or made by hand. Null if it is not Pencil's.
  // Anything that would stop a screen drawing is left out, not mended.
  function isList(v, each) { return Array.isArray(v) && v.every(each); }
  function numOrNone(v) { return v == null || typeof v === 'number'; }
  function okTee(t) { return t && typeof t === 'object' && (t.m == null || isList(t.m, numOrNone)); }
  function okRound(r) {
    return r && typeof r.id === 'string' && typeof r.date === 'string' && r.course && typeof r.course.name === 'string'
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
    if (!s.rounds.some(function (r) { return r.id === s.current && !r.done; })) s.current = null;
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
      if (!P.state.me && next.name !== 'welcome') { drawing = false; go('#/welcome', true); return; }
      var fresh = next.key !== route.key;
      if (fresh) {
        // The screen being left gets a chance to let go of what it holds (the camera, say).
        var old = P.views[route.name];
        if (old && old.leave) { try { old.leave(next); } catch (x) { /* never stops the next screen */ } }
        route = next; ui = {};
      }
      var view = P.views[route.name] || P.views.home;
      var ctx = {
        state: P.state, args: route.args, ui: ui, accent: ACCENT,
        set: function (patch) { Object.assign(ui, patch); render(); },
        update: update, go: go, back: back
      };
      var vals = view.vals(ctx) || {};
      if (vals.redirect) { drawing = false; go(vals.redirect, true); return; }
      vals.accent = ACCENT;
      var host = document.getElementById('app'), bar = document.getElementById('tabs');
      redraw(typeof view.tpl === 'function' ? view.tpl(ctx) : view.tpl, vals, host, !fresh);
      if (view.tab) {
        draw('Nav', { accent: ACCENT, tabs: P.tabs(view.tab) }, bar);
        bar.hidden = false;
      } else { bar.hidden = true; bar.replaceChildren(); }
      if (fresh) {
        window.scrollTo(0, 0);
        // Start the settle-in afresh for the new screen (not inside the screenshot frame, where it would be caught half way).
        if (window.top === window) {
          host.classList.remove('in'); void host.offsetWidth;
          host.classList.toggle('tab', !!view.tab); host.classList.add('in');
        }
      }
      if (wantFocus) {
        var field = host.querySelector('[data-k="' + wantFocus + '"]');
        wantFocus = null;
        if (field) field.focus();
      }
      if (P.awake) P.awake(route.name === 'round' && P.state.settings.screen === 'on');
      document.title = vals.title ? vals.title + ' · Pencil' : 'Pencil';
    } catch (e) {
      if (window.console) console.error(e);
      oops();
    } finally { drawing = false; }
    if (again) { again = false; render(); }
  }

  // If a screen cannot be drawn, say so and offer a way out, instead of leaving a blank or stale screen.
  // Nothing saved on the phone is touched.
  function oops() {
    var host = document.getElementById('app'), bar = document.getElementById('tabs');
    bar.hidden = true; bar.replaceChildren();
    host.innerHTML = '<div class="screen" style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center">' +
      '<p style="margin: 0; font-size: 22px; font-weight: 500">That screen didn’t open</p>' +
      '<p style="margin: 0; font-size: 16px; color: #A0A0A3">Your rounds are still saved.</p>' +
      '<a href="#/" style="margin-top: 12px; height: 48px; padding: 0 22px; border-radius: 14px; background: #2C2C30; display: flex; align-items: center; font-size: 17px; text-decoration: none">Back to Home</a></div>';
    route = { name: null, args: [], key: null };       // the same address is tried afresh next time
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
    tabs: function () { return []; }
  };

  // A link marked data-back is a back button: its href is only where to go when there is no history.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-back]');
    if (!a) return;
    e.preventDefault();
    back(a.getAttribute('href'));
  });
  // Count how deep into the app's own history we are, so Back never leaves the app by surprise.
  // (Moving to a new address also fires popstate, with no state: only a real step back or forward carries one.)
  window.addEventListener('popstate', function (e) { if (e.state && e.state.d != null) depth = e.state.d; });
  window.addEventListener('hashchange', function () {
    if (!history.state || history.state.d == null) {
      if (!replacing) depth++;
      history.replaceState({ d: depth }, '');
    }
    replacing = false;
    render();
  });
  history.replaceState({ d: 0 }, '');

  document.addEventListener('DOMContentLoaded', render);
})();
