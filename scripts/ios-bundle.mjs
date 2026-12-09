// Makes the iPhone app's copy of the screens, ios/bundle/web, from web/ (run `node scripts/build.mjs` first),
// and checks it. The iPhone app must hold nothing that is only for another phone or another store, so the
// build stops if a file it has not been told about turns up, or if any word on the list below is in the copy.
//   node scripts/ios-bundle.mjs               make ios/bundle/web and check it (run before xcodegen)
//   node scripts/ios-bundle.mjs --check DIR   check a folder, such as the one inside a built app
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['index.html', 'app.css', 'app.js', 'lib.js', 'oops.js', 'fonts/hanken-grotesk-latin.woff2', 'fonts/hanken-grotesk-latin-ext.woff2',
  'fonts/source-serif-4-latin.woff2', 'fonts/OFL-hanken-grotesk.txt', 'fonts/OFL-source-serif-4.txt'];
const FORBIDDEN = ['android', '.apk', 'google play', 'play store', 'github', 'pencil-releases', 'updater', 'install_packages', 'webview'];

function list(dir, base = '') {
  return fs.readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? list(dir, base + e.name + '/') : [base + e.name]);
}
function check(dir) {
  const found = list(dir).sort(), wanted = FILES.slice().sort(), problems = [];
  for (const f of found) if (!wanted.includes(f)) problems.push('a file the script was not told about: ' + f);
  for (const f of wanted) if (!found.includes(f)) problems.push('missing: ' + f);
  for (const f of found.filter(f => /\.(html|css|js)$/.test(f))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8').toLowerCase();
    for (const word of FORBIDDEN) if (text.includes(word)) problems.push(`"${word}" is in ${f}`);
  }
  if (problems.length) { console.error('The iPhone copy is not right:\n  ' + problems.join('\n  ')); process.exit(1); }
  console.log(`checked ${found.length} files in ${path.relative(root, dir) || dir}`);
}

const at = process.argv.indexOf('--check');
if (at >= 0) check(path.resolve(process.argv[at + 1]));
else {
  const from = path.join(root, 'web'), to = path.join(root, 'ios', 'bundle', 'web');
  if (!fs.existsSync(path.join(from, 'index.html'))) { console.error('web/ is not built: run node scripts/build.mjs'); process.exit(1); }
  fs.rmSync(to, { recursive: true, force: true });
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.copyFileSync(path.join(from, f), path.join(to, f));
  }
  check(to);
}
