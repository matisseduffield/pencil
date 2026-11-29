// One-off: turns the design boards in design/ into view templates in src/views/.
// It was run once on 2026-11-29; the files in src/views/ have been edited by hand since,
// so running it again would throw that work away. It refuses unless given --force.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.join(here, '../design/project'), to = path.join(here, '../src/views');
if (fs.existsSync(to) && fs.readdirSync(to).length && !process.argv.includes('--force')) {
  console.error('src/views/ already has files. Pass --force to overwrite them.');
  process.exit(1);
}
fs.mkdirSync(to, { recursive: true });

const ROUTES = {
  Home: '#/', HomeIdle: '#/', HomeEmpty: '#/', Rounds: '#/rounds', Handicap: '#/handicap', HandicapEmpty: '#/handicap',
  Courses: '#/courses', CourseDetail: '#/course', Settings: '#/settings', About: '#/about', WhatsNew: '#/whatsnew',
  ChooseCourse: '#/play', NewRound: '#/new', Main: '#/round', Scorecard: '#/card', ScorecardClassic: '#/card',
  Summary: '#/summary', EndRound: '#/end', AddCourse: '#/add', EnterPars: '#/add', ScanReview: '#/add', Welcome: '#/welcome',
};
const SKIP = new Set(['Brand', 'ScorecardClassic', 'ShareCard', 'AddCourse', 'ScanReview']);

for (const file of fs.readdirSync(from).filter(f => f.endsWith('.dc.html'))) {
  const name = file.replace('.dc.html', '');
  if (SKIP.has(name)) continue;
  const src = fs.readFileSync(path.join(from, file), 'utf8');
  let body = src.slice(src.indexOf('<x-dc>') + 6, src.indexOf('</x-dc>'));
  const helmet = /<helmet>([\s\S]*?)<\/helmet>/.exec(body);
  body = body.replace(/<helmet>[\s\S]*?<\/helmet>/, '').trim();

  // Per-board rules, scoped to this view. The score marks and page rules are shared, in app.css.
  let css = '';
  const style = helmet && /<style>([\s\S]*?)<\/style>/.exec(helmet[1]);
  if (style) {
    for (const rule of style[1].split('}')) {
      const [sel, decl] = rule.split('{');
      if (!decl || !sel.trim()) continue;
      const s = sel.trim();
      if (s === 'body' || s === 'a' || s === 'a:hover' || /^\.mk(-\w)?$/.test(s) || s === '.noscroll' || s.startsWith('.noscroll::')) continue;
      css += s.split(',').map(x => `.v-${name} ${x.trim()}`).join(',') + '{' + decl.trim() + '}\n';
    }
  }

  // The tab bar is drawn once by the app, not by each view.
  body = body.replace(/\s*<nav aria-label="Main"[\s\S]*?<\/nav>/, '');

  // The 390 x 844 frame becomes a full-height page; its side and bottom padding become variables.
  body = body.replace(/^<div([^>]*?)style="width: 390px; height: 844px; box-sizing: border-box; ([^"]*)"/, (m, pre, rest) => {
    let vars = '';
    rest = rest.replace(/;? ?padding: 12px (\d+)px (\d+)px/, (mm, px, pb) => { vars = `--px: ${px}px; --pb: ${pb}px; `; return ''; });
    rest = rest.replace(/font-family: 'Hanken Grotesk', system-ui, sans-serif;? ?/, '').replace(/background: #171719; color: #EAEAEA;? ?/, '');
    return `<div${pre}class="screen v-${name}" style="${vars}${rest.trim()}"`;
  });

  body = body.replace(/href="(\w+)\.dc\.html"/g, (m, b) => `href="${ROUTES[b] || '#/'}"`);
  body = body.replace(/ hint-placeholder-(count|val)="[^"]*"/g, '');

  fs.writeFileSync(path.join(to, name + '.html'), (css ? `<style>\n${css}</style>\n` : '') + body + '\n');
  console.log(name, body.length);
}
