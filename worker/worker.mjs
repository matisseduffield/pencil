// Pencil's server: the shared course library, and reading a scorecard photo.
// A Cloudflare Worker at icant.golf. Everything under /api/ comes here; the website's own pages are
// static files served before the Worker runs (see wrangler.toml).
//
//   GET  /api/courses?q=&lat=&lng=&limit=   courses by name, or nearest first
//   POST /api/courses                       someone typed a course in (kept back until approved), or typed
//                                           the card for a course that had none (used straight away). A new
//                                           course may carry `near`, the phone's rounded position, used only
//                                           to find it on the map (worker/place.mjs) and not kept
//   GET  /api/export?after=                 the whole library, a page at a time: it is open data
//   POST /api/scan                          a photo of a scorecard -> the course on it
//   /admin, /api/admin/stats                the owner's dashboard, behind Cloudflare Access (worker/admin.mjs)
//   POST /api/oops                          an error report from the app (worker/oops.mjs)
//
// No accounts, no cookies, no logs written by this code, apart from error reports (worker/oops.mjs: what broke, never
// who or what they typed). What it keeps about a caller: a scrambled form of their
// IP address, for two days, to count requests (see fingerprint()); and, from AUTO_FROM, another scrambled code of
// it on a correction or course they sent while that waits, so that two senders can be told apart (senderOf()).
// Each counted request also goes on the counter for its kind of caller (a player, a store's test device, the owner,
// or anything else: worker/who.mjs), so the dashboard counts players only; nothing more is kept for that.
import Anthropic from '@anthropic-ai/sdk';
import L from '../src/lib.js';
import { DOTS, LENGTHS, doubts, untouched } from './rules.mjs';
import { decide, tellingWords, nameKey, strictNameKey, namesThis, rudeName } from './agree.mjs';
import { pickSpot, fromOf, NEAR_KM, ROUGH_KM } from './place.mjs';
import { findTown, pinLive } from './town.mjs';
import { admin } from './admin.mjs';
import { refreshStores } from './stores.mjs';
import { vetQueue } from './vet.mjs';
import { oopsReport, oopsServer, oopsTidy } from './oops.mjs';
import { saltOf, network, groupOf, counterOf } from './who.mjs';

const CORS = { 'access-control-allow-origin': '*' };
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
});

const ADDS_A_DAY = 20;            // courses one phone may send in a day
const SCANS_A_DAY = 12;           // card photos one phone may send in a day
const SCANS_A_DAY_ALL = 300;      // and everyone together, so a flood cannot run up the bill (about US$3 to $5 a day at most)
const EXPORTS_A_DAY = 300;         // pages of the open library one phone or computer may fetch in a day
const TEE_WORDS = ['black', 'blue', 'white', 'yellow', 'red', 'green', 'gold', 'silver', 'orange', 'purple', 'back', 'middle', 'front', 'forward', 'championship', 'club', 'men', 'women', 'ladies', 'seniors', 'juniors'];
const MAX_PHOTO = 3 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// icant.golf/download is the one link to hand out. A phone goes straight to its own store; anything else (a
// computer, an iPad that says it is a Mac, a link preview) gets the page in site/download with both badges.
// The browser type in the request is read for this one answer and nothing is kept.
export const STORES = {
  apple: 'https://apps.apple.com/app/id6840923291',
  play: 'https://play.google.com/store/apps/details?id=com.matisseduffield.pencil',
};
export function storeFor(agent) {
  const ua = String(agent || '');
  if (/\b(iPhone|iPad|iPod)\b/.test(ua)) return STORES.apple;
  if (/\bAndroid\b/.test(ua)) return STORES.play;
  return '';
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/download' || url.pathname === '/download/') {
      const store = (request.method === 'GET' || request.method === 'HEAD') && storeFor(request.headers.get('user-agent'));
      if (store) return new Response(null, { status: 302, headers: { location: store, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
    }
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/') || url.pathname.startsWith('/api/admin')) {
      try { return await admin(request, env, url); } catch (e) { oopsServer(env, ctx, e, url.pathname); return new Response('Something went wrong', { status: 500, headers: { 'cache-control': 'no-store' } }); }
    }
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    }
    try {
      if (url.pathname === '/api/oops' && request.method === 'POST') return await oopsReport(request, env);
      if (url.pathname === '/api/courses' && request.method === 'GET') {
        // Counted, not limited: how many phones look up courses in a day is the dashboard's measure of use.
        // Players only: a store's test device, the owner or a script goes on a counter of its own (worker/who.mjs).
        const counting = groupFor(env, request).then(group => allow(env, counterOf('search', group), request, Infinity)).catch(() => {});
        if (ctx && ctx.waitUntil) ctx.waitUntil(counting); else await counting;
        return await search(url, request, env);
      }
      if (url.pathname === '/api/courses' && request.method === 'POST') return await add(request, env);
      if (url.pathname === '/api/scan' && request.method === 'POST') return await scan(request, env);
      if (url.pathname === '/api/export' && request.method === 'GET') return await exportAll(url, request, env);
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      oopsServer(env, ctx, e, url.pathname);
      return json({ error: 'server' }, 500);
    }
  },

  // Nightly: add up each finished day's request counts into one row a kind (how many phones, how many requests:
  // the dashboard's numbers), forget the counts from before yesterday, and anything still unconfirmed after 90
  // days (a correction, or a course a player added: their phone keeps its own copy). Then read the stores'
  // download reports, if their keys are set (worker/stores.mjs).
  async scheduled(event, env, ctx) {
    await oopsTidy(env);
    try { await nightly(env, ctx); } catch (e) { await oopsServer(env, null, e, 'nightly'); throw e; }
  },
};

