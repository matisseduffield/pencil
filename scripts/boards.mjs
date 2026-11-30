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
  canvas.notes[note] = { x: 0, y: y - 300, text: heading, kind: 'title1', maxW: Math.max(840, list.length * 470 - 80) };
}
canvas.boards['Brand.dc.html'] = keep['Brand.dc.html'];
canvas.order.push('Brand.dc.html');
delete canvas.notes.scan;
canvas.notes.howto = {
  x: 9 * 470, y: 0, w: 340, fill: 'gray', size: 'm',
  text: 'These boards are the real app\n\nEvery phone screen here is a picture of the app itself, taken with made-up rounds. They are redrawn from the app whenever it changes, so the design and the app always match.\n\nTap a link on a board to jump to that screen. Buttons that change things only work in the app.\n\nFooter: Home, Rounds, + (new round), Handicap, Courses. Settings is the sliders icon at the top of Home.\n\n+ opens Choose course, then New round, then Start round goes to Hole entry. Finish round shows the Summary, and Done returns to Home.',
};
canvas.notes.data = {
  x: 4 * 470, y: 2600, w: 420, fill: 'green', size: 'm',
  text: 'Where course data comes from\n\n1. One shared library at icant.golf. The app searches it by name, or lists the nearest courses.\n\n2. The library starts with every named course OpenStreetMap has, with pars where its mappers added them. A course with a name but no card says “No card yet”: the first player to choose it types the card once, and everyone gets it.\n\n3. Type it in. Name, 9 or 18 holes, then par for each hole; index and length are optional. A course that is not in the library at all works on your phone straight away, and other people see it once it has been approved.\n\n4. Scan the card. One photo, read by Claude, back comes par, index and lengths for each tee. Plain arithmetic then checks it (the card’s own printed totals, lengths against pars), and any number in doubt is shown in amber to check before saving.\n\nWhen details are missing\n\nNo par: scores show in plain white; totals still add up.\n\nNo lengths or index: those lines are left out.\n\nNo rating or slope: the course counts as rated at its par for the handicap.',
};
fs.writeFileSync(out('canvas.json'), JSON.stringify(canvas, null, 2));
console.log(Object.keys(canvas.boards).length, 'boards');
