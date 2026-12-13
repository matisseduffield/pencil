// Makes worker/world.mjs: the outline of every country, flattened onto an Equal Earth map 1000 units wide, for
// the dashboard's library map. The shapes are Natural Earth's 1:50m countries (public domain), thinned so the
// file stays small. Run it only if the map's shapes need to change:
//   npm install --no-save world-atlas@2 topojson-client@3 i18n-iso-countries
//   node scripts/world.mjs
import fs from 'node:fs';
import { feature } from 'topojson-client';
import iso from 'i18n-iso-countries';
const topo = JSON.parse(fs.readFileSync(new URL('../node_modules/world-atlas/countries-50m.json', import.meta.url), 'utf8'));
const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2, R = Math.PI / 180;
const raw = (lng, lat) => { const t = Math.asin(M * Math.sin(lat * R)), t2 = t * t, t6 = t2 * t2 * t2; return [lng * R * Math.cos(t) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))), t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2))]; };
const X0 = raw(180, 0)[0], YT = raw(0, 84)[1], YB = raw(0, -57)[1];
const W = 1000, K = W / (2 * X0), H = Math.round((YT - YB) * K);
const proj = (lng, lat) => { const [x, y] = raw(lng, Math.max(-57, Math.min(84, lat))); return [(x + X0) * K, (YT - y) * K]; };
const MIN = 0.03;      // islands smaller than this (square units) are left off
// A ring's size on the map, in square units.
const area = ring => { let a = 0; const p = ring.map(([lng, lat]) => proj(lng, lat)); for (let i = 0; i < p.length - 1; i++) a += p[i][0] * p[i + 1][1] - p[i + 1][0] * p[i][1]; return Math.abs(a / 2); };
const TOL = 0.12;      // how far (units) an outline may stray from the real one
// Douglas-Peucker: drop points that sit within TOL units of the line between their neighbours.
function thin(pts) {
  if (!TOL || pts.length < 5) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let far = 0, at = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = len < 1e-6 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len; if (d > far) { far = d; at = i; } }
    if (far > TOL) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// The shapes come joined across the 180th meridian (eastern Russia, Fiji), which on a flat map would smear a
// band from one edge to the other. Cut such a ring where it crosses, into a piece for each side.
function cut(ring) {
  const jumps = [];
  for (let i = 0; i < ring.length - 1; i++) if (Math.abs(ring[i + 1][0] - ring[i][0]) > 180) jumps.push(i);
  if (!jumps.length) return [ring];
  const open = ring.slice(0, -1), n = open.length, start = jumps[0] + 1, runs = [];
  let run = [];
  for (let k = 0; k < n; k++) {
    const a = open[(start + k) % n], b = open[(start + k + 1) % n];
    run.push(a);
    if (Math.abs(b[0] - a[0]) > 180) {
      // where the edge meets the meridian, seen from each side
      const bx = b[0] + (a[0] > 0 ? 360 : -360), t = ((a[0] > 0 ? 180 : -180) - a[0]) / (bx - a[0]), lat = a[1] + (b[1] - a[1]) * t;
      run.push([a[0] > 0 ? 180 : -180, lat]);
      runs.push(run);
      run = [[a[0] > 0 ? -180 : 180, lat]];
    }
  }
  // the first piece began just after a crossing: it ends where the last piece's entry point starts
  runs[0] = run.concat(runs[0]);
  // pieces on the same side that came from one ring are closed separately
  return runs.map(r => r.concat([r[0]]));
}
const out = [];
for (const f of feature(topo, topo.objects.countries).features) {
  const name = f.properties.name;
  if (name === 'Antarctica') continue;
  const cc = f.id ? iso.numericToAlpha2(String(f.id).padStart(3, '0')) || '' : '';
  const polys = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).flatMap(poly => poly.flatMap(cut).map(ring => [ring]));
  // The box is the country's main body: its largest piece and any at least a quarter that size (so the United
  // States is not stretched to its far islands, and New Zealand keeps both of its).
  const biggest = Math.max(...polys.map(poly => area(poly[0]) || 0));
  let d = '', box = [1e9, 1e9, -1e9, -1e9];
  for (const poly of polys) for (const ring of poly) {
    const main = area(ring) >= biggest / 4;
    let px = null, py = null, part = '';
    let count = 0;
    for (const [fx, fy] of thin(ring.map(([lng, lat]) => proj(lng, lat)))) {
      const x = Math.round(fx * 4), y = Math.round(fy * 4);   // quarter units
      if (x === px && y === py) continue;
      part += px == null ? 'M' + x + ' ' + y : 'l' + (x - px) + ' ' + (y - py);
      px = x; py = y; count++;
      if (main) box = [Math.min(box[0], fx), Math.min(box[1], fy), Math.max(box[2], fx), Math.max(box[3], fy)];
    }
    if (count > 2 && area(ring) >= MIN) d += part + 'z';
  }
  out.push([cc, name, d, box.map(v => Math.round(v))]);
}
// A small territory that carries its parent's code (Ashmore and Cartier Islands, 'AU') gives the code up.
const size = o => (o[3][2] - o[3][0]) * (o[3][3] - o[3][1]);
for (const o of out) if (o[0] && out.some(p => p !== o && p[0] === o[0] && size(p) > size(o))) o[0] = '';
out.sort((a, b) => a[1].localeCompare(b[1]));
const body = `// The outline of every country, for the dashboard's library map (worker/admin.mjs).
// Made by scripts/world.mjs from Natural Earth's 1:50m countries (public domain), drawn on an Equal Earth map
// ${W} units wide and ${H} high; path numbers are quarter units. Each: [country code, name, path, [left, top, right, bottom]].
export const MAP_W = ${W}, MAP_H = ${H};
export const WORLD = ${JSON.stringify(out)};
`;
fs.writeFileSync(new URL('../worker/world.mjs', import.meta.url), body);
console.log('countries', out.length, 'bytes', body.length, 'H', H, 'no cc:', out.filter(o => !o[0]).map(o => o[1]).join(', '));