async function nightly(env, ctx) {
    await rollUp(env);
    await env.DB.prepare('DELETE FROM limits WHERE day < ?').bind(dayString(-1)).run();
    const stores = Promise.all([refreshStores(env).catch(() => {}), vetQueue(env).catch(() => {}).then(() => pinLive(env)).catch(() => {})]);
    if (ctx && ctx.waitUntil) ctx.waitUntil(stores); else await stores;
    if (!auto(env)) return;
    await env.DB.prepare('DELETE FROM fixes WHERE created < ?').bind(dayString(-KEEP_DAYS)).run();
    // A course that never went live leaves no copy behind in `history` either.
    const old = (await env.DB.prepare("SELECT id FROM courses WHERE status = 'new' AND created < ?").bind(dayString(-KEEP_DAYS)).all()).results;
    for (const o of old) {
      await env.DB.prepare("DELETE FROM courses WHERE id = ? AND status = 'new'").bind(o.id).run();
      await env.DB.prepare('DELETE FROM history WHERE course = ?').bind(o.id).run();
    }
    await env.DB.prepare("UPDATE courses SET who = NULL WHERE status != 'new' AND who IS NOT NULL").run();
    // Count again what the day's circuit breaker held back (and anything else waiting), so nothing has to wait for
    // the next correction to arrive. The breaker still applies.
    const waitingCourses = (await env.DB.prepare('SELECT DISTINCT course FROM fixes LIMIT 300').all()).results;
    for (const w of waitingCourses) await settleCourse(env, w.course);
    const waitingNew = (await env.DB.prepare("SELECT id FROM courses WHERE status = 'new' AND who IS NOT NULL ORDER BY created, rowid LIMIT 300").all()).results;
    for (const w of waitingNew) await decideNew(env, w.id);
}

// ---- courses ----

