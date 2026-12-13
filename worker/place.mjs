// Where a course a player added is on the map.
// A player's course has no position of its own: nobody's phone position is ever kept. Instead it is matched to a
// golf course drawn on OpenStreetMap with no name (the `spots` table, filled by scripts/osm-import.mjs). The
// map knows the place; the player knows the name. The position of the drawing becomes the course's position.
//
// What the match goes by: the place the course was sent from, used for this and then forgotten, and the card.
//   - `near`: the phone's position, rounded to two decimal places (about a kilometre), when Pencil had one.
//     A drawing within NEAR_KM of it can be the course.
//   - otherwise `rough`: Cloudflare's guess from the IP address, often only the city. A drawing within ROUGH_KM
//     can be the course only if the map has every hole of it and its pars are the card's pars, in order.
// A drawing whose holes are on the map with different pars is never the course. If more than one drawing could
// be the course and nothing tells them apart, there is no match: the course takes the place of a town instead
// (worker/town.mjs), or stays without a position.
import L from '../src/lib.js';

export const NEAR_KM = 3;
export const ROUGH_KM = 50;

// spots: [{ id, lat, lng, par: number[] | null }]; card: { par: number[] }; from: { lat, lng, rough: boolean }.
// Gives the spot, or null.
export function pickSpot(spots, card, from) {
  if (!from || !card || !Array.isArray(card.par)) return null;
  const pars = JSON.stringify(card.par);
  const far = s => L.km(from.lat, from.lng, s.lat, s.lng);
  const fits = spots
    .map(s => ({ s, km: far(s), same: !!s.par && JSON.stringify(s.par) === pars }))
    .filter(x => x.km <= (from.rough ? ROUGH_KM : NEAR_KM) && (x.same || (!x.s.par && !from.rough)))
    .sort((a, b) => a.km - b.km);
  if (!fits.length) return null;
  // The pars on the map agree: that tells a drawing apart, if only one agrees.
  const same = fits.filter(x => x.same);
  if (same.length === 1) return same[0].s;
  if (from.rough) return null;
  const pool = same.length ? same : fits;
  if (pool.length === 1) return pool[0].s;
  // Several near the phone: the nearest, but only if it is clearly the nearest.
  return pool[0].km * 2 <= pool[1].km ? pool[0].s : null;
}

// The place a course was sent from: the phone's rounded position if it is a believable one, else the guess.
export function fromOf(body, request) {
  const n = body && body.near;
  const ok = (lat, lng) => typeof lat === 'number' && typeof lng === 'number' && isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  if (n && ok(n.lat, n.lng)) return { lat: Math.round(n.lat * 100) / 100, lng: Math.round(n.lng * 100) / 100, rough: false };
  const cf = request && request.cf;
  const lat = cf && Number(cf.latitude), lng = cf && Number(cf.longitude);
  if (cf && cf.latitude != null && ok(lat, lng)) return { lat, lng, rough: true };
  return null;
}
