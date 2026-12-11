// Adding a course from a photo of its scorecard: take or choose the photo, then check what was read.
//   #/scan                a new course        #/scan/named/<text>   a new course, name already typed in a search
//   #/scan/for/<id>       the card for a course the library has by name only
//   #/scan/check          what came back, with the numbers worth a second look in amber
(function () {
  'use strict';
  var L = window.L, P = window.P, S = P.S;
  var AMBER = '#E9B949', DOTTED = '1.5px dotted #E9B949';

  // What the last scan found, held only while it is being checked: { course, unsure, photo, back, base }.
  S.scan = null;
  function drop() {
    if (S.scan && S.scan.photo) URL.revokeObjectURL(S.scan.photo);
    S.scan = null;
  }
  // Erase lets go of a scan that is still being checked, along with everything else.
  var forget = P.lib.forget;
  P.lib.forget = function () { drop(); forget(); };

  // ---- the camera, live in the frame ----
  // Once the phone has allowed the camera, the scan screen shows what it sees and the shutter takes the picture
  // in one tap. Nothing the camera sees leaves the phone until the shutter is tapped: then that one picture is
  // redrawn, cut to the frame, and sent. Without a camera (or without leave to use it) the shutter opens the
  // phone's own camera or photo chooser, as before.
  var cam = { stream: null, starting: false, refused: false }, stills = [];
  var canCam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  function onScan() { return /^#\/scan(?!\/check)/.test(location.hash); }
  function stopCam() {
    if (cam.stream) cam.stream.getTracks().forEach(function (t) { t.stop(); });
    cam.stream = null;
  }
  function startCam() {
    if (!canCam || cam.stream || cam.starting) return;
    cam.starting = true;
    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } }).then(function (stream) {
      cam.starting = false; cam.stream = stream; cam.refused = false;
      if (!onScan() || document.hidden) stopCam();
      P.render();
    }, function () { cam.starting = false; cam.refused = true; P.render(); });
  }
  // Has the phone already said yes? The phone app says so itself; a browser can be asked.
  function camAllowed() {
    if (P.app.on) return Promise.resolve(!!(P.app.info && P.app.info.camera));
    if (!navigator.permissions || !navigator.permissions.query) return Promise.resolve(false);
    return navigator.permissions.query({ name: 'camera' }).then(function (p) { return p.state === 'granted'; }, function () { return false; });
  }
  function autoCam() { if (canCam && !cam.stream) camAllowed().then(function (ok) { if (ok && onScan() && !document.hidden) startCam(); }); }
  // Put the picture in the frame after each draw, and let go of the camera whenever the app is out of sight.
  function showCam() {
    var v = document.querySelector('.v-Scan video');
    if (v && cam.stream && v.srcObject !== cam.stream) { v.srcObject = cam.stream; var p = v.play && v.play(); if (p && p.catch) p.catch(function () {}); }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (cam.stream) { stopCam(); P.render(); } } else if (onScan()) autoCam();
  });
  // What the frame shows, as a picture: the middle of the camera's view, cut to the frame's shape.
  function snap(video) {
    var vw = video.videoWidth, vh = video.videoHeight, a = video.clientWidth / Math.max(1, video.clientHeight);
    if (!vw || !vh) return Promise.reject(new Error('not_a_photo'));
    var w = vw / vh > a ? vh * a : vw, h = vw / vh > a ? vh : vw / a, cv = document.createElement('canvas');
    cv.width = Math.round(w); cv.height = Math.round(h);
    cv.getContext('2d').drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, cv.width, cv.height);
    return new Promise(function (resolve, reject) {
      cv.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error('not_a_photo')); }, 'image/jpeg', 0.92);
    });
  }

  // The photo is redrawn smaller before it leaves the phone. That keeps a scan cheap, and a redrawn picture
  // carries none of the camera's hidden details (where and when it was taken, which phone).
  function shrink(file) {
    function viaImage() {
      return new Promise(function (resolve, reject) {
        var img = new Image(), url = URL.createObjectURL(file);
        img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('not_a_photo')); };
        img.src = url;
      });
    }
    var loaded = window.createImageBitmap ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(viaImage) : viaImage();
    return loaded.then(function (img) {
      var k = Math.min(1, 1568 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      return new Promise(function (resolve, reject) {
        cv.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error('not_a_photo')); }, 'image/jpeg', 0.85);
      });
    });
  }

  var SAID = {
    not_a_card: 'That doesn’t look like a scorecard',
    not_a_photo: 'That photo couldn’t be opened',
    unreadable: 'Couldn’t read that one. Try it flat and well lit',
    reader_failed: 'Couldn’t read that one. Try it flat and well lit',
    too_big: 'That photo couldn’t be sent',
    slow_down: 'That’s all the scans for today. Type it in for now',
    offline: 'No connection. Type it in for now'
  };
  var UNAVAILABLE = 'Scanning isn’t available right now. Type it in for now';

  function where(ctx) {
    var a = ctx.args, st = ctx.state;
    if (a[0] === 'for') return { base: st.courses[a[1]] || null, tail: '/for/' + a[1], missing: !st.courses[a[1]] };
    // A new card for a library course that has one: a correction, which goes back to the course's page.
    if (a[0] === 'fix') return { base: st.courses[a[1]] || null, tail: '/fix/' + a[1], missing: !st.courses[a[1]], fixing: true };
    if (a[0] === 'named' && a[1]) return { base: null, tail: '/named/' + encodeURIComponent(a[1]), typed: a[1] };
    return { base: null, tail: '' };
  }

  P.views.scan = {
    // '#/scan/check' is its own screen; everything else under '#/scan' is the camera screen.
    tpl: function (ctx) { return ctx.args[0] === 'check' ? 'ScanCheck' : 'Scan'; },
    vals: function (ctx) {
      if (ctx.args[0] === 'check') return P.views.scancheck.vals(ctx);
      var ui = ctx.ui, w = where(ctx);
      if (w.missing) return { redirect: '#/play' };
      if (w.base && S.hasCard(w.base) && !w.fixing) return { redirect: '#/new/' + w.base.id };
      if (!ui.opened) { ui.opened = true; autoCam(); }
      setTimeout(showCam, 0);
      function pick(e) {
        var file = e.target.files && e.target.files[0];
        if (file) read(file);
      }
      // The shutter: with the camera live it takes the picture; the first time it asks the phone for the camera;
      // and where there is no camera to be had it opens the phone's own.
      function shoot() {
        if (ui.busy) return;
        var video = document.querySelector('.v-Scan video');
        if (cam.stream && video) {
          if (ui.snapping) return;
          ui.snapping = true;
          P.app.tick();
          return snap(video).then(function (blob) {
            ui.snapping = false;
            if (ui.still) URL.revokeObjectURL(ui.still);
            ui.still = URL.createObjectURL(blob);
            stills.push(ui.still);
            read(blob);
          }, function () { ui.snapping = false; ctx.set({ said: SAID.not_a_photo }); });
        }
        if (canCam && !cam.refused && !cam.starting) return startCam();
        var input = document.querySelector('.v-Scan input[capture]');
        if (input) input.click();
      }
      function read(file) {
        if (ui.busy) return;
        ctx.set({ busy: true, said: null });
        shrink(file).then(function (blob) {
          return P.lib.scan(blob).then(function (out) {
            // If the person has moved on to another screen while the card was being read, leave them there.
            if (!ctx.live() || !/^#\/scan/.test(location.hash)) { ui.busy = false; return; }
            drop();
            // `proof` comes only with a clean read, and vouches for its numbers exactly as read.
            S.scan = { course: out.course, unsure: out.unsure || [], photo: URL.createObjectURL(blob), back: '#/scan' + w.tail, base: w.base, typed: w.typed || '', fixing: !!w.fixing, proof: out.proof || null };
            ui.busy = false;
            if (ui.still) { URL.revokeObjectURL(ui.still); ui.still = null; }
            P.app.ok();
            ctx.go('#/scan/check', true);
          });
        }).catch(function (err) {
          if (!ctx.live() || !/^#\/scan/.test(location.hash)) { ui.busy = false; return; }
          if (ui.still) { URL.revokeObjectURL(ui.still); ui.still = null; }
          P.app.no();
          ctx.set({ busy: false, said: SAID[err && err.message] || UNAVAILABLE });
        });
      }
      return {
        title: ui.busy ? 'Reading the card' : (ui.said || (cam.stream ? 'Line up the scorecard' : 'Take a photo of the scorecard')),
        live: !!cam.stream && !ui.still, mock: !cam.stream && !ui.still, hasStill: !!ui.still, still: ui.still || '',
        shoot: shoot, shootLabel: cam.stream ? 'Take the photo' : 'Open the camera',
        titleColor: ui.said && !ui.busy ? AMBER : '#EAEAEA',
        heading: w.base ? w.base.name : 'Add a course',
        // No card to hand: a library course can be played without one, each hole's par given as it is played.
        canSkip: !!w.base && !w.fixing && !S.hasCard(w.base) && !ui.busy, skipHref: w.base ? S.openHref(w.base) : '',
        busy: !!ui.busy, controls: ui.busy ? 0.35 : 1, frame: ui.busy ? ctx.accent : '#EAEAEA',
        pick: pick,
        typeHref: w.fixing ? '#/edit/' + w.base.id : '#/add' + (w.base ? '/for/' + w.base.id : w.typed ? '/' + encodeURIComponent(w.typed) : '')
      };
    }
  };

  // Leaving the camera screen lets go of the camera.
  P.views.scan.leave = function () { stopCam(); stills.splice(0).forEach(function (u) { URL.revokeObjectURL(u); }); };

  // Which cells a flag from the server points at: "par 7", "index 12", "Blue 3", "par out", "Blue in".
  function marks(scan, tee) {
    var m = { par: {}, idx: {}, len: {}, parSum: {}, lenSum: {}, count: 0 }, name = (tee.name || '').toLowerCase();
    scan.unsure.forEach(function (flag) {
      var bits = /^(.*) (\d{1,2}|out|in|total)$/.exec(flag);
      if (!bits) return;
      var what = bits[1].toLowerCase(), n = bits[2], hole = Number(n) - 1, half = n === 'in' ? 1 : 0;
      if (what === 'par total') return;
      if (what === 'par') { if (isNaN(hole)) m.parSum[half] = true; else m.par[hole] = true; }
      else if (what === 'index') m.idx[hole] = true;
      else if (what === name || (!name && /^tee \d$/.test(what))) { if (isNaN(hole)) m.lenSum[half] = true; else m.len[hole] = true; }
    });
    return m;
  }

  P.views.scancheck = {
    tpl: 'ScanCheck',
    vals: function (ctx) {
      var st = ctx.state, ui = ctx.ui, scan = S.scan;
      if (!scan) return { redirect: '#/scan', title: '' };
      var c = scan.course, n = c.par.length, units = st.settings.units;
      if (ui.tee == null) ui.tee = scan.tee || 0;
      scan.tee = ui.tee = Math.min(ui.tee, c.tees.length - 1);
      if (scan.name == null) scan.name = scan.base ? scan.base.name : (c.name || scan.typed || '');
      var tee = c.tees[ui.tee], mark = marks(scan, tee), name = (scan.name || '').trim(), ok = name.length >= 2;
      var sum = function (list) { return list.reduce(function (t, v) { return t + (v || 0); }, 0); };
      var length = S.total(tee.m, 0, n, units), bits = ['Par ' + sum(c.par)];
      if (length) bits.push(L.fmtInt(length) + ' ' + S.unit(units));
      if (tee.name) bits.push(tee.name + ' tees');
      var doubts = scan.unsure.filter(function (f) { return f !== 'par total' && /^(.*) (\d{1,2}|out|in|total)$/.test(f); }).length;

      function save() {
        if (!ok) return;
        var out = L.cleanCourse({ name: name, par: c.par, si: c.si, tees: c.tees });
        if (out.error) return;
        var course = out.course, base = scan.base;
        course.id = base ? base.id : L.newId();
        course.mine = true;
        if (base) { course.name = base.name; course.lib = true; if (base.lat != null) { course.lat = base.lat; course.lng = base.lng; } }
        ctx.update(function (s) { s.courses[course.id] = course; });
        P.app.ok();
        // The proof goes too: if the numbers are still the ones read, the server can share the card at once.
        var to = base ? (scan.fixing ? { fix: base.id } : { for: base.id }) : {};
        P.lib.add(Object.assign({ src: 'scan' }, to, scan.proof ? { proof: scan.proof } : {}, course));
        drop();
        if (scan.fixing) ctx.back('#/course/' + course.id); else ctx.go('#/new/' + course.id, true);
      }
      var halves = [];
      for (var from = 0; from < n; from += 9) {
        var rows = [], k = from / 9, lens = tee.m ? tee.m.slice(from, from + 9) : [];
        for (var j = from; j < from + 9; j++) {
          rows.push({
            n: j + 1, href: '#/add/scanned/' + j, aria: 'Hole ' + (j + 1) + ', change',
            par: c.par[j], idx: c.si && c.si[j] != null ? c.si[j] : '', len: tee.m && tee.m[j] != null ? S.dist(tee.m[j], units) : '',
            parColor: mark.par[j] ? AMBER : '#EAEAEA', parLine: mark.par[j] ? DOTTED : '0',
            idxColor: mark.idx[j] ? AMBER : '#A0A0A3', idxLine: mark.idx[j] ? DOTTED : '0',
            lenColor: mark.len[j] ? AMBER : '#A0A0A3', lenLine: mark.len[j] ? DOTTED : '0'
          });
        }
        var whole = lens.length === 9 && lens.every(function (v) { return v != null; });
        halves.push({
          divider: from > 0, rows: rows, label: n === 9 ? 'Total' : (from === 0 ? 'Out' : 'In'),
          par: sum(c.par.slice(from, from + 9)), parColor: mark.parSum[k] ? AMBER : '#EAEAEA',
          len: whole ? L.fmtInt(sum(lens.map(function (v) { return S.dist(v, units); }))) : '', lenColor: mark.lenSum[k] ? AMBER : '#EAEAEA'
        });
      }
      return {
        title: 'Check the card', retakeHref: scan.back,
        notice: scan.fixing ? 'Saved on your phone. Other players see the change once it\u2019s confirmed.' : scan.base ? 'Saved on your phone, and sent on for other players.' : 'Saved on your phone. Other players see it once it\u2019s confirmed.',
        hasPhoto: !!scan.photo, photo: scan.photo || '',
        nameLocked: !!scan.base, nameOpen: !scan.base, name: scan.name || '',
        setName: function (e) { scan.name = e.target.value; ctx.set({}); },
        save: save, saveOff: !ok, saveOpacity: ok ? 1 : 0.4,
        line: bits.join(' · '), rated: S.rated(tee), unit: tee.m ? S.unit(units) : '',
        hasTees: c.tees.length > 1,
        tees: c.tees.map(function (t, i) {
          var on = i === ui.tee;
          return { label: t.name || 'Tee ' + (i + 1), dot: t.dot, on: on ? 'true' : 'false', fg: on ? '#EAEAEA' : '#8D8F96', line: on ? '#EAEAEA' : 'transparent', pick: function () { ctx.set({ tee: i }); } };
        }),
        halves: halves, halfCols: n === 18 ? 'minmax(0, 1fr) 1px minmax(0, 1fr)' : 'minmax(0, 1fr)',
        hasDoubts: doubts > 0, noteColor: doubts ? AMBER : '#6E6E72',
        note: doubts ? (doubts === 1 ? '1 number to check.' : doubts + ' numbers to check.') + ' Tap a hole to fix it.' : 'Tap a hole to change it.'
      };
    }
  };
})();
