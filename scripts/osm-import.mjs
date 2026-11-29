// Fills the course library from OpenStreetMap: every named golf course in a country, with its position,
// and its pars and stroke indexes where mappers have added them hole by hole.
//   node scripts/osm-import.mjs AU NZ            -> worker/seed/osm-AU.sql, osm-NZ.sql (and a summary)
// then load a file into the live database from a Terminal tab where wrangler is signed in:
//   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file pencil\worker\seed\osm-AU.sql --config pencil\worker\wrangler.toml
//
// The data is © OpenStreetMap contributors, under the Open Database License. Using it makes the course
// library open data too: see README, "The course library is open data".
// Loading again is safe: a course that already has a card (from OSM or typed by a player) is not touched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const NOT_A_COURSE = /driving range|mini.?golf|minigolf|putt.?putt|disc golf|frisbee|foot.?golf|pitch.?(and|&|n).?putt|simulator/i;

async function overpass(query) {
  let last;
  for (const url of SERVERS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'pencil-course-import/1.0' } });
        if (res.ok) return await res.json();
        last = new Error(url + ' answered ' + res.status);
      } catch (e) { last = e; }
      await new Promise(r => setTimeout(r, 8000));
    }
  }
  throw last;
}

const km = (a, b) => {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};
const sql = v => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");

// Pars for holes 1..n if every one is there exactly once and sensible; otherwise nothing.
// A venue with 27 or 36 holes has two "hole 3"s, and there is no telling which course is which.
function card(holes) {
  const by = new Map();
  for (const h of holes) {
    const ref = Number(h.tags.ref);
    if (!Number.isInteger(ref) || ref < 1 || ref > 18) continue;
    if (by.has(ref)) return null;
    by.set(ref, h.tags);
  }
  const n = by.size === 18 ? 18 : by.size === 9 ? 9 : 0;      // anything else is a half-mapped course: wait
  const refs = Array.from({ length: n }, (_, i) => i + 1);
  if (!n || !refs.every(r => by.has(r) && [3, 4, 5, 6].includes(Number(by.get(r).par)))) return null;
  const si = refs.map(r => { const v = Number(by.get(r).handicap); return Number.isInteger(v) && v >= 1 && v <= 18 ? v : null; });
  // A few holes carry a length (the `dist` tag, in metres). It is only used when every hole has one.
  const m = refs.map(r => { const v = Math.round(Number(by.get(r).dist)); return v >= 30 && v <= 800 ? v : null; });
  return { par: refs.map(r => Number(by.get(r).par)), si: si.some(v => v != null) ? si : null, m: m.every(v => v != null) ? m : null };
}

async function country(code) {
  const data = await overpass(`[out:json][timeout:300];
area["ISO3166-1"="${code}"][admin_level=2]->.a;
nwr["leisure"="golf_course"]["name"](area.a);
out tags bb;
way["golf"="hole"]["ref"]["par"](area.a);
out tags center;`);
  const places = [], holes = [];
  for (const e of data.elements) {
    const at = e.center ? { lat: e.center.lat, lng: e.center.lon } : e.lat != null ? { lat: e.lat, lng: e.lon }
      : e.bounds ? { lat: (e.bounds.minlat + e.bounds.maxlat) / 2, lng: (e.bounds.minlon + e.bounds.maxlon) / 2 } : null;
    if (!at || !e.tags) continue;
    if (e.tags.golf === 'hole') { holes.push({ at, tags: e.tags }); continue; }
    const name = String(e.tags.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (name.length < 3 || NOT_A_COURSE.test(name)) continue;
    const b = e.bounds || { minlat: at.lat, maxlat: at.lat, minlon: at.lng, maxlon: at.lng };
    places.push({ id: 'osm' + e.type[0] + e.id, name, at, b, area: (b.maxlat - b.minlat) * (b.maxlon - b.minlon), holes: [] });
  }
  // The same course is sometimes mapped twice (an outline and a point): keep the bigger one.
  places.sort((a, b) => b.area - a.area);
  const courses = [];
  for (const p of places) {
    if (courses.some(c => c.name.toLowerCase() === p.name.toLowerCase() && km(c.at, p.at) < 2)) continue;
    courses.push(p);
  }
  // A hole belongs to the smallest course outline it sits inside.
  for (const h of holes) {
    const inside = courses.filter(c => c.area > 0 && h.at.lat >= c.b.minlat && h.at.lat <= c.b.maxlat && h.at.lng >= c.b.minlon && h.at.lng <= c.b.maxlon);
    if (inside.length) inside.sort((a, b) => a.area - b.area)[0].holes.push(h);
  }
  let withCard = 0, withIndex = 0;
  const lines = [`-- OpenStreetMap golf courses for ${code}, made ${new Date().toISOString().slice(0, 10)} by scripts/osm-import.mjs.`,
    '-- © OpenStreetMap contributors, Open Database License 1.0.'];
  for (const c of courses) {
    const found = card(c.holes), par = found ? found.par : [];
    if (found) withCard++;
    if (found && found.si) withIndex++;
    const json = JSON.stringify({ name: c.name, par, si: found ? found.si : null, tees: [{ name: '', dot: '#EAEAEA', m: found ? found.m : null, rating: null, slope: null }] });
    // New courses go in; an OSM course still without a card picks one up if OSM has since gained it.
    lines.push(`INSERT INTO courses (id, name, name_lc, holes, lat, lng, data, status, src, created) VALUES (${sql(c.id)}, ${sql(c.name)}, ${sql(c.name.toLowerCase())}, ${par.length}, ${c.at.lat.toFixed(5)}, ${c.at.lng.toFixed(5)}, ${sql(json)}, 'ok', 'osm', ${sql(new Date().toISOString().slice(0, 10))}) ON CONFLICT (id) DO UPDATE SET data = excluded.data, holes = excluded.holes WHERE courses.holes = 0 AND excluded.holes > 0;`);
  }
  fs.mkdirSync(path.join(root, 'worker/seed'), { recursive: true });
  fs.writeFileSync(path.join(root, `worker/seed/osm-${code}.sql`), lines.join('\n') + '\n');
  return { code, courses: courses.length, withCard, withIndex, holes: holes.length };
}

const codes = process.argv.slice(2);
if (!codes.length) { console.error('Give one or more country codes, for example: AU NZ'); process.exit(1); }
for (const code of codes) console.log(JSON.stringify(await country(code.toUpperCase())));
