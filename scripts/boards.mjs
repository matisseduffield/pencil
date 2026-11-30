// Makes the design boards from the app itself, so the design and the app are the same thing.
//   node dev.mjs                  (in another terminal)
//   open http://localhost:5198/snapall in a browser and wait for the tab title to say "done"
//   node scripts/boards.mjs
// /snapall saves each screen's markup to design/snap/. This turns each one into a board file in
// design/project/ and lays the boards out in canvas.json. design/ is what gets published to the artifact.
// The icon board has no snapshot and is left alone.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const snap = p => path.join(root, 'design/snap', p), out = p => path.join(root, 'design/project', p);

// Where an address in the app leads on the canvas.
const TO = [['#/rounds', 'Rounds'], ['#/handicap', 'Handicap'], ['#/courses', 'Courses'], ['#/course/', 'CourseDetail'], ['#/play', 'ChooseCourse'],
  ['#/new/', 'NewRound'], ['#/round', 'Main'], ['#/end', 'EndRound'], ['#/card', 'Scorecard'], ['#/summary', 'Summary'], ['#/share', 'Share'],
  ['#/settings', 'Settings'], ['#/about', 'About'], ['#/whatsnew', 'WhatsNew'], ['#/add', 'EnterPars'], ['#/edit', 'EnterPars'], ['#/welcome', 'Welcome'], ['#/', 'HomeIdle']];

