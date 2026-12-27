// Builds the course library for a country: every named golf course on OpenStreetMap, with its place, its
// website and other names, and its card where mappers have added the holes; then the cards copied from
// clubs' own websites (worker/cards/<country>.json) laid over the top. Courses drawn with no name go into the
// `spots` table instead, only as places a course a player adds can be matched to (worker/place.mjs).
//   node scripts/osm-import.mjs AU NZ            -> worker/seed/osm-AU.sql, osm-NZ.sql (and a summary)
//   node scripts/osm-import.mjs AU --fresh       ask the map again instead of using the answer saved this week
// then load a file into the live database from a Terminal tab where wrangler is signed in:
//   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\seed\osm-AU.sql --config worker\wrangler.toml
//
// The map data is © OpenStreetMap contributors, under the Open Database License. Using it makes the course
// library open data too: see docs/notes.md, "The course library is open data".
// Loading again is safe. What a load may and may not change is written above toSql() in scripts/osm.mjs,
// and whatever it replaces is kept in the database's `history` table.
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, toSql } from './osm.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const WEEK = 7 * 86400000;

// A whole country can take the map ten minutes to answer, longer than fetch() waits, so this asks by hand.
function post(url, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body), 'user-agent': 'pencil-course-import/1.0' } }, res => {
      const parts = [];
      res.on('data', d => parts.push(d));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(url + ' answered ' + res.statusCode));
        const text = Buffer.concat(parts).toString('utf8');
        // A busy map answers 200 with an XML page saying why: pass the reason on.
        try { resolve(JSON.parse(text)); } catch (e) { reject(new Error(url + ': ' + ((/<remark>([^<]*)/.exec(text) || /<p>([^<]*)/.exec(text) || [])[1] || text.slice(0, 200)).trim())); }
      });
    });
    req.setTimeout(15 * 60000, () => req.destroy(new Error(url + ' took too long')));
    req.on('error', reject);
    req.end(body);
  });
}

async function overpass(query) {
  let last;
  // Round the servers, waiting longer each time: a busy one is usually free again in a minute or two.
  for (let round = 0; round < 4; round++) {
    for (const url of SERVERS) {
      try { return await post(url, 'data=' + encodeURIComponent(query)); } catch (e) { last = e; console.error(String(e.message || e).slice(0, 300)); }
      await new Promise(r => setTimeout(r, 8000));
    }
    await new Promise(r => setTimeout(r, 60000 * (round + 1)));
  }
  throw last;
}

// The country's courses and holes, in one question to the map. A big country is asked state by state (the
// map gives up on a whole one), and a course drawn across a border, which both states answer with, is kept once.
const BY_STATE = {
  US: 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '),
  CA: 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '),
};
const ask = area => `[out:json][timeout:600];
${area}->.a;
.a out ids;
nwr["leisure"="golf_course"](area.a);
out tags bb;
way["golf"="hole"]["ref"](area.a);
out tags geom;`;
async function fetchCountry(code) {
  // A country is the area the map gives its code; a territory with a code of its own (Hong Kong, Puerto Rico,
  // Jersey) is drawn at a lower level than a country, so any boundary with the code will do.
  if (!BY_STATE[code]) {
    const all = await overpass(ask(`(area["ISO3166-1"="${code}"][admin_level=2];area["ISO3166-1"="${code}"]["boundary"="administrative"];)`));
    const areas = all.elements.filter(e => e.type === 'area').length;
    console.error(`${code}: ${areas ? all.elements.length - areas : 'the map has no such country'}`);
    return { elements: all.elements.filter(e => e.type !== 'area'), areas };
  }
  const seen = new Set(), elements = [], missing = [];
  for (const st of BY_STATE[code]) {
    const part = await stateAnswer(`${code}-${st}`);
    if (!part.elements.some(e => e.type === 'area')) { missing.push(st); console.error(`${code}-${st}: the map has no such state`); continue; }
    for (const e of part.elements) { if (e.type === 'area') continue; const k = e.type + e.id; if (!seen.has(k)) { seen.add(k); elements.push(e); } }
    console.error(`${code}-${st}: ${part.elements.length}`);
  }
  if (missing.length > BY_STATE[code].length / 10) throw new Error(`${code}: the map has no ${missing.join(', ')}`);
  return { elements, missing };
}