// The courses whose search text (`find`) holds every word typed, as SQL to add to a query on `courses`.
// Words of three letters or more go through the search index (course_find, worker/schema.sql), which reads a few
// dozen rows where a plain LIKE reads every course in the library. Words that say nothing about which course
// ("golf", "club") are left to the LIKE: through the index they would match most of the library. Every word is
// still checked with LIKE, so the answer is the same as before. Null when no word is long and telling enough.
// The index goes first (CROSS JOIN keeps that order): written as `rowid IN (...)`, D1 walked every course instead.
const PLAIN_WORDS = new Set(['golf', 'club', 'course', 'country', 'the', 'and', 'links', 'resort', 'park']);
function matching(words) {
  const long = words.filter(w => w.length >= 3);
  const use = long.filter(w => !PLAIN_WORDS.has(w)).slice(0, 4);
  if (!use.length) return null;
  return {
    sql: " FROM course_find CROSS JOIN courses c ON c.rowid = course_find.rowid WHERE course_find MATCH ? AND c.status = 'ok'" + ' AND c.find LIKE ?'.repeat(words.length),
    args: [use.map(w => '"' + w.replace(/"/g, '') + '"').join(' '), ...words.map(w => '%' + w + '%')],
  };
}

// A course as the app gets it. Nothing about the caller goes in: the app works out distances itself.
function toCourse(row) {
  const c = JSON.parse(row.data);
  c.id = row.id;
  if (row.lat != null) { c.lat = row.lat; c.lng = row.lng; }
  return c;
}
const num = v => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));

// Courses matching `q`, or the nearest ones. With no place given, Cloudflare's rough guess from the
// caller's IP address (city level) is used to put nearby courses first. Neither place is stored or sent back.
async function search(url, request, env) {
  // What was typed, as words of small letters and digits: each has to be somewhere in the course's search
  // text (its name, its other names and its town), in any order.
  const q = L.searchKey((url.searchParams.get('q') || '').slice(0, 60)).split(' ').filter(Boolean).slice(0, 6);
  const limit = Math.max(1, Math.min(50, Math.round(num(url.searchParams.get('limit')) || 30)));
  let lat = num(url.searchParams.get('lat')), lng = num(url.searchParams.get('lng'));
  if ((lat == null || lng == null) && request.cf && request.cf.latitude != null) { lat = num(request.cf.latitude); lng = num(request.cf.longitude); }
  const from = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;

  // With tens of thousands of courses in many countries, the database itself puts the nearest first (roughly:
  // degrees, with longitude narrowed by latitude), so a common word like "pines" still finds the ones close by.
  const cos = from ? Math.max(0.2, Math.cos(from.lat * Math.PI / 180)) : 1;
  const nearest = from ? ' ORDER BY lat IS NULL, (lat - ?) * (lat - ?) + (lng - ?) * (lng - ?) * ? ' : ' ';
  const near = from ? [from.lat, from.lat, from.lng, from.lng, cos * cos] : [];
  let rows = [];
  const found = matching(q);
  if (found) {
    rows = (await env.DB.prepare('SELECT c.id, c.data, c.lat, c.lng' + found.sql + nearest + 'LIMIT 300').bind(...found.args, ...near).all()).results;
  } else if ((url.searchParams.get('q') || '').trim() && !q.length) {
    rows = [];                                        // something was typed, but nothing a name could hold
  } else if (from) {
    // Nearest first. Widen the box until there are enough: about 65 km, then 280 km, then 900 km. Only one or two
    // letters, or only plain words, typed (nothing for the search index): the same, keeping the names that have them.
    const typed = q.map(w => '%' + w + '%');
    for (const deg of [0.6, 2.5, 8]) {
      const wide = deg / Math.max(0.2, Math.cos(from.lat * Math.PI / 180));
      rows = (await env.DB.prepare("SELECT id, data, lat, lng FROM courses WHERE status = 'ok' AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?" + ' AND find LIKE ?'.repeat(q.length) + nearest + 'LIMIT 500')
        .bind(from.lat - deg, from.lat + deg, from.lng - wide, from.lng + wide, ...typed, ...near).all()).results;
      if (rows.length >= limit) break;
    }
  } else if (q.length) {
    // One or two letters (or only plain words) and no idea where the phone is: names that start with them.
    const start = q.join(' ');
    rows = (await env.DB.prepare("SELECT id, data, lat, lng FROM courses WHERE status = 'ok' AND name_lc >= ? AND name_lc < ? ORDER BY name_lc LIMIT 300")
      .bind(start, start + '\uffff').all()).results;
  }
  const far = r => (from && r.lat != null ? L.km(from.lat, from.lng, r.lat, r.lng) : Infinity);
  rows.sort((a, b) => far(a) - far(b) || a.id.localeCompare(b.id));
  return json({ courses: rows.slice(0, limit).map(toCourse) });
}

// The library is open data (it contains OpenStreetMap data, so the Open Database License asks for this).
// Approved courses only, 1,000 at a time in id order; pass the last id back as `after` for the next page.
const LICENCE = 'Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/1-0/';
const CREDIT = 'Contains information from OpenStreetMap, © OpenStreetMap contributors, https://www.openstreetmap.org/copyright. A course a player added may have the position of its town, from GeoNames, https://www.geonames.org/, CC BY 4.0';
async function exportAll(url, request, env) {
  if (!(await allow(env, 'export', request, EXPORTS_A_DAY))) return json({ error: 'slow_down' }, 429);
  const after = (url.searchParams.get('after') || '').slice(0, 40);
  const rows = (await env.DB.prepare("SELECT id, data, lat, lng, src, cc, place, website, aka, card_src, card_url, card_at FROM courses WHERE status = 'ok' AND id > ? ORDER BY id LIMIT 1000").bind(after).all()).results;
  // Each course says where it came from, and where its card did: `card.source` is 'osm' (the map), 'club'
  // (the club's own website, with the page and the day it was read), 'user' or 'scan' (a player).
  const full = r => {
    const c = { ...toCourse(r), source: r.src };
    if (r.cc) c.country = r.cc;
    if (r.place) c.place = r.place;
    if (r.website) c.website = r.website;
    if (r.aka) c.other_names = r.aka.split(' | ');
    if (r.card_src) c.card = { source: r.card_src, ...(r.card_url ? { url: r.card_url } : {}), ...(r.card_at ? { date: r.card_at } : {}) };
    return c;
  };
  return json({ licence: LICENCE, attribution: CREDIT, courses: rows.map(full), next: rows.length === 1000 ? rows[999].id : null });
}

// A course someone typed in or scanned.
// - The card for a course already in the library that has none (a name from OpenStreetMap, say): it fills
//   that course for everyone straight away. Only numbers are taken; the name and place stay as they were,
//   and only the first card sent is used.
// - A different card for a course that already has one (a correction): kept in `fixes` and, from AUTO_FROM,
//   decided by the library itself (worker/agree.mjs): a vote of the senders on every number of the card, where
//   two who agree, or one clean scan of the course's own card, carry it. Before AUTO_FROM it just waits.
// - A course that is not in the library: stored as 'new' and not shown to anyone else until it is confirmed
//   (decideNew() below): a clean scan with its name printed on it, or the same course from two senders.
// What is still unconfirmed after 90 days is deleted (the nightly job).
const FIXES_WAITING = 5;                 // for one course, before AUTO_FROM
const FIXES_WAITING_AUTO = 30;           // for one course, from AUTO_FROM: one a sender
const KEEP_DAYS = 90;
const AUTO_A_DAY = 40;                   // cards and courses the library may change by itself in a day, all together
// A card with its parts in one order, so two can be compared by what they say.
const sameCard = (a, b) => {
  const flat = c => JSON.stringify([c.name, c.par, c.si || null, (c.tees || []).map(t => [t.name || '', t.dot || '', t.m || null, t.rating ?? null, t.slope ?? null])]);
  return flat(a) === flat(b);
};
// Whether the library decides for itself yet (AUTO_FROM in wrangler.toml, a date).
const auto = env => !!env.AUTO_FROM && dayString(0) >= env.AUTO_FROM;

async function add(request, env) {
  const group = await groupFor(env, request);
  if (!(await allow(env, counterOf('add', group), request, ADDS_A_DAY))) return json({ error: 'slow_down' }, 429);
  const text = await request.text();
  if (text.length > 20000) return json({ error: 'too_big' }, 413);
  let body;
  try { body = JSON.parse(text); } catch (e) { return json({ error: 'bad_json' }, 400); }
  const out = L.cleanCourse(body || {});
  if (out.error) return json({ error: out.error }, 400);
  const c = out.course;
  // A store's test device taps through Pencil and saves whatever it typed ("ztsymr", "Test Course", every hole par
  // 4). Its own phone keeps that, as any phone does; the library does not, so none of it waits to be looked at.
  if (group === 'robot') return json({ id: /^[a-z0-9]{16}$/.test(body.id || '') ? body.id : L.newId() });
  const deciding = auto(env), who = deciding ? await senderOf(env, request) : null;
  const fixing = typeof body.fix === 'string' && body.fix.length <= 40;
  const target = fixing ? body.fix : typeof body.for === 'string' && body.for.length <= 40 ? body.for : null;
  const base = target ? await env.DB.prepare("SELECT id, data, status, holes, find, who, card_src, card_at FROM courses WHERE id = ? AND status IN ('ok', 'new')").bind(target).first() : null;
  const how = body.src === 'scan' ? 'scan' : 'user';
  if (base && (base.status === 'ok' || fixing)) {
    const now = JSON.parse(base.data);
    let next, done = null;
    if (base.status === 'ok') {
      // Numbers only. A tee keeps a name only if it is a plain tee word, or is the name that tee already has
      // in the library, so nothing typed here is published unread.
      const sameTees = c.tees.length === (now.tees || []).length;
      const tees = c.tees.map((t, k) => ({ ...t, name: TEE_WORDS.includes(t.name.toLowerCase()) ? t.name : (sameTees && now.tees[k].name) || '' }));
      next = { name: now.name, par: c.par, si: c.si, tees };
      // A card nobody filled in (every hole still the par 4 the app starts on, and nothing else) is not for other
      // players: its sender keeps it on their phone, and the library takes no notice of it. One that was hardly
      // touched (a hole or two changed) does not fill an empty course by itself: it waits as a correction.
      const still = untouched(next), n = c.par.length;
      if (still === n) return json({ id: base.id, filled: false });
      const hardly = still >= n - n / 9;
      // From AUTO_FROM a first card fills an empty course at once only if nothing on it is out of the question
      // (doubts() in rules.mjs) and it does not come from a data centre or a VPN service. Otherwise it is kept as
      // a correction, a vote like any other: two senders who send the same card fill the course.
      // It also counts towards the day's circuit breaker (AUTO_A_DAY).
      if (!hardly && !doubts(next).some(d => /^(par total|index) /.test(d)) && (!deciding || (who && !doubts(next).length && (base.holes || (await allowAll(env, 'auto:all', AUTO_A_DAY)))))) {
        done = await env.DB.prepare("UPDATE courses SET data = ?, holes = ?, src = src || '+user', card_src = ?, card_url = NULL, card_at = ? WHERE id = ? AND status = 'ok' AND holes = 0 RETURNING id")
          .bind(JSON.stringify(next), c.par.length, how, dayString(0), base.id).first();
      }
    } else {
      next = { name: c.name, par: c.par, si: c.si, tees: c.tees };
    }
    // From AUTO_FROM, a sender who saves a library card that is the same as the library's again takes back their
    // waiting correction for that course (their vote goes), and the rest are counted again.
    if (!done && deciding && base.status === 'ok' && sameCard(now, next)) {
      const gone = await env.DB.prepare('DELETE FROM fixes WHERE course = ? AND who = ? RETURNING id').bind(base.id, who).first();
      if (gone) await settleCourse(env, base.id);
    }
    if (!done && !sameCard(now, next)) {
      const data = JSON.stringify(next);
      if (deciding && base.status === 'new') {
        // A course still waiting: its own sender may change it (nobody else sees it yet); anyone else's change
        // is dropped. Then it is looked at again. A scan vouches only for the card it read, so the course keeps
        // its proof only if this change comes with a proof of its own for exactly these numbers and this name.
        if (base.who && base.who === who) {
          const proof = (await proofOK(env, body, c, L.searchKey(c.name), c.name)) ? 1 : 0;
          await env.DB.prepare('UPDATE courses SET data = ?, name = ?, name_lc = ?, find = ?, holes = ?, proof = ? WHERE id = ? AND status = ?')
            .bind(data, c.name, c.name.toLowerCase(), L.searchKey(c.name), c.par.length, proof, base.id, 'new').run();
          await decideNew(env, base.id);
        }
        return json({ id: base.id });
      }
      if (deciding) {
        // A correction from a data centre or a VPN service (no sender code) is not kept: it could never vote.
        if (!who) return json({ id: base.id, filled: false });
        // One waiting correction a sender for each course: a newer one replaces their older one.
        const proof = now.par.length === c.par.length && (await proofOK(env, body, c, base.find)) ? 1 : 0;
        await env.DB.prepare('DELETE FROM fixes WHERE course = ? AND who = ?').bind(base.id, who).run();
        const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM fixes WHERE course = ?').bind(base.id).first()).n;
        if (n < FIXES_WAITING_AUTO) {
          await env.DB.prepare('INSERT INTO fixes (id, course, data, created, who, proof, how) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(L.newId(), base.id, data, dayString(0), who, proof, how).run();
        }
        const shared = await settleCourse(env, base.id);
        return json({ id: base.id, filled: false, ...(shared ? { shared: true } : {}) });
      }
      const waiting = await env.DB.prepare('SELECT COUNT(*) AS n, SUM(data = ?) AS same FROM fixes WHERE course = ?').bind(data, base.id).first();
      if (waiting.n < FIXES_WAITING && !waiting.same) {
        await env.DB.prepare('INSERT INTO fixes (id, course, data, created, how) VALUES (?, ?, ?, ?, ?)').bind(L.newId(), base.id, data, dayString(0), how).run();
      }
    }
    return json(base.status === 'ok' ? { id: base.id, filled: !!done } : { id: base.id });
  }
  const id = /^[a-z0-9]{16}$/.test(body.id || '') ? body.id : L.newId();
  const data = JSON.stringify({ name: c.name, par: c.par, si: c.si, tees: c.tees });
  const proof = deciding && who && (await proofOK(env, body, c, L.searchKey(c.name), c.name)) ? 1 : 0;
  // Its position comes from the map, never from what was sent: a drawing of the course with no name
  // (worker/place.mjs), or else a town (worker/town.mjs).
  const from = fromOf(body, request);
  const spot = await findSpot(env, c, from);
  const town = spot ? null : await townFor(env, c, from);
  const at = spot || town;
  const put = await env.DB.prepare("INSERT OR IGNORE INTO courses (id, name, name_lc, find, holes, lat, lng, osm, cc, place, data, status, src, created, card_src, card_at, who, proof) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(id, c.name, c.name.toLowerCase(), L.searchKey(c.name), c.par.length, at ? at.lat : null, at ? at.lng : null, spot ? spot.id : null, at ? at.cc : null, town ? town.name : null, data, how, dayString(0), how, dayString(0), who, proof).first();
  if (put && deciding) await decideNew(env, id);
  return json({ id });
}

// The unnamed golf course on the map that a new course is, if one clearly is (pickSpot() in worker/place.mjs).
// Drawings already taken by a course in the library are left out.
async function findSpot(env, c, from) {
  if (!from || !env.PLACE_FROM || dayString(0) < env.PLACE_FROM) return null;      // from PLACE_FROM (wrangler.toml)
  const deg = (from.rough ? ROUGH_KM : NEAR_KM) / 111 + 0.01;
  const wide = deg / Math.max(0.2, Math.cos(from.lat * Math.PI / 180));
  const rows = (await env.DB.prepare("SELECT id, lat, lng, par, cc FROM spots WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? AND id NOT IN (SELECT osm FROM courses WHERE osm IS NOT NULL AND status = 'ok') LIMIT 2000")
    .bind(from.lat - deg, from.lat + deg, from.lng - wide, from.lng + wide).all()).results;
  return pickSpot(rows.map(r => ({ ...r, par: r.par ? JSON.parse(r.par) : null })), c, from);
}

// The town a new course is in, when no drawing fits: from TOWN_FROM (wrangler.toml). A failure here (the towns
// not loaded yet, say) must never stop a course being saved.
async function townFor(env, c, from) {
  if (!from || !env.TOWN_FROM || dayString(0) < env.TOWN_FROM) return null;
  try { return await findTown(env, c, from); } catch { return null; }
}

// The waiting corrections for one course, put to the vote (decide() in worker/agree.mjs). Whatever wins goes into
// the library at once. The corrections stay (90 days) so that their votes keep counting. True if the card changed.
async function settleCourse(env, id) {
  const row = await env.DB.prepare("SELECT data, card_src FROM courses WHERE id = ? AND status = 'ok'").bind(id).first();
  if (!row) return false;
  const now = JSON.parse(row.data);
  const fixes = (await env.DB.prepare('SELECT data, who, proof FROM fixes WHERE course = ?').bind(id).all()).results.map(f => ({ ...f, data: JSON.parse(f.data) }));
  const out = decide(now, fixes, row.card_src === 'club');
  if (!out || sameCard(now, out.next)) return false;
  // A circuit breaker: no more than AUTO_A_DAY cards change by themselves in a day, across the whole library.
  // A flood of agreeing votes is far more likely mischief than forty clubs changing their cards at once. The
  // votes stay, and the next correction for the course after midnight UTC counts them again.
  if (!(await allowAll(env, 'auto:all', AUTO_A_DAY))) return false;
  const put = await env.DB.prepare("UPDATE courses SET data = ?, holes = ?, src = src || '+auto', card_src = ?, card_url = NULL, card_at = ? WHERE id = ? AND status = 'ok' AND data = ? RETURNING id")
    .bind(JSON.stringify(out.next), out.next.par.length, out.byScan ? 'scan' : 'user', dayString(0), id, row.data).first();
  return !!put;
}
// A course a player added, looked at again. It goes live (and its sender's code is forgotten) when:
// - it came from a clean scan whose printed name is the name it was given (`proof`), or
// - three different senders have added the same course: the same telling words in the name and the same pars.
//   The first one sent goes live and the others are turned away (their senders keep their own copy on their phones).
// It stays waiting if its name has no telling words or a rude word (rudeName() in agree.mjs), if its card has a
// number that cannot be right (doubts() in rules.mjs), or if the library already has an approved course with those
// words in its name: then it is most likely that course, which the player can use.
async function matchingCount(env, words) {
  const found = matching(words);
  if (found) return env.DB.prepare('SELECT COUNT(*) AS n' + found.sql).bind(...found.args).first();
  return env.DB.prepare("SELECT COUNT(*) AS n FROM courses WHERE status = 'ok'" + ' AND find LIKE ?'.repeat(words.length)).bind(...words.map(w => '%' + w + '%')).first();
}
async function decideNew(env, id) {
  const row = await env.DB.prepare("SELECT id, name, data, who, proof FROM courses WHERE id = ? AND status = 'new'").bind(id).first();
  if (!row) return;
  const words = tellingWords(row.name);
  if (!words.length || rudeName(row.name) || doubts(JSON.parse(row.data)).length) return;
  const known = await matchingCount(env, words);
  if (known.n) return;
  const live = async keep => {
    if (!(await allowAll(env, 'auto:all', AUTO_A_DAY))) return false;      // the same daily circuit breaker
    await env.DB.prepare("UPDATE courses SET status = 'ok', who = NULL WHERE id = ? AND status = 'new'").bind(keep).run();
    return true;
  };
  if (row.proof) return live(row.id);
  const pars = JSON.stringify(JSON.parse(row.data).par), k = nameKey(row.name);
  // Only copies that pass the same checks count, and the first of those is the one that goes live.
  const others = (await env.DB.prepare("SELECT id, name, data, who, created, lat, lng, osm, cc, place FROM courses WHERE status = 'new' AND who IS NOT NULL ORDER BY created, rowid").all()).results
    .filter(o => nameKey(o.name) === k && JSON.stringify(JSON.parse(o.data).par) === pars && !rudeName(o.name) && !doubts(JSON.parse(o.data)).length);
  if (new Set(others.map(o => o.who)).size < 3) return;
  if (!(await live(others[0].id))) return;
  // If the copy that went live found no drawing on the map and others did, it takes the drawing most of them
  // found. If none did and it has no place at all, it takes the town another copy found.
  if (others[0].osm == null) {
    const found = others.filter(o => o.osm != null), count = id => found.filter(o => o.osm === id).length;
    const best = found.sort((a, b) => count(b.osm) - count(a.osm))[0] || (others[0].lat == null ? others.find(o => o.lat != null) : null);
    if (best) await env.DB.prepare('UPDATE courses SET lat = ?, lng = ?, osm = ?, cc = COALESCE(?, cc), place = COALESCE(?, place) WHERE id = ?').bind(best.lat, best.lng, best.osm, best.cc, best.place, others[0].id).run();
  }
  for (const o of others.slice(1)) await env.DB.prepare("UPDATE courses SET status = 'no', who = NULL WHERE id = ? AND status = 'new'").bind(o.id).run();
}

// ---- proofs of a clean scan ----
// A clean read (nothing in doubt, a name printed) comes back from /api/scan with a proof: a signature over the
// day, the name read and every number read, made with the server's secret. A card sent back with numbers that
// are exactly those, and the proof, is known to be what the card in the photo says. Nothing is stored to check it.
const proofText = (day, name, c) => JSON.stringify(['scan', day, name, c.par, c.si || null, c.tees.map(t => [t.m || null, t.rating ?? null, t.slope ?? null])]);
async function sign(env, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(await saltOf(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(mac), b => b.toString(16).padStart(2, '0')).join('');
}
// A proof from today or yesterday, for exactly these numbers, with a printed name that is this course's. For a
// new course (`given` is the name it was sent with) the name given must have exactly the printed name's telling
// words, no more: otherwise one scan could carry any words someone typed after it into the library.
async function proofOK(env, body, c, find, given) {
  const p = body.proof;
  if (body.src !== 'scan' || !p || typeof p !== 'object' || typeof p.name !== 'string' || typeof p.day !== 'string' || typeof p.sig !== 'string') return false;
  if (p.day !== dayString(0) && p.day !== dayString(-1)) return false;
  if (p.sig !== (await sign(env, proofText(p.day, p.name, c)))) return false;
  if (given != null && strictNameKey(given) !== strictNameKey(p.name)) return false;
  return namesThis(p.name, find);
}

// ---- reading a scorecard photo ----
// Claude reads the photo; plain arithmetic checks what it read (see doubts(), sums() and build()).
// There are two readers. Measured on 2026-11-29 (docs/notes.md, "Reading a scorecard photo"): 'careful' read every
// test card with no mistakes at about 1 US cent a photo; 'quick' costs a twentieth of that and is as good on
// a sharp photo, but got about one number in eight wrong on tilted, glary ones. The owner chose accuracy,
// so 'careful' reads every photo. SCAN_FIRST and SCAN_SECOND in wrangler.toml can change that: a second
// reader, if set, re-reads a photo whose first read failed a check, and the better answer is used.
// The app shrinks the photo first. The photo is passed on and then dropped: it is never written to the
// database or anywhere else by this code.
const READERS = {
  quick: { model: 'claude-haiku-5-5', thinking: { type: 'disabled' }, effort: 'low', max_tokens: 3000 },
  careful: { model: 'claude-sonnet-5-5', thinking: { type: 'adaptive' }, effort: 'medium', max_tokens: 12000 },
};

const ROW_TOTALS = { type: 'array', items: { type: 'integer' } };
const CARD = {
  type: 'object', additionalProperties: false,
  required: ['is_scorecard', 'name', 'holes', 'par', 'par_totals', 'stroke_index', 'units', 'tees', 'unsure'],
  properties: {
    is_scorecard: { type: 'boolean' },
    name: { type: 'string' },
    holes: { type: 'integer', enum: [9, 18] },
    par: { type: 'array', items: { type: 'integer' } },
    par_totals: ROW_TOTALS,
    stroke_index: { type: 'array', items: { type: 'integer' } },
    units: { type: 'string', enum: ['metres', 'yards'] },
    tees: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'colour', 'lengths', 'totals', 'rating', 'slope'],
        properties: {
          name: { type: 'string' },
          colour: { type: 'string', enum: ['black', 'blue', 'white', 'yellow', 'red', 'green', 'gold', 'other'] },
          lengths: { type: 'array', items: { type: 'integer' } },
          totals: ROW_TOTALS,
          rating: { type: 'number' },
          slope: { type: 'integer' },
        },
      },
    },
    unsure: { type: 'array', items: { type: 'string' } },
  },
};
const PROMPT = `This is a photo of a golf scorecard. Read the printed numbers and fill in the fields.
- holes: 9 or 18.
- An 18-hole card is usually two tables, holes 1 to 9 and holes 10 to 18. Each table has its own par row, its own index row and its own length rows. Copy each row from its own table, cell by cell under its hole number. The second table's numbers are different from the first's: never repeat the first table's row for the second.
- par and stroke_index: one number a hole, in hole order (all of the first table's, then all of the second's). Use 0 for any you cannot read. If a table prints more than one par or index row, use its first.
- tees: one entry for each row or column of hole lengths, longest first. lengths has one number a hole, 0 if unreadable. rating and slope are 0 unless printed.
- par_totals, and totals in each tee: the totals PRINTED on the card for that row, as [OUT, IN] (just [total] for nine holes). Copy what is printed; do not add the row up yourself. Use 0 for a total that is not printed.
- units: whether the lengths are metres or yards.
- name: the course name if it is printed, otherwise empty.
- unsure: every cell you had to guess, written like "par 7" or "Blue 12".
Ignore handwriting. If this is not a golf scorecard, set is_scorecard to false and leave the rest empty.`;

function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Checks that need no AI, using what is always true of a scorecard (doubts() in rules.mjs, and sums() here).
// Anything that fails is added to the cells the app asks the player to look at, and sends the photo for a
// second, more careful read.
// The card adds its own rows up: OUT and IN are printed. If the numbers read for a nine do not add up to
// the total printed beside them, something in that nine was misread. `printed` is [out, in] or [total].
function sums(label, row, printed, out) {
  (printed || []).slice(0, 2).forEach((want, k) => {
    const part = row.slice(k * 9, k * 9 + 9);
    if (!want || part.length < 9 || part.some(v => !v)) return;
    if (part.reduce((t, v) => t + v, 0) !== want) out.push(label + (row.length === 9 ? ' total' : k ? ' in' : ' out'));
  });
}

// One read of the photo by one model. Gives back the card as read, or the reason there is none.
async function read(client, reader, type, data) {
  let res;
  try {
    res = await client.messages.create({
      model: reader.model,
      max_tokens: reader.max_tokens,
      thinking: reader.thinking,
      output_config: { effort: reader.effort, format: { type: 'json_schema', schema: CARD } },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: type, data } }, { type: 'text', text: PROMPT }] }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { error: 'busy', status: 503 };
    if (e instanceof Anthropic.AuthenticationError) return { error: 'key_rejected', status: 503 };   // a key is set, but Anthropic will not take it
    if (e instanceof Anthropic.APIError) return { error: 'reader_failed', status: 502 };
    throw e;
  }
  const tokens = { model: reader.model, in: res.usage.input_tokens, out: res.usage.output_tokens };
  // A refusal or a cut-off answer may not be the shape asked for, so only a clean finish is read.
  if (res.stop_reason !== 'end_turn') return { error: 'unreadable', status: 422, tokens };
  const block = res.content.find(b => b.type === 'text');
  let card;
  try { card = JSON.parse(block.text); } catch (e) { return { error: 'unreadable', status: 422, tokens }; }
  if (!card.is_scorecard) return { error: 'not_a_card', status: 422, tokens };
  return { card, tokens };
}