// The app's own styles, with the page-level rules swapped for a fixed 390 x 844 frame.
function styles() {
  let css = fs.readFileSync(path.join(root, 'src/app.css'), 'utf8');
  css = css.replace(/@font-face\s*\{[^}]*\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  css = css.replace(/html\s*\{[^}]*\}/, '').replace(/body\s*\{[^}]*\}/, '').replace(/\.screen\s*\{[^}]*\}/, '').replace(/#tabs\s*\{[^}]*\}/, '');
  css = css.replace(/#tabs nav/g, '.tabs nav');
  for (const f of fs.readdirSync(path.join(root, 'src/views'))) {
    const m = /<style>([\s\S]*?)<\/style>/.exec(fs.readFileSync(path.join(root, 'src/views', f), 'utf8'));
    if (m) css += m[1];
  }
  return `body{margin:0;background:#171719}
.screen{box-sizing:border-box;width:100%;min-height:844px;padding:12px var(--px,20px) var(--pb,20px)}
.tabs{position:absolute;left:0;right:0;bottom:0;z-index:5;background:#121214;border-top:1px solid #2A2A2D}
${css.replace(/\n\s*\n/g, '\n').trim()}`;
}

function board(title, s, css) {
  const fix = html => html
    .replace(/href="(#\/[^"]*)"/g, (m, hash) => { const hit = TO.find(t => hash.startsWith(t[0])); return `href="${hit ? hit[1] : 'HomeIdle'}.dc.html"`; })
    .replace(/<img alt="" src="blob:[^"]*"[^>]*>/g, '').replace(/100dvh/g, '844px').replace(/env\(safe-area-inset-(top|bottom)\)/g, '0px');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600&amp;family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&amp;display=swap" rel="stylesheet">
<style>
${css}
</style>
</helmet>
<div style="width: 390px; height: 844px; position: relative; overflow: hidden; background: #171719; color: #EAEAEA; font-family: 'Hanken Grotesk', system-ui, sans-serif">
${fix(s.html)}
${s.tabs ? `<div class="tabs">${fix(s.tabs)}</div>` : ''}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":390,"height":844}}'>
// A picture of the real app with made-up data, made by scripts/boards.mjs. Change the app, not this file.
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
`;
}

// Rows of the canvas: [y, heading, [[board, title], ...]].
const ROWS = [
  [0, 'flow', 'The app: footer tabs', [['Home', 'Home, playing a round'], ['HomeIdle', 'Home, between rounds'], ['Rounds', 'Rounds'], ['Handicap', 'Handicap'], ['Courses', 'Courses'],
    ['CourseDetail', 'Course'], ['Settings', 'Settings (sliders on Home)'], ['About', 'About (Settings, About)'], ['WhatsNew', 'What’s new (from About)']]],
  [1300, 'round', 'Playing a round: tap + in the footer', [['ChooseCourse', 'Choose course (after +)'], ['NewRound', 'New round'], ['NewRoundStableford', 'New round, Stableford'], ['Main', 'Hole entry'], ['MainClassic', 'Hole entry, classic style'], ['MainStableford', 'Hole entry, Stableford'],
    ['EndRound', 'End round (hole menu)'], ['Scorecard', 'Scorecard'], ['ScorecardClassic', 'Scorecard, classic style'], ['ScorecardStableford', 'Scorecard, Stableford'], ['Summary', 'Round summary'],
    ['Share', 'Share: my card'], ['ShareGroup', 'Share: everyone']]],
  [2600, 'adding', 'Adding a course', [['AddCourse', 'Add a course: scan the card (Courses, Add)'], ['ScanReview', 'Check the scanned card'], ['EnterPars', 'Add a course: type it in'], ['AddCard', 'Type the card for a course that has none'], ['EditCard', 'Correct a card (Course, Edit the card)']]],
  [5500, 'extras', 'First launch', [['Welcome', 'Welcome'], ['WelcomeName', 'Welcome: your name'], ['WelcomeHandicap', 'Welcome: your handicap'], ['WelcomePlace', 'Welcome: courses near you'], ['WelcomeDone', 'Welcome: done'],
    ['HomeEmpty', 'Home, before any rounds'], ['HomeOne', 'Home, after one round'], ['RoundsEmpty', 'Rounds, before any rounds'], ['HandicapEmpty', 'Handicap, before 3 rounds']]],
];

const css = styles();
const canvas = JSON.parse(fs.readFileSync(out('canvas.json'), 'utf8'));
const keep = { 'Brand.dc.html': canvas.boards['Brand.dc.html'] };
canvas.boards = {}; canvas.order = [];
for (const [y, note, heading, list] of ROWS) {
  list.forEach(([name, title], i) => {
    const s = JSON.parse(fs.readFileSync(snap(name + '.json'), 'utf8'));
    fs.writeFileSync(out(name + '.dc.html'), board(title, s, css));
    canvas.boards[name + '.dc.html'] = { x: i * 470, y, w: 390, h: 844, title, is_interactive: true };
    canvas.order.push(name + '.dc.html');
  });
  canvas.notes[note] = { ...canvas.notes[note], x: 0, y: y - 300, text: heading, kind: 'title1', maxW: Math.max(840, list.length * 470 - 80) };
}
// ---- The website (site/), in a row to the right of the app: each page as a computer sees it and as a phone does. ----
// The pictures and fonts a page uses are files stored with the canvas; design/site-assets.json says where each one
// is. When a file in site/img or site/fonts changes, or a page uses a new one, store it again and update that list.
const assets = JSON.parse(fs.readFileSync(path.join(root, 'design/site-assets.json'), 'utf8'));
const asset = file => { if (!assets[file]) throw new Error(`${file} is not stored with the canvas: add it to design/site-assets.json`); return assets[file]; };

// The site's stylesheet for one width. A board cannot rely on the window's width, so the phone rules are
// written in for a phone board and left out of a computer one.
function siteCss(width, height) {
  let css = fs.readFileSync(path.join(root, 'site/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  css = css.replace(/url\("(\/fonts\/[^"]+)"\)/g, (m, file) => `url("${asset(file)}")`);
  css = css.replace(/:root\s*\{[^}]*\}/, '').replace(/html\s*\{[^}]*\}/, '').replace(/\bbody\s*\{/, '.site {');
  // Where the block that opens at `open` ends (just past its closing brace).
  const close = open => { let end = open + 1; for (let depth = 1; depth; end++) { if (css[end] === '{') depth++; else if (css[end] === '}') depth--; } return end; };
  // Movement tied to scrolling is left out: a board is a picture of the whole page at once, and anything
  // waiting to scroll into view would never appear on it.
  for (let at; (at = css.indexOf('@supports (animation-timeline')) >= 0;) css = css.slice(0, at) + css.slice(close(css.indexOf('{', at)));
  let out = '';
  for (let i = 0; ;) {
    const at = css.indexOf('@media', i);
    if (at < 0) { out += css.slice(i); break; }
    const open = css.indexOf('{', at), end = close(open), query = css.slice(at, open);
    const max = /max-width:\s*(\d+)px/.exec(query), min = /min-width:\s*(\d+)px/.exec(query);
    // A rule about width is settled here; any other (reduced motion, a pointer that can hover) is kept as it is.
    if (max || min) out += css.slice(i, at) + ((!max || width <= Number(max[1])) && (!min || width >= Number(min[1])) ? css.slice(open + 1, end - 1) : '');
    else out += css.slice(i, end);
    i = end;
  }
  // A board is not a window: "as tall as the window" becomes the board's height, and what the site pins to the
  // window's corner is pinned to the board's instead.
  out = out.replace(/100d?vh/g, height + 'px').replace(/position:\s*fixed/g, 'position: absolute');
  return 'body{margin:0;background:#171719}\n' + out.replace(/\n\s*\n/g, '\n').trim();
}

// [board, page file, title, width, height]. A height of "cut" pages is where the board stops: the page goes on.
const HOME = 'SiteHome', PHONE = 'Phone';
const SITE = [
  ['SiteHome', 'index.html', 'Website: home', 1280, 5676],
  ['SiteHomePhone', 'index.html', 'Website: home, on a phone', 390, 2015],
  ['SitePrivacy', 'privacy/index.html', 'Website: privacy (the top of a long page)', 1280, 5900, 'cut'],
  ['SitePrivacyPhone', 'privacy/index.html', 'Website: privacy, on a phone (the top)', 390, 8000, 'cut'],
  ['SiteTerms', 'terms/index.html', 'Website: terms (the top of a long page)', 1280, 2400, 'cut'],
  ['SiteTermsPhone', 'terms/index.html', 'Website: terms, on a phone (the top)', 390, 2400, 'cut'],
  ['SiteNotFound', '404.html', 'Website: page not found', 1280, 720],
  ['SiteNotFoundPhone', '404.html', 'Website: page not found, on a phone', 390, 844],
];
const SITE_X = 6600;

function siteBoard(name, file, title, w, h, cut) {
  const phone = w < 600 ? PHONE : '';
  const to = { '/': HOME, '/privacy/': 'SitePrivacy', '/terms/': 'SiteTerms' };
  const page = fs.readFileSync(path.join(root, 'site', file), 'utf8');
  const [, bodyClass, inner] = /<body(?: class="([^"]*)")?>([\s\S]*)<\/body>/.exec(page);
  const body = inner.trim()
    .replace(/src="(\/[^"]+)"/g, (m, src) => `src="${asset(src)}"`)
    .replace(/href="(\/[^"#]*)"/g, (m, href) => to[href] ? `href="${to[href]}${phone}.dc.html"` : `href="https://icant.golf${href}"`)
    .replace(/ loading="lazy"/g, '');
  // A computer page is as wide as its frame and as tall as it needs; a phone page is 390 wide. A cut page scrolls inside its frame.
  const size = (w < 600 || cut ? `width: ${w}px; ` : '') + (cut ? `height: ${h}px; overflow-y: auto; scrollbar-width: none; ` : `min-height: ${h}px; `);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
${siteCss(w, h)}
</style>
</helmet>
<div class="site${bodyClass ? ' ' + bodyClass : ''}" style="${size}position: relative; box-sizing: border-box; background: #171719; color: #EAEAEA; font-family: 'Hanken Grotesk', system-ui, sans-serif">
${body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
// A picture of the real website, made by scripts/boards.mjs from site/. Change the site, not this file.
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
`;
}

