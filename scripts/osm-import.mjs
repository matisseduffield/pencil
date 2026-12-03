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
// library open data too: see README, "The course library is open data".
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
        try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch (e) { reject(e); }
      });
    });
    req.setTimeout(15 * 60000, () => req.destroy(new Error(url + ' took too long')));
    req.on('error', reject);
    req.end(body);
  });
}

async function overpass(query) {
  let last;
  for (const url of SERVERS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await post(url, 'data=' + encodeURIComponent(query)); } catch (e) { last = e; }
      await new Promise(r => setTimeout(r, 8000));
    }
  }
  throw last;
}

// The map's answer is kept for a week (in .cache, which is not committed), so adding a club's card and
// building again does not ask the map each time.
async function answer(code, fresh) {
  const file = path.join(root, '.cache', `osm-${code}.json`);
  if (!fresh && fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < WEEK) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const data = await overpass(`[out:json][timeout:600];
area["ISO3166-1"="${code}"][admin_level=2]->.a;
nwr["leisure"="golf_course"](area.a);
out tags bb;
way["golf"="hole"]["ref"](area.a);
out tags center;`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

const args = process.argv.slice(2), fresh = args.includes('--fresh'), codes = args.filter(a => /^[A-Za-z]{2}$/.test(a));
if (!codes.length) { console.error('Give one or more country codes, for example: AU NZ'); process.exit(1); }
const today = new Date().toISOString().slice(0, 10);
for (const code of codes.map(c => c.toUpperCase())) {
  const cardsFile = path.join(root, `worker/cards/${code}.json`);
  const cards = fs.existsSync(cardsFile) ? JSON.parse(fs.readFileSync(cardsFile, 'utf8')) : [];
  const built = build(await answer(code, fresh), code, cards, today);
  const lines = [`-- Golf courses for ${code}, made ${today} by scripts/osm-import.mjs from OpenStreetMap and worker/cards/${code}.json.`,
    '-- Map data © OpenStreetMap contributors, Open Database License 1.0.', ...toSql(built, today)];
  fs.mkdirSync(path.join(root, 'worker/seed'), { recursive: true });
  fs.writeFileSync(path.join(root, `worker/seed/osm-${code}.sql`), lines.join('\n') + '\n');
  console.log(JSON.stringify(built.report, null, 1));
}
