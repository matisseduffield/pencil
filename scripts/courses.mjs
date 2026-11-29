// Looking after the live course library from this computer. Run from the pencil folder, in a terminal where
// wrangler is signed in to Cloudflare.
//   node scripts/courses.mjs pending              courses players have added that are waiting to be approved
//   node scripts/courses.mjs approve <id> ...     show them to everyone
//   node scripts/courses.mjs reject <id> ...      keep them hidden for good
//   node scripts/courses.mjs find <text>          look a course up by name (any status), with its card
//   node scripts/courses.mjs clear <id>           take a wrong card off a course, so the next player can add it again
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [what, ...rest] = process.argv.slice(2);
const sql = v => "'" + String(v).replace(/'/g, "''") + "'";

// The command goes through the Windows shell inside double quotes, so it must hold no double quote and no
// percent sign. Everything below is written to keep to that.
function run(command) {
  if (/["%]/.test(command)) throw new Error('This command cannot be passed safely: ' + command);
  const win = process.platform === 'win32';
  const out = execFileSync(win ? 'npx.cmd' : 'npx', ['--yes', 'wrangler@4', 'd1', 'execute', 'pencil', '--remote', '--json', '--command', win ? '"' + command + '"' : command, '--config', path.join(root, 'worker/wrangler.toml')],
    { encoding: 'utf8', env: { ...process.env, CI: 'true' }, shell: win });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
function show(rows) {
  if (!rows.length) return console.log('Nothing.');
  for (const r of rows) {
    const c = JSON.parse(r.data), par = c.par.reduce((t, p) => t + p, 0);
    console.log(`${r.id}  ${r.status.padEnd(3)}  ${r.created}  ${r.src.padEnd(8)}  ${c.name}  (${c.par.length ? c.par.length + ' holes, par ' + par : 'no card'})`);
    if (what === 'find' && c.par.length) console.log('    par ' + c.par.join(' ') + (c.si ? '\n    idx ' + c.si.map(v => v ?? '-').join(' ') : ''));
  }
}
const ids = () => {
  const list = rest.filter(id => /^[A-Za-z0-9]{1,40}$/.test(id));
  if (!list.length || list.length !== rest.length) { console.error('Give one or more course ids (letters and digits only).'); process.exit(1); }
  return list.map(sql).join(', ');
};

if (what === 'pending') show(run("SELECT id, status, src, created, data FROM courses WHERE status = 'new' ORDER BY created, id"));
else if (what === 'approve') { run(`UPDATE courses SET status = 'ok' WHERE status != 'ok' AND id IN (${ids()})`); console.log('Approved.'); }
else if (what === 'reject') { run(`UPDATE courses SET status = 'no' WHERE status = 'new' AND id IN (${ids()})`); console.log('Rejected.'); }
else if (what === 'find' && rest.length) show(run(`SELECT id, status, src, created, data FROM courses WHERE instr(name_lc, ${sql(rest.join(' ').toLowerCase().replace(/["%]/g, ''))}) > 0 ORDER BY name_lc LIMIT 40`));
else if (what === 'clear' && rest.length === 1) {
  const row = run(`SELECT id, data FROM courses WHERE id IN (${ids()})`)[0];
  if (!row) { console.error('No such course.'); process.exit(1); }
  // The empty card is put together by the database, which keeps double quotes out of the command.
  run(`UPDATE courses SET holes = 0, data = json_object('name', json_extract(data, '$.name'), 'par', json_array(), 'si', NULL, 'tees', json_array(json_object('name', '', 'dot', '#EAEAEA', 'm', NULL, 'rating', NULL, 'slope', NULL))) WHERE id = ${sql(row.id)}`);
  console.log(`Cleared the card on ${JSON.parse(row.data).name}. It says "No card yet" again.`);
} else console.log('Usage: node scripts/courses.mjs pending | approve <id>... | reject <id>... | find <text> | clear <id>');