let siteX = SITE_X;
for (const [name, file, title, w, h, cut] of SITE) {
  fs.writeFileSync(out(name + '.dc.html'), siteBoard(name, file, title, w, h, cut));
  canvas.boards[name + '.dc.html'] = { x: siteX, y: 0, w, h, title, is_interactive: true, ...(w >= 600 && !cut ? { expand: 'fill' } : {}) };
  canvas.order.push(name + '.dc.html');
  siteX += w + 80;
}
canvas.notes.site = { ...canvas.notes.site, x: SITE_X, y: -300, text: 'The website: icant.golf', kind: 'title1', maxW: siteX - 80 - SITE_X };
canvas.notes.sitehow = { ...canvas.notes.sitehow,
  x: siteX - 80 - 1280 - 80 - 390, y: 1040, w: 420, fill: 'gray', size: 24,
  text: 'These boards are the real website\n\nEach page of icant.golf is here twice: as a computer shows it, and as a phone does. They are redrawn from the site’s own files whenever it changes.\n\nPrivacy and Terms are far longer than their boards: on a computer about 39,000 and 15,000 pixels tall. The boards show the top of each, which is where the layout is; press Play on one to scroll the rest.\n\nThe links at the foot of a page jump to that page’s board.',
};

canvas.boards['Brand.dc.html'] = keep['Brand.dc.html'];
canvas.order.push('Brand.dc.html');
delete canvas.notes.scan;
canvas.notes.howto = { ...canvas.notes.howto,
  x: 9 * 470, y: 0, w: 340, fill: 'gray', size: 24,
  text: 'These boards are the real app\n\nEvery phone screen here is a picture of the app itself, taken with made-up rounds. They are redrawn from the app whenever it changes, so the design and the app always match.\n\nTap a link on a board to jump to that screen. Buttons that change things only work in the app.\n\nFooter: Home, Rounds, + (new round), Handicap, Courses. Settings is the sliders icon at the top of Home.\n\n+ opens Choose course, then New round, then Start round goes to Hole entry. Finish round shows the Summary, and Done returns to Home.',
};
canvas.notes.data = { ...canvas.notes.data,
  x: 4 * 470, y: 2600, w: 420, fill: 'green', size: 24,
  text: 'Where course data comes from\n\n1. One shared library at icant.golf. The app searches it by name, or lists the nearest courses.\n\n2. The library starts with every named course OpenStreetMap has, with pars where its mappers added them. A course with a name but no card says “No card yet”: the first player to choose it types the card once, and everyone gets it.\n\n3. Type it in. Name, 9 or 18 holes, then par for each hole; index and length are optional. A course that is not in the library at all works on your phone straight away, and other people see it once it has been approved.\n\n4. Scan the card. One photo, read by Claude, back comes par, index and lengths for each tee. Plain arithmetic then checks it (the card’s own printed totals, lengths against pars), and any number in doubt is shown in amber to check before saving.\n\nWhen details are missing\n\nNo par: scores show in plain white; totals still add up.\n\nNo lengths or index: those lines are left out.\n\nNo rating or slope: the course counts as rated at its par for the handicap.',
};
fs.writeFileSync(out('canvas.json'), JSON.stringify(canvas, null, 2));
console.log(Object.keys(canvas.boards).length, 'boards');
