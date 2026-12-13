// Makes worker/seed/towns.sql: the world's cities and towns, for the `towns` table (worker/town.mjs).
// The list is GeoNames' "cities1000" (places of about a thousand people or more), as the npm package
// all-the-cities carries it. Names and positions © GeoNames, CC BY 4.0 (https://www.geonames.org/).
//   npm install --no-save all-the-cities@3
//   node scripts/towns.mjs
//   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\seed\towns.sql --config worker\wrangler.toml
// The file is not kept in the repository (about 8 MB). Loading it again replaces the table.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import L from '../src/lib.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cities = createRequire(import.meta.url)('all-the-cities');
// Not places that are gone: historical, abandoned, destroyed, or a religious or farm settlement with no town.
const GONE = new Set(['PPLH', 'PPLQ', 'PPLW', 'PPLCH']);
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const rows = [], seen = new Set();
for (const c of cities) {
  const key = L.searchKey(c.name), [lng, lat] = c.loc.coordinates;
  if (!key || GONE.has(c.featureCode) || !/^[A-Z]{2}$/.test(c.country)) continue;
  // The same name twice within a few kilometres (a town and its district) is one place.
  const once = key + '|' + c.country + '|' + Math.round(lat * 10) + '|' + Math.round(lng * 10);
  if (seen.has(once)) continue;
  seen.add(once);
  rows.push(`(${q(key)}, ${q(c.name)}, ${q(c.country)}, ${lat.toFixed(3)}, ${lng.toFixed(3)})`);
}
const out = ['DROP TABLE IF EXISTS towns;', 'CREATE TABLE towns (key TEXT NOT NULL, name TEXT NOT NULL, cc TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL);'];
for (let i = 0; i < rows.length; i += 400) out.push('INSERT INTO towns VALUES\n' + rows.slice(i, i + 400).join(',\n') + ';');
out.push('CREATE INDEX towns_key ON towns (key);', 'CREATE INDEX towns_where ON towns (lat, lng);');
fs.writeFileSync(path.join(here, '../worker/seed/towns.sql'), out.join('\n') + '\n');
console.log(rows.length + ' towns');