// Turn what a model read into a course, with every cell worth a second look.
function build(card) {
  const n = card.holes === 9 ? 9 : 18, fit = list => (list || []).slice(0, n).concat(Array(n).fill(0)).slice(0, n);
  const yards = card.units === 'yards', metres = v => (yards ? Math.round(v / 1.09361 * 10) / 10 : v);
  const flags = [];
  // The printed totals are checked against the numbers exactly as read, before anything is changed.
  sums('par', fit(card.par), card.par_totals, flags);
  (card.tees || []).slice(0, 6).forEach((t, k) => sums(t.name || 'Tee ' + (k + 1), fit(t.lengths), t.totals, flags));
  // Hole lengths are three-digit numbers and are read far more reliably than the single-digit pars, so the
  // longest tee's lengths are used to check them. A par that could not be read, or that is impossible for
  // its hole (a 512 m par 4, a 150 m par 4), is set to the par the length clearly means, and flagged.
  const long = card.tees && card.tees[0] ? fit(card.tees[0].lengths).map(metres) : [];
  const implied = m => (m >= 60 && m <= 225 ? 3 : m >= 240 && m <= 420 ? 4 : m >= 450 && m <= 620 ? 5 : 0);
  const par = fit(card.par).map((p, i) => {
    const ok = p >= 3 && p <= 6, want = implied(long[i] || 0), range = LENGTHS[p];
    if (ok && !(want && want !== p && long[i] && (long[i] < range[0] || long[i] > range[1]))) return p;
    flags.push('par ' + (i + 1));
    return want || (ok ? p : 4);
  });
  const out = L.cleanCourse({
    name: card.name || 'Scanned course',
    par,
    si: fit(card.stroke_index),
    tees: (card.tees || []).slice(0, 6).map(t => ({
      name: t.name, dot: DOTS[t.colour] || DOTS.other,
      m: fit(t.lengths).map(metres),
      rating: t.rating, slope: t.slope,
    })),
  });
  if (out.error) return { error: 'unreadable', status: 422 };
  return {
    course: { ...out.course, name: card.name ? out.course.name : '' },
    // The model's own notes are kept only when they name a cell ("par 7", "Blue 12"), so the app can point at it.
    unsure: [...new Set(flags.concat((card.unsure || []).map(String).filter(u => /^[\w' ]{1,20} \d{1,2}$/.test(u)), doubts(out.course)))].slice(0, 60),
  };
}

async function scan(request, env) {
  if (!env.ANTHROPIC_API_KEY && !env.CLAUDE) return json({ error: 'off' }, 503);
  // Reading a photo is not offered in China mainland, where a service like this needs a filing Pencil does
  // not have (declared to Apple under App Compliance, 30 Nov 2026). The app says scanning isn't available
  // and the card is typed in instead. Nothing is read or sent on.
  if (request.cf && request.cf.country === 'CN') return json({ error: 'off' }, 503);
  const type =(request.headers.get('content-type') || '').split(';')[0].trim();
  if (!PHOTO_TYPES.includes(type)) return json({ error: 'not_a_photo' }, 415);
  if (Number(request.headers.get('content-length')) > MAX_PHOTO) return json({ error: 'too_big' }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_PHOTO) return json({ error: 'too_big' }, 413);
  if (!(await allow(env, counterOf('scan', await groupFor(env, request)), request, SCANS_A_DAY))) return json({ error: 'slow_down' }, 429);
  if (!(await allowAll(env, 'scan:all', Number(env.SCANS_A_DAY_ALL) || SCANS_A_DAY_ALL))) return json({ error: 'busy' }, 503);

  const client = env.CLAUDE || new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const data = base64(bytes), tokens = [];
  const firstReader = READERS[env.SCAN_FIRST] || READERS.careful;
  const secondReader = READERS[env.SCAN_SECOND] || null;
  const attempt = async reader => {
    const r = await read(client, reader, type, data);
    if (r.tokens) tokens.push(r.tokens);
    return r.card ? build(r.card) : r;
  };
  let best = await attempt(firstReader);
  // A key or service problem will not be cured by asking again. Anything else, or any doubt, gets the second read.
  const giveUp = best.error && best.status !== 422;
  if (!giveUp && secondReader && secondReader !== firstReader && (best.error || best.unsure.length)) {
    const second = await attempt(secondReader);
    if (!second.error && (best.error || second.unsure.length <= best.unsure.length)) best = second;
  }
  if (best.error) return json({ error: best.error }, best.status);
  // A clean read with a name on it comes with a proof, so that a correction made of exactly these numbers can
  // count on its own (proofOK() above). It is a signature, so nothing needs to be stored to check it.
  const day = dayString(0), name = best.course.name;
  const proof = !best.unsure.length && name ? { name, day, sig: await sign(env, proofText(day, name, best.course)) } : null;
  return json({ course: best.course, unsure: best.unsure, tokens, ...(proof ? { proof } : {}) });
}

// ---- counting requests ----

function dayString(offset) {
  return new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
}
// The caller's IP address mixed with a secret and today's date, then hashed and cut short. The address
// itself is never stored, and tomorrow's value for the same address is different.
async function fingerprint(env, request, day) {
  const ip = network(request.headers.get('cf-connecting-ip') || 'local');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode((await saltOf(env)) + '|' + day + '|' + ip));
  return Array.from(new Uint8Array(hash).slice(0, 8), b => b.toString(16).padStart(2, '0')).join('');
}
// Who sent a correction or a course, as far as the library needs to know: the caller's internet connection
// (an IPv6 network counted as one, as below), mixed with the same secret and hashed, with no date in it, so the
// same connection gives the same code on any day. Kept only on what is still waiting, and gone when that goes
// live or is deleted. It is never sent out. Two people on one connection count as one sender.
// The network is taken wide: an IPv4 address's first three numbers (its block of 256), an IPv6 address's first
// three groups (a /48, a whole home or site). So hopping between nearby addresses does not make a second sender,
// and the code says less about the person. A connection from a data centre or a VPN service (HOSTING) gives no
// code at all: what it sends is kept but never votes, because those are how one person passes for many.
// Returns null in that case.
const HOSTING = new Set([
  16509, 14618, 8987,             // Amazon Web Services
  8075, 8068,                     // Microsoft Azure
  15169, 396982, 19527,           // Google Cloud
  14061, 24940, 16276, 63949, 20473, 31898, 51167, 12876, 49981, 202425, 197540, 210644, // DigitalOcean, Hetzner, OVH, Akamai/Linode, Vultr, Oracle, Contabo, Scaleway, WorldStream, IP Volume, netcup, Aeza
  45102, 132203, 37963,           // Alibaba, Tencent
  13335, 209242,                  // Cloudflare (WARP), Cloudflare London
  9009, 60068, 212238, 136787, 207137, 39351, 199524, 62240, 53667, // M247, Datacamp/CDN77, NordVPN, PacketHub, 31173, G-Core, Clouvider, FranTech
]);
async function senderOf(env, request) {
  if (request.cf && HOSTING.has(Number(request.cf.asn))) return null;
  const raw = request.headers.get('cf-connecting-ip') || 'local';
  const ip = raw.includes(':') ? network(raw).split(':').slice(0, 3).join(':') : raw.split('.').slice(0, 3).join('.');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode((await saltOf(env)) + '|who|' + ip));
  return Array.from(new Uint8Array(hash).slice(0, 8), b => b.toString(16).padStart(2, '0')).join('');
}
// Finished days' counts, one row a kind: the number of different phones (scrambled codes) and of requests. Only
// the two numbers are kept. The shared counters ('scan:all', 'auto:all') are not a phone and are left out.
async function rollUp(env) {
  await env.DB.prepare(`INSERT INTO daily (day, kind, callers, requests)
    SELECT day, substr(key, 1, instr(key, ':') - 1), COUNT(*), SUM(n) FROM limits WHERE day < ? AND instr(key, ':') > 0 AND key NOT LIKE '%:all' GROUP BY 1, 2
    ON CONFLICT (day, kind) DO UPDATE SET callers = excluded.callers, requests = excluded.requests`).bind(dayString(0)).run();
}
export { rollUp };
async function allowAll(env, key, max) {
  const row = await env.DB.prepare('INSERT INTO limits (key, day, n) VALUES (?, ?, 1) ON CONFLICT (key, day) DO UPDATE SET n = n + 1 RETURNING n').bind(key, dayString(0)).first();
  return row.n <= max;
}
async function allow(env, kind, request, max) {
  return allowAll(env, kind + ':' + (await fingerprint(env, request, dayString(0))), max);
}
// Player, store test device, owner or something else (worker/who.mjs): which counter a request goes on.
async function groupFor(env, request) {
  return groupOf(env, request, await saltOf(env), network(request.headers.get('cf-connecting-ip') || 'local'));
}
