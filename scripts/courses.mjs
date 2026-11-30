// Looking after the live course library from this computer. Run from the pencil folder, in a terminal where
// wrangler is signed in to Cloudflare.
//   node scripts/courses.mjs pending              courses players have added that are waiting to be approved, and how many corrections wait
//   node scripts/courses.mjs approve <id> ...     show them to everyone
//   node scripts/courses.mjs reject <id> ...      keep them hidden for good
//   node scripts/courses.mjs find <text>          look a course up by name (any status), with its card
//   node scripts/courses.mjs clear <id>           take a wrong card off a course, so the next player can add it again
//   node scripts/courses.mjs fixes                corrections players have sent for cards already in the library, with what differs
//   node scripts/courses.mjs accept <fix id>      put a correction in place for everyone (other corrections for that course are dropped)
//   node scripts/courses.mjs drop <fix id> ...    throw corrections away
//   node scripts/courses.mjs history <id>         every card a course has had, oldest first, and when each was replaced
//   node scripts/courses.mjs undo <id>            put back the card a course had before its last change
import { execFileSync } from 'node:child_process';
import L from '../src/lib.js';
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
    if (what === 'find' && r.card_src) console.log(`    card from ${r.card_src}${r.card_at ? ', ' + r.card_at : ''}${r.card_url ? ', ' + r.card_url : ''}`);
    if (what === 'find' && c.par.length) console.log('    par ' + c.par.join(' ') + (c.si ? '\n    idx ' + c.si.map(v => v ?? '-').join(' ') : ''));
  }
}
const ids = () => {
  const list = rest.filter(id => /^[A-Za-z0-9]{1,40}$/.test(id));
  if (!list.length || list.length !== rest.length) { console.error('Give one or more course ids (letters and digits only).'); process.exit(1); }
  return list.map(sql).join(', ');
};

// What differs between the card as it stands and a correction, in a line or two. Everything a player could
// have changed is compared, so "no difference" means exactly that.
function differs(now, next) {
  const out = [], show = v => v ?? '-';
  const changed = (a, b) => Array.from({ length: Math.max((a || []).length, (b || []).length) }, (_, i) => i)
    .filter(i => ((a || [])[i] ?? null) !== ((b || [])[i] ?? null)).map(i => `${i + 1}: ${show((a || [])[i])} -> ${show((b || [])[i])}`);
  if (now.name !== next.name) out.push(`NAME  ${now.name} -> ${next.name}`);
  if (now.par.length !== next.par.length) out.push(`${now.par.length} holes -> ${next.par.length} holes`);
  const par = changed(now.par, next.par), si = changed(now.si, next.si);
  if (par.length) out.push('par  ' + par.join(', '));
  if (si.length) out.push('index  ' + (si.length > 9 ? si.length + ' holes differ' + (next.si ? '' : ' (the correction has none)') : si.join(', ')));
  for (let k = 0; k < Math.max(now.tees.length, next.tees.length); k++) {
    const was = now.tees[k] || {}, t = next.tees[k] || {}, name = t.name || was.name || 'tee ' + (k + 1), m = changed(was.m, t.m);
    if (!now.tees[k] || !next.tees[k]) { out.push(`${name}: ${now.tees[k] ? 'removed' : 'added'}`); continue; }
    if ((was.name || '') !== (t.name || '')) out.push(`TEE NAME  ${show(was.name || null)} -> ${show(t.name || null)}`);
    if ((was.dot || '') !== (t.dot || '')) out.push(`${name} colour  ${was.dot} -> ${t.dot}`);
    if (m.length) out.push(`${name} metres  ` + (m.length > 6 ? m.length + ' holes differ' + (t.m ? '' : ' (the correction has none)') : m.join(', ')));
    if ((was.rating ?? null) !== (t.rating ?? null)) out.push(`${name} rating  ${show(was.rating)} -> ${show(t.rating)}`);
    if ((was.slope ?? null) !== (t.slope ?? null)) out.push(`${name} slope  ${show(was.slope)} -> ${show(t.slope)}`);
  }
  return out.length ? out : ['no difference'];
}