// One state's answer, kept in .cache/osm-US-CA.json and so on: the fetch workflow asks for states one job at a
// time (node scripts/osm-import.mjs US-CA --fetch-only), and building the country then uses what it saved.
async function stateAnswer(st, fresh) {
  const file = path.join(root, '.cache', `osm-${st}.json`);
  if (!fresh && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const part = await overpass(ask(`area["ISO3166-2"="${st}"]`));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(part));
  await new Promise(r => setTimeout(r, 5000));
  return part;
}

// The map's answer is kept for a week (in .cache, which is not committed), so adding a club's card and
// building again does not ask the map each time.
async function answer(code, fresh) {
  const file = path.join(root, '.cache', `osm-${code}.json`);
  if (!fresh && fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < WEEK) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const data = await fetchCountry(code);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

// A course that two countries' answers both hold belongs to one of them: a territory with its own code lies
// inside its country on the map (Hong Kong in China, Réunion in France, Åland in Finland), and a course drawn
// across a border is in both. It goes to the smaller answer (the territory, not the country around it), and one
// already in the library under another country (worker/seed) stays there. Gives the ids `code` must leave alone.
let owners = null;
function elsewhere(code) {
  if (!owners) {
    owners = new Map();
    const dir = path.join(root, '.cache'), sizes = new Map(), held = new Map();
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const m = /^osm-([A-Z]{2})\.json$/.exec(f);
      if (!m) continue;
      const ids = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).elements.filter(e => e.tags && e.tags.leisure === 'golf_course').map(e => e.type + e.id);
      sizes.set(m[1], ids.length);
      for (const id of ids) { if (!held.has(id)) held.set(id, []); held.get(id).push(m[1]); }
    }
    for (const [id, codes] of held) if (codes.length > 1) owners.set(id, codes.sort((a, b) => sizes.get(a) - sizes.get(b) || a.localeCompare(b))[0]);
    const seeds = path.join(root, 'worker/seed');
    for (const f of fs.existsSync(seeds) ? fs.readdirSync(seeds) : []) {
      const m = /^osm-([A-Z]{2})\.sql$/.exec(f);
      if (!m || sizes.has(m[1])) continue;
      for (const x of fs.readFileSync(path.join(seeds, f), 'utf8').matchAll(/^INSERT INTO incoming VALUES \('osm([nwr])(\d+)/gm)) owners.set({ n: 'node', w: 'way', r: 'relation' }[x[1]] + x[2], m[1]);
    }
  }
  const skip = new Set();
  for (const [id, owner] of owners) if (owner !== code) skip.add(id);
  return skip;
}

const args = process.argv.slice(2), fresh = args.includes('--fresh'), fetchOnly = args.includes('--fetch-only'), codes = args.filter(a => /^[A-Za-z]{2}$/.test(a));
for (const st of args.filter(a => /^[A-Za-z]{2}-[A-Za-z]{2}$/.test(a))) await stateAnswer(st.toUpperCase(), fresh);
if (!codes.length && args.some(a => /^[A-Za-z]{2}-[A-Za-z]{2}$/.test(a))) process.exit(0);
if (!codes.length) { console.error('Give one or more country codes, for example: AU NZ'); process.exit(1); }
const today = new Date().toISOString().slice(0, 10);
for (const code of codes.map(c => c.toUpperCase())) {
  if (fetchOnly) { await answer(code, fresh); continue; }
  const cardsFile = path.join(root, `worker/cards/${code}.json`);
  const cards = fs.existsSync(cardsFile) ? JSON.parse(fs.readFileSync(cardsFile, 'utf8')) : [];
  const data = await answer(code, fresh), skip = elsewhere(code);
  const built = build({ ...data, elements: data.elements.filter(e => !skip.has(e.type + e.id)) }, code, cards, today);
  const lines = [`-- Golf courses for ${code}, made ${today} by scripts/osm-import.mjs from OpenStreetMap and worker/cards/${code}.json.`,
    '-- Map data © OpenStreetMap contributors, Open Database License 1.0.', ...toSql(built, today)];
  fs.mkdirSync(path.join(root, 'worker/seed'), { recursive: true });
  fs.writeFileSync(path.join(root, `worker/seed/osm-${code}.sql`), lines.join('\n') + '\n');
  // What was left out by name goes in a file beside the load, to be read through; the summary only counts it.
  if (built.report.left.length) fs.writeFileSync(path.join(root, `.cache/left-${code}.txt`), built.report.left.join('\n') + '\n');
  console.log(JSON.stringify({ ...built.report, left: built.report.left.length }, null, 1));
}
