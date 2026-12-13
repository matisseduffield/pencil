// The town a course a player added is in, when the map has no drawing of the course itself (worker/place.mjs).
// Most courses are named after their town, and a course is usually added by somebody standing on it. So a new
// course that no drawing fits takes the position of a town instead, from the `towns` table (the world's cities
// and towns of about a thousand people or more, from GeoNames, loaded by scripts/towns.mjs):
//   - a town its name mentions, within NAMED_KM of where it was sent from (the nearest, if several);
//   - or else, only with the phone's own rounded position, the nearest town within NEAREST_KM.
// With only Cloudflare's guess from the IP address and no town in the name, there is no place: the guess can be
// a city away. As with a drawing, the place is the map's, and where the course was sent from is not kept.
//
// A course that is live with no position (it was approved by hand, or sent before any of this) is looked at
// again each night and on the dashboard's Refresh: it takes a town only if its name mentions a town that no
// other town in the world (or in its country, if that is known) shares a name with.
import L from '../src/lib.js';
import { tellingWords } from './agree.mjs';

export const NAMED_KM = 300;
export const NEAREST_KM = 30;

// Words that are a town somewhere but say nothing in a course's name.
const VAGUE = new Set(['royal', 'national', 'park', 'lake', 'lakes', 'hill', 'hills', 'valley', 'river', 'bay', 'beach', 'island', 'springs', 'spring',
  'mount', 'mountain', 'saint', 'st', 'new', 'old', 'north', 'south', 'east', 'west', 'glen', 'pine', 'pines', 'oak', 'oaks', 'green', 'greens', 'grand',
  'city', 'town', 'village', 'municipal', 'public', 'community', 'international', 'ranch', 'farm', 'creek', 'meadows', 'ridge', 'forest', 'woods', 'union']);

// What a town in this name could be called: runs of up to three of its telling words, the longest first.
export function townKeys(name) {
  const w = tellingWords(name).slice(0, 6), keys = [];
  for (let n = Math.min(3, w.length); n >= 1; n--) {
    for (let i = 0; i + n <= w.length; i++) {
      const k = w.slice(i, i + n).join(' ');
      if (n > 1 || (k.length > 2 && !VAGUE.has(k))) keys.push(k);
    }
  }
  return [...new Set(keys)];
}

const words = t => t.key.split(' ').length;

// towns: the rows whose name is one of townKeys(). from: { lat, lng }. The town with the longest name within
// NAMED_KM ("Port Lincoln" before "Lincoln"), and of those the nearest. Null if none.
export function namedTown(towns, from) {
  const near = towns.map(t => ({ t, km: L.km(from.lat, from.lng, t.lat, t.lng) })).filter(x => x.km <= NAMED_KM)
    .sort((a, b) => words(b.t) - words(a.t) || a.km - b.km);
  return near.length ? near[0].t : null;
}

// The nearest town within NEAREST_KM of the phone, or null.
export function nearestTown(towns, from) {
  const near = towns.map(t => ({ t, km: L.km(from.lat, from.lng, t.lat, t.lng) })).filter(x => x.km <= NEAREST_KM).sort((a, b) => a.km - b.km);
  return near.length ? near[0].t : null;
}

// With no idea where a course was sent from: the town it names, only if no other town has that name.
export function onlyTown(towns, cc) {
  const pool = cc ? towns.filter(t => t.cc === cc) : towns;
  if (!pool.length) return null;
  const longest = Math.max(...pool.map(words)), named = pool.filter(t => words(t) === longest);
  return named.length === 1 ? named[0] : null;
}

const COLS = 'key, name, cc, lat, lng';
async function named(env, name) {
  const keys = townKeys(name);
  if (!keys.length) return [];
  return (await env.DB.prepare(`SELECT ${COLS} FROM towns WHERE key IN (${keys.map(() => '?').join(', ')})`).bind(...keys).all()).results;
}

// The town for a new course: { name, cc, lat, lng }, or null. from: fromOf() in worker/place.mjs.
export async function findTown(env, c, from) {
  if (!from) return null;
  const t = namedTown(await named(env, c.name), from);
  if (t || from.rough) return t;
  const deg = NEAREST_KM / 111 + 0.01, wide = deg / Math.max(0.2, Math.cos(from.lat * Math.PI / 180));
  const rows = (await env.DB.prepare(`SELECT ${COLS} FROM towns WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? LIMIT 5000`)
    .bind(from.lat - deg, from.lat + deg, from.lng - wide, from.lng + wide).all()).results;
  return nearestTown(rows, from);
}

// Live courses with no position take the one town they name, if there is exactly one. Gives how many were placed.
export async function pinLive(env, limit = 50) {
  const rows = (await env.DB.prepare("SELECT id, name, cc FROM courses WHERE status = 'ok' AND lat IS NULL ORDER BY created DESC LIMIT ?").bind(limit).all()).results;
  let done = 0;
  for (const r of rows) {
    const t = onlyTown(await named(env, r.name), r.cc);
    if (!t) continue;
    await env.DB.prepare("UPDATE courses SET lat = ?, lng = ?, place = COALESCE(place, ?), cc = COALESCE(cc, ?) WHERE id = ? AND lat IS NULL").bind(t.lat, t.lng, t.name, t.cc, r.id).run();
    done++;
  }
  return done;
}