if (what === 'pending') {
  show(run("SELECT id, status, src, created, data FROM courses WHERE status = 'new' ORDER BY created, id"));
  const n = run('SELECT COUNT(*) AS n FROM fixes')[0].n;
  if (n) console.log(`${n} correction${n === 1 ? '' : 's'} waiting: node scripts/courses.mjs fixes`);
}
else if (what === 'fixes') {
  const rows = run('SELECT f.id, f.created, f.data AS next, c.data AS now, c.status FROM fixes f JOIN courses c ON c.id = f.course ORDER BY f.created, f.id');
  if (!rows.length) console.log('Nothing.');
  for (const r of rows) {
    console.log(`${r.id}  ${r.created}  ${JSON.parse(r.now).name}${r.status === 'new' ? '  (not yet approved)' : ''}`);
    for (const line of differs(JSON.parse(r.now), JSON.parse(r.next))) console.log('    ' + line);
  }
}
else if (what === 'accept' && rest.length === 1) {
  const fix = run(`SELECT id, course FROM fixes WHERE id IN (${ids()})`)[0];
  if (!fix) { console.error('No such correction.'); process.exit(1); }
  // The database copies the card across itself, which keeps double quotes out of the command.
  const data = `(SELECT data FROM fixes WHERE id = ${sql(fix.id)})`;
  // The search text follows the name, which a correction can change on a course still waiting to be approved.
  const now = run(`SELECT json_extract(${data}, '$.name') AS name, aka, place FROM courses WHERE id = ${sql(fix.course)}`)[0];
  const find = L.searchKey([now.name, now.aka, now.place].filter(Boolean).join(' '));
  run(`UPDATE courses SET data = ${data}, name = json_extract(${data}, '$.name'), name_lc = lower(json_extract(${data}, '$.name')), find = ${sql(find)}, holes = json_array_length(${data}, '$.par'), src = src || '+fix', card_src = 'user', card_url = NULL, card_at = date('now') WHERE id = ${sql(fix.course)}`);
  run(`DELETE FROM fixes WHERE course = ${sql(fix.course)}`);
  console.log('Accepted. The corrected card is the one in the library now.');
}
else if (what === 'drop') { run(`DELETE FROM fixes WHERE id IN (${ids()})`); console.log('Dropped.'); }
else if (what === 'approve') { run(`UPDATE courses SET status = 'ok' WHERE status != 'ok' AND id IN (${ids()})`); console.log('Approved.'); }
else if (what === 'reject') { run(`UPDATE courses SET status = 'no' WHERE status = 'new' AND id IN (${ids()})`); console.log('Rejected.'); }
else if (what === 'find' && rest.length) {
  // The same search the app makes: every word, anywhere in the name, the other names or the town.
  const words = L.searchKey(rest.join(' ')).split(' ').filter(Boolean);
  show(run(`SELECT id, status, src, created, data, card_src, card_url, card_at FROM courses WHERE ${words.map(w => `instr(find, ${sql(w)}) > 0`).join(' AND ') || '1 = 0'} ORDER BY name_lc LIMIT 40`));
}
else if (what === 'history' && rest.length === 1) {
  const rows = run(`SELECT n, at, name, holes, status, card_src, card_url, card_at, data FROM history WHERE course IN (${ids()}) ORDER BY n`);
  if (!rows.length) console.log('Nothing has changed on that course since history began (30 November 2026).');
  for (const r of rows) {
    const c = JSON.parse(r.data), par = (c.par || []).reduce((t, p) => t + p, 0);
    console.log(`${String(r.n).padStart(5)}  until ${r.at}  ${r.status.padEnd(3)}  ${r.name}  (${r.holes ? r.holes + ' holes, par ' + par + ', from ' + (r.card_src || '?') + (r.card_at ? ' ' + r.card_at : '') : 'no card'})`);
    if (r.holes) console.log('       par ' + c.par.join(' ') + (c.si ? '\n       idx ' + c.si.map(v => v ?? '-').join(' ') : ''));
  }
}
else if (what === 'undo' && rest.length === 1) {
  const last = run(`SELECT n, name, at FROM history WHERE course IN (${ids()}) ORDER BY n DESC LIMIT 1`)[0];
  if (!last) { console.error('Nothing to undo: that course has not changed since history began.'); process.exit(1); }
  const was = col => `(SELECT ${col} FROM history WHERE n = ${Number(last.n)})`;
  const place = run(`SELECT aka, place FROM courses WHERE id IN (${ids()})`)[0];
  if (!place) { console.error('No such course.'); process.exit(1); }
  const find = L.searchKey([last.name, place.aka, place.place].filter(Boolean).join(' '));
  // What it is now goes into the history first (the database does that), so an undo can itself be undone.
  run(`UPDATE courses SET data = ${was('data')}, name = ${was('name')}, name_lc = lower(${was('name')}), find = ${sql(find)}, holes = ${was('holes')}, status = ${was('status')}, card_src = ${was('card_src')}, card_url = ${was('card_url')}, card_at = ${was('card_at')} WHERE id IN (${ids()})`);
  console.log(`Put back ${last.name} as it was until ${last.at}. If the change came from an import, the next import makes it again unless worker/cards or the map has changed.`);
}
else if (what === 'clear' && rest.length === 1) {
  const row = run(`SELECT id, data FROM courses WHERE id IN (${ids()})`)[0];
  if (!row) { console.error('No such course.'); process.exit(1); }
  // The empty card is put together by the database, which keeps double quotes out of the command.
  run(`UPDATE courses SET holes = 0, card_src = NULL, card_url = NULL, card_at = NULL, data = json_object('name', json_extract(data, '$.name'), 'par', json_array(), 'si', NULL, 'tees', json_array(json_object('name', '', 'dot', '#EAEAEA', 'm', NULL, 'rating', NULL, 'slope', NULL))) WHERE id = ${sql(row.id)}`);
  console.log(`Cleared the card on ${JSON.parse(row.data).name}. It says "No card yet" again.`);
} else console.log('Usage: node scripts/courses.mjs pending | approve <id>... | reject <id>... | find <text> | clear <id> | fixes | accept <fix id> | drop <fix id>... | history <id> | undo <id>');
