// Runs in a browser at /snapall (see dev.mjs): opens each screen of the app with made-up data in a
// phone-sized frame, and posts its markup to /snap so scripts/boards.mjs can turn it into a design board.
(async function () {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const click = (d, text) => { const el = [...d.querySelectorAll('#app button, #app a')].find(e => e.innerText.trim() === text); if (el) el.click(); };
  const type = (d, k, v) => { const el = d.querySelector('[data-k="' + k + '"]'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const classic = w => w.P.update(s => { s.settings.scores = 'classic'; });
  // [board, demo data, address, something to do first]
  const LIST = [
    ['Welcome', 'none', '#/welcome'],
    ['WelcomeName', 'none', '#/welcome', (w, d) => { click(d, 'Get started'); type(d, 'name', 'Sam'); }],
    ['WelcomeHandicap', 'none', '#/welcome', (w, d) => { click(d, 'Get started'); type(d, 'name', 'Sam'); click(d, 'Next'); type(d, 'hcp', '12.4'); }],
    ['WelcomeDone', 'none', '#/welcome', (w, d) => { click(d, 'Get started'); type(d, 'name', 'Sam'); click(d, 'Next'); type(d, 'hcp', '12.4'); click(d, 'Next'); click(d, 'Not now'); }],
    ['WelcomePlace', 'none', '#/welcome', (w, d) => { click(d, 'Get started'); type(d, 'name', 'Sam'); click(d, 'Next'); type(d, 'hcp', '12.4'); click(d, 'Next'); }],
    ['HomeEmpty', 'new', '#/'], ['HomeOne', 'one', '#/'], ['Home', 'playing', '#/'], ['HomeIdle', 'all', '#/'],
    ['Rounds', 'all', '#/rounds'], ['RoundsEmpty', 'new', '#/rounds'], ['Handicap', 'all', '#/handicap'], ['HandicapEmpty', 'one', '#/handicap'],
    ['Courses', 'all', '#/courses'], ['CourseDetail', 'all', '#/course/riverside'],
    ['Settings', 'all', '#/settings'], ['About', 'all', '#/about'], ['WhatsNew', 'all', '#/whatsnew'],
    ['ChooseCourse', 'all', '#/play'], ['NewRound', 'all', '#/new/riverside'], ['NewRoundStableford', 'all', '#/new/riverside', (w, d) => click(d, 'Stableford')], ['Main', 'playing', '#/round'],
    ['MainStableford', 'stb', '#/round'], ['ScorecardStableford', 'stb', '#/card'], ['EditCard', 'all', '#/edit/riverside'],
    ['MainClassic', 'playing', '#/round', classic], ['EndRound', 'playing', '#/end'],
    ['Scorecard', 'all', '#/card/demo23'], ['ScorecardClassic', 'all', '#/card/demo23', classic], ['Summary', 'all', '#/summary/demo23'],
    ['Share', 'all', '#/share/demo23'], ['ShareGroup', 'all', '#/share/demo23/group'],
    ['AddCourse', 'all', '#/scan'],
    // The preview server's stand-in reader answers with a made-up card, so the check screen can be drawn.
    ['ScanReview', 'all', '#/scan', async (w, d) => {
      const cv = d.createElement('canvas'); cv.width = 800; cv.height = 500;
      const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
      const input = d.querySelector('#app input[capture]'), dt = new w.DataTransfer();
      dt.items.add(new w.File([blob], 'card.png', { type: 'image/png' }));
      input.files = dt.files; input.dispatchEvent(new w.Event('input', { bubbles: true }));
      // Headless browsers can run timers faster than real time, so each wait also makes a real request.
      for (let i = 0; i < 80 && w.location.hash !== '#/scan/check'; i++) { await fetch('/api/courses?q=waiting'); await sleep(100); }
    }],
    ['EnterPars', 'all', '#/add'],
    ['AddCard', 'all', '#/add/for/echunga'],
  ];
  for (const [name, mode, hash, first] of LIST) {
    const f = document.createElement('iframe');
    f.width = 390; f.height = 844; f.style.border = 0;
    document.body.appendChild(f);
    f.src = '/?demo=' + mode + hash;
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      const w = f.contentWindow;
      try { if (w.P && !w.location.search && w.document.getElementById('app').children.length) break; } catch (e) { /* still loading */ }
    }
    await sleep(700);
    const w = f.contentWindow, d = w.document;
    if (first) { await first(w, d); await sleep(400); }
    await d.fonts.ready;
    const tabs = d.getElementById('tabs');
    await fetch('/snap?name=' + name, { method: 'POST', body: JSON.stringify({ html: d.getElementById('app').innerHTML, tabs: tabs.hidden ? '' : tabs.innerHTML, address: hash }) });
    f.remove();
  }
  document.title = 'done';
})();
