// The owner's dashboard at icant.golf/admin: what players have done with the course library, how many phones use
// it, and downloads from both stores. Only the owner can open it:
// - Cloudflare Access stands in front of /admin and /api/admin (an Access application on icant.golf, with a policy
//   that lets in the owner's email address alone, signed in by a one-time code). See docs/dashboard.md.
// - This code checks Access's signed token as well (ACCESS_TEAM and ACCESS_AUD in wrangler.toml), so if Access
//   were ever switched off by mistake the page would refuse everyone instead of opening to everyone.
// It only reads the numbers. What it writes: the owner's decisions on what players sent (worker/vet.mjs), and a
// scrambled code for the connection it was opened from, so the owner's own phones stay out of the players' counts
// (worker/who.mjs).
import { connected, refreshStores } from './stores.mjs';
import { vetQueue, ownerDecides } from './vet.mjs';
import { saltOf, network, ownerIsHere } from './who.mjs';
import { WORLD, MAP_W, MAP_H } from './world.mjs';
import { pinLive } from './town.mjs';

const TZ = 'Australia/Adelaide';
const RANGES = [7, 30, 90, 365];
const LEFT_OUT = ['robot', 'owner', 'other', 'all'];
// Players were told apart from test devices, the owner and scripts from this day on (worker/who.mjs went live on
// the 13th, part of the way through it). The days before are everyone together: shown as left out, not as players.
const SORTED_FROM = '2026-12-14';
const sum = a => a.reduce((x, y) => x + y, 0);
// A range in words: 'last 30 days', 'the 30 days before'.
const spanName = r => ({ 7: '7 days', 30: '30 days', 90: '90 days', 365: '12 months' })[r] || r + ' days';
const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

// ---- who may look ----

let certs = { at: 0, keys: null };
const fromB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
// The email address in a valid Access token for this application, or null.
export async function verifyAccess(token, env, fetcher = fetch) {
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let head, claims;
  try { head = JSON.parse(new TextDecoder().decode(fromB64url(parts[0]))); claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1]))); } catch (e) { return null; }
  if (head.alg !== 'RS256') return null;
  const team = 'https://' + String(env.ACCESS_TEAM).replace(/^https?:\/\//, '').replace(/\/$/, '');
  const now = Date.now() / 1000;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== team || !aud.includes(env.ACCESS_AUD) || !(claims.exp > now) || (claims.nbf && claims.nbf > now + 60)) return null;
  if (!certs.keys || Date.now() - certs.at > 3600e3 || !certs.keys.some(k => k.kid === head.kid)) {
    const res = await fetcher(team + '/cdn-cgi/access/certs');
    if (!res.ok) return null;
    certs = { at: Date.now(), keys: (await res.json()).keys || [] };
  }
  const jwk = certs.keys.find(k => k.kid === head.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok || !claims.email) return null;
  // ADMIN_EMAILS, if set (a secret, so the address is not in this public code), narrows it further.
  if (env.ADMIN_EMAILS && !String(env.ADMIN_EMAILS).toLowerCase().split(/[\s,]+/).includes(String(claims.email).toLowerCase())) return null;
  return claims.email;
}
async function who(request, env, fetcher) {
  // On this computer only (dev.mjs), the page opens without Access.
  if (env.ADMIN_OPEN === 'local' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname)) return 'local';
  const cookie = (request.headers.get('cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return verifyAccess(request.headers.get('cf-access-jwt-assertion') || (cookie && cookie[1]), env, fetcher);
}

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

// Which page, range, tab and page of a list the address asks for.
const VIEWS = ['overview', 'players', 'courses', 'downloads'];
const TABS = ['waiting', 'sent', 'scanned', 'approved', 'declined', 'history'];
export function options(url) {
  const q = url.searchParams, days = Number(q.get('days'));
  return {
    view: VIEWS.includes(q.get('view')) ? q.get('view') : 'overview',
    days: RANGES.includes(days) ? days : 30,
    tab: TABS.includes(q.get('tab')) ? q.get('tab') : 'waiting',
    page: Math.max(1, Math.min(999, Math.round(Number(q.get('page')) || 1))),
  };
}
function link(o, change = {}) {
  const x = { ...o, ...change }, q = new URLSearchParams();
  if (x.view !== 'overview') q.set('view', x.view);
  if (x.days !== 30) q.set('days', x.days);
  if (x.view === 'courses' && x.tab !== 'waiting') q.set('tab', x.tab);
  if (x.page > 1) q.set('page', x.page);
  const qs = q.toString();
  return '/admin' + (qs ? '?' + qs : '');
}

export async function admin(request, env, url, fetcher = fetch) {
  if (!(await who(request, env, fetcher))) return new Response('Not allowed', { status: 403, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  const p = url.pathname.replace(/\/+$/, '');
  if (p === '/admin/app.css') return new Response(CSS, { headers: { ...PAGE_HEADERS, 'content-type': 'text/css; charset=utf-8' } });
  if (p === '/admin/world.js') return new Response('window.PENCIL_WORLD=' + JSON.stringify({ w: MAP_W, h: MAP_H, c: WORLD.map(([cc, name, d, box]) => [cc, cc ? country(cc) : name, d, box]) }) + ';', { headers: { ...PAGE_HEADERS, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'private, max-age=604800' } });
  if (p === '/admin/app.js') return new Response(JS, { headers: { ...PAGE_HEADERS, 'content-type': 'text/javascript; charset=utf-8' } });
  if (p === '/admin/refresh' && request.method === 'POST') {
    await Promise.all([refreshStores(env, fetcher), vetQueue(env).catch(() => null).then(() => pinLive(env)).catch(() => null)]);
    return new Response(null, { status: 303, headers: { location: link(options(url)), 'cache-control': 'no-store' } });
  }
  // Approve, turn down or put back one submission. Only from this page (the browser says where a form came from).
  if (p === '/admin/decide' && request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    const f = new URLSearchParams(await request.text());
    const kind = f.get('kind'), id = f.get('id') || '', act = f.get('act');
    if (!['course', 'fix'].includes(kind) || !/^[\w-]{1,40}$/.test(id) || !['approve', 'reject', 'restore'].includes(act)) return new Response('Bad request', { status: 400 });
    await ownerDecides(env, kind, id, act);
    // A course approved with no place takes the town it is named after, if only one town has that name (worker/town.mjs).
    if (kind === 'course' && act === 'approve') await pinLive(env).catch(() => null);
    return new Response(null, { status: 303, headers: { location: link(options(url)), 'cache-control': 'no-store' } });
  }
  const o = options(url);
  if (p === '/api/admin/stats') return new Response(JSON.stringify(await gather(env, o.days)), { headers: { ...PAGE_HEADERS, 'content-type': 'application/json; charset=utf-8' } });
  if (p === '/admin') {
    // Whoever opens this page is the owner: Pencil used from the same connection is not counted as a player.
    await ownerIsHere(env, await saltOf(env), network(request.headers.get('cf-connecting-ip') || 'local')).catch(() => {});
    return new Response(render(await gather(env, o.days), o), { headers: PAGE_HEADERS });
  }
  return new Response('Not found', { status: 404 });
}

// ---- the numbers ----

const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
const one = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).first()) || {};
const addDays = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10);
const addMonths = (m, k) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + k, 1)).toISOString().slice(0, 7); };
const days = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };
const months = (from, to) => { const out = []; for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m); return out; };

export async function gather(env, range = 30) {
  const today = day(0), from = addDays(today, -(range - 1)), prevFrom = addDays(today, -(2 * range - 1));
  const byMonth = range > 90;
  // The chart's buckets: days, or for a year, months. And the same number again before them, for the change.
  const buckets = byMonth ? months(addMonths(today.slice(0, 7), -11), today.slice(0, 7)) : days(from, today);
  const prevBuckets = byMonth ? months(addMonths(today.slice(0, 7), -23), addMonths(today.slice(0, 7), -12)) : days(prevFrom, addDays(from, -1));
  const keyOf = d => (byMonth ? d.slice(0, 7) : d);

  // The library.
  const lib = await one(env, `SELECT SUM(status = 'ok') AS live, SUM(status = 'ok' AND holes > 0) AS carded, SUM(status = 'new') AS waiting,
    SUM(src IN ('user', 'scan')) AS added, SUM(src LIKE '%+user' OR src LIKE '%+auto') AS filled FROM courses`);
  const fixesWaiting = (await one(env, 'SELECT COUNT(*) AS n FROM fixes')).n || 0;
  const countries = await all(env, "SELECT COALESCE(cc, '') AS cc, COUNT(*) AS n, SUM(holes > 0) AS carded, SUM(src IN ('user', 'scan') OR src LIKE '%+user' OR src LIKE '%+auto') AS players FROM courses WHERE status = 'ok' GROUP BY 1 ORDER BY n DESC");
  const sources = await all(env, "SELECT CASE WHEN holes = 0 THEN 'none' ELSE COALESCE(card_src, 'osm') END AS src, COUNT(*) AS n FROM courses WHERE status = 'ok' GROUP BY 1");
  // Every course with a place: [lat, lng], and for one a player added, filled in or fixed, its name too.
  const points = (await all(env, "SELECT lat, lng, status, src, name FROM courses WHERE lat IS NOT NULL AND status != 'no'"))
    .map(r => (r.src === 'user' || r.src === 'scan' || /\+(user|auto|fix)/.test(r.src) || r.status === 'new' ? [r.lat, r.lng, r.name] : [r.lat, r.lng]));
  const queueNew = await all(env, "SELECT id, name, place, cc, created, who IS NOT NULL AS sender, proof, src FROM courses WHERE status = 'new' ORDER BY created");
  const queueFix = await all(env, 'SELECT f.course, c.name, c.place, c.cc, MIN(f.created) AS created, COUNT(*) AS votes, COUNT(DISTINCT f.who) AS senders, MAX(f.proof) AS proof FROM fixes f LEFT JOIN courses c ON c.id = f.course GROUP BY f.course ORDER BY created');

  // Use of the library: finished days from the nightly totals, and today so far from the live counts.
  const useFrom = [addDays(today, -370), prevFrom].sort()[0];
  const daily = await all(env, 'SELECT day, kind, callers, requests FROM daily WHERE day >= ? ORDER BY day', useFrom);
  const live = await all(env, "SELECT substr(key, 1, instr(key, ':') - 1) AS kind, COUNT(*) AS callers, SUM(n) AS requests FROM limits WHERE day = ? AND key NOT LIKE '%:all' GROUP BY 1", today);
  for (const r of live) daily.push({ day: today, ...r });
  for (const r of daily) if (r.day < (env.SORTED_FROM || SORTED_FROM) && ['search', 'scan', 'add'].includes(r.kind)) r.kind += '-all';
  const since = (await one(env, 'SELECT MIN(day) AS d FROM daily')).d || (live.length ? today : null);
  const useSeries = (kind, field, list) => list.map(b => daily.filter(r => r.kind === kind && keyOf(r.day) === b).reduce((s, r) => s + (r[field] || 0), 0));
  // Players' numbers begin on the first day anything was counted, or the day players were told apart if that is later.
  const first = [since || today, env.SORTED_FROM || SORTED_FROM].sort()[1];
  // How many days of a stretch were counted. A day nobody played is still a day: it pulls the average down.
  const daysCounted = (a, b) => { const start = [a, first].sort()[1]; return start > b ? 0 : Math.round((Date.parse(b) - Date.parse(start)) / 86400000) + 1; };
  const rangeStart = byMonth ? buckets[0] + '-01' : from, prevStart = byMonth ? prevBuckets[0] + '-01' : prevFrom;
  const usage = {};
  for (const [name, kind, field] of [['phones', 'search', 'callers'], ['searches', 'search', 'requests'], ['scans', 'scan', 'requests'], ['sent', 'add', 'requests']]) {
    const before = useSeries(kind, field, prevBuckets);
    usage[name] = { series: useSeries(kind, field, buckets), before, prev: before.reduce((a, b) => a + b, 0) };
    if (name === 'phones') { usage.phones.days = daysCounted(rangeStart, today); usage.phones.prevDays = daysCounted(prevStart, addDays(rangeStart, -1)); }
  }
  // What was left out of those numbers (worker/who.mjs): the stores' test devices, the owner's own connections and
  // anything that is not Pencil, each counted beside the players'. 'all' is the days before they were told apart.
  const leftOut = {};
  for (const g of LEFT_OUT) {
    leftOut[g] = { phones: sum(useSeries('search-' + g, 'callers', buckets)), lookups: sum(useSeries('search-' + g, 'requests', buckets)), scans: sum(useSeries('scan-' + g, 'requests', buckets)), sent: sum(useSeries('add-' + g, 'requests', buckets)) };
  }
  usage.left = buckets.map((_, i) => sum(LEFT_OUT.map(g => useSeries('search-' + g, 'callers', [buckets[i]])[0])));
  // Which bars have players' numbers at all.
  usage.known = buckets.map(b => b >= keyOf(first));
  usage.knownBefore = prevBuckets.map(b => b >= keyOf(first));
  // Each day of the last 53 weeks, for the calendar.
  const calFrom = addDays(today, -(7 * 53 - 1) - ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 6);
  const calendar = days(calFrom, today).map(d => ({ d, v: (daily.find(r => r.day === d && r.kind === 'search') || {}).callers || 0, counted: d >= first }));

  // What players sent, newest first: courses, cards filled in, corrections; and the library's own changes.
  const log = [];
  const placeOf = r => [r.place, r.cc].filter(Boolean).join(', ');
  const votes = Object.fromEntries(queueFix.map(q => [q.course, q]));
  // The AI first look (worker/vet.mjs): its verdict and reason, by submission.
  const vets = Object.fromEntries((await all(env, 'SELECT kind, id, verdict, reason, acted, data FROM vetting')).map(v => [v.kind + ':' + v.id, v]));
  const vetOf = (kind, id) => { const v = vets[kind + ':' + id]; return v ? { verdict: v.verdict, reason: v.reason, acted: v.acted } : null; };
  for (const c of await all(env, "SELECT id, name, status, src, created, cc, place, who, proof FROM courses WHERE src IN ('user', 'scan') ORDER BY created DESC, rowid DESC LIMIT 2000")) {
    log.push({ id: c.id, kind: 'course', vet: vetOf('course', c.id), at: c.created, type: 'New course', course: c.name, place: placeOf(c), scanned: c.src === 'scan', status: c.status === 'ok' ? 'live' : c.status === 'new' ? 'waiting' : 'declined', sender: c.who });
  }
  for (const c of await all(env, "SELECT name, card_src, card_at, place, cc FROM courses WHERE (src LIKE '%+user' OR src LIKE '%+auto' OR src LIKE '%+fix') AND card_at IS NOT NULL ORDER BY card_at DESC LIMIT 2000")) {
    log.push({ at: c.card_at, type: 'Card', course: c.name, place: placeOf(c), scanned: c.card_src === 'scan', status: 'live' });
  }
  for (const v of Object.values(vets).filter(v => v.kind === 'fix' && v.acted === 'rejected' && v.data)) {
    const f = JSON.parse(v.data), c = await one(env, 'SELECT name, place, cc FROM courses WHERE id = ?', f.course);
    log.push({ id: v.id, kind: 'fix', vet: vetOf('fix', v.id), at: f.created, type: 'Correction', course: c.name || 'A removed course', place: placeOf(c), scanned: f.how === 'scan' || !!f.proof, status: 'declined' });
  }
  for (const f of await all(env, 'SELECT f.id, f.course, f.created, f.who, f.proof, f.how, c.name, c.place, c.cc FROM fixes f LEFT JOIN courses c ON c.id = f.course ORDER BY f.created DESC LIMIT 2000')) {
    log.push({ id: f.id, kind: 'fix', vet: vetOf('fix', f.id), at: f.created, type: 'Correction', course: f.name || 'A removed course', place: placeOf(f), scanned: f.how === 'scan' || !!f.proof, status: 'waiting', sender: f.who, votes: (votes[f.course] || {}).votes || 1 });
  }
  log.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const changes = [];
  const hist = await all(env, 'SELECT h.at, h.name, h.status AS was, c.status AS now, c.place, c.cc FROM history h LEFT JOIN courses c ON c.id = h.course ORDER BY h.n DESC LIMIT 2000');
  const byMinute = new Map();
  for (const h of hist) { const k = h.at.slice(0, 16); byMinute.set(k, (byMinute.get(k) || []).concat(h)); }
  for (const [minute, rows] of byMinute) {
    if (rows.length >= 5) { changes.push({ at: minute.replace(' ', 'T') + ':00Z', type: 'Import', course: n(rows.length) + ' courses updated', place: '', status: 'live' }); continue; }
    for (const h of rows) {
      const type = !h.now ? 'Removed' : h.was === 'new' && h.now === 'ok' ? 'Went live' : h.was === 'new' && h.now === 'no' ? 'Turned down' : h.was === 'ok' && h.now === 'no' ? 'Hidden' : 'Card changed';
      changes.push({ at: h.at.replace(' ', 'T') + 'Z', type, course: h.name, place: placeOf(h), status: h.now === 'ok' ? 'live' : h.now === 'new' ? 'waiting' : 'declined' });
    }
  }

  // The stores. Apple's older months come only as month totals: a month total, where there is one, wins over days.
  const on = connected(env), seen = Object.fromEntries((await all(env, "SELECT k, v FROM store_seen WHERE k IN ('apple:ok', 'apple:error', 'play:ok', 'play:error')")).map(r => [r.k, r.v]));
  const rows = await all(env, 'SELECT store, app, name, period, installs, uninstalls FROM store_daily WHERE period >= ?', (byMonth ? prevBuckets[0] : prevFrom).slice(0, 7));
  const monthRow = new Set(rows.filter(r => r.period.length === 7).map(r => r.store + '|' + r.app + '|' + r.period));
  const inBucket = (r, b) => (byMonth ? (r.period.length === 7 ? r.period === b : r.period.slice(0, 7) === b && !monthRow.has(r.store + '|' + r.app + '|' + b)) : r.period === b);
  const series = (filter, list, field = 'installs') => list.map(b => rows.filter(r => filter(r) && inBucket(r, b)).reduce((s, r) => s + (r[field] || 0), 0));
  const names = [...new Set(rows.map(r => r.name))];
  const totals = await all(env, `SELECT store, name, SUM(installs) AS total FROM store_daily s WHERE length(period) = 7
    OR NOT EXISTS (SELECT 1 FROM store_daily m WHERE m.store = s.store AND m.app = s.app AND m.period = substr(s.period, 1, 7)) GROUP BY store, name`);
  const active = await all(env, "SELECT name, active FROM store_daily s WHERE store = 'play' AND active IS NOT NULL AND period = (SELECT MAX(period) FROM store_daily WHERE store = 'play' AND app = s.app AND active IS NOT NULL)");
  const latest = (await one(env, 'SELECT MAX(period) AS d FROM store_daily WHERE length(period) = 10')).d || null;
  const cfrom = byMonth ? buckets[0] + '-01' : from;
  const places = await all(env, `SELECT country, SUM(CASE WHEN store = 'apple' THEN installs ELSE 0 END) AS apple, SUM(CASE WHEN store = 'play' THEN installs ELSE 0 END) AS play FROM store_country c
    WHERE (length(period) = 10 AND period >= ? AND NOT EXISTS (SELECT 1 FROM store_country m WHERE m.store = c.store AND m.app = c.app AND m.country = c.country AND m.period = substr(c.period, 1, 7)))
       OR (length(period) = 7 AND period >= substr(?, 1, 7)) GROUP BY country ORDER BY apple + play DESC LIMIT 8`, cfrom, cfrom);
  const placesPencil = await all(env, `SELECT country, SUM(CASE WHEN store = 'apple' THEN installs ELSE 0 END) AS apple, SUM(CASE WHEN store = 'play' THEN installs ELSE 0 END) AS play FROM store_country c
    WHERE name = 'Pencil' AND ((length(period) = 10 AND period >= ? AND NOT EXISTS (SELECT 1 FROM store_country m WHERE m.store = c.store AND m.app = c.app AND m.country = c.country AND m.period = substr(c.period, 1, 7)))
       OR (length(period) = 7 AND period >= substr(?, 1, 7))) GROUP BY country ORDER BY apple + play DESC LIMIT 6`, cfrom, cfrom);

  const stores = {
    apple: { on: on.apple, ok: seen['apple:ok'] || null, error: seen['apple:error'] || null },
    play: { on: on.play, ok: seen['play:ok'] || null, error: seen['play:error'] || null },
    ios: series(r => r.store === 'apple', buckets), android: series(r => r.store === 'play', buckets),
    iosBefore: series(r => r.store === 'apple', prevBuckets), androidBefore: series(r => r.store === 'play', prevBuckets),
    prev: series(() => true, prevBuckets).reduce((a, b) => a + b, 0),
    uninstalls: series(r => r.store === 'play', buckets, 'uninstalls').reduce((a, b) => a + b, 0),
    // Pencil alone, for the Overview (this is Pencil's dashboard; the Downloads page has every app).
    pencil: { ios: series(r => r.store === 'apple' && r.name === 'Pencil', buckets), android: series(r => r.store === 'play' && r.name === 'Pencil', buckets), before: series(r => r.name === 'Pencil', prevBuckets), prev: series(r => r.name === 'Pencil', prevBuckets).reduce((a, b) => a + b, 0), places: placesPencil },
    apps: names.map(name => ({
      name,
      series: series(r => r.name === name, buckets),
      prev: series(r => r.name === name, prevBuckets).reduce((a, b) => a + b, 0),
      ios: totals.filter(t => t.name === name && t.store === 'apple').reduce((s, t) => s + t.total, 0),
      android: totals.filter(t => t.name === name && t.store === 'play').reduce((s, t) => s + t.total, 0),
      hasIos: totals.some(t => t.name === name && t.store === 'apple'), hasAndroid: totals.some(t => t.name === name && t.store === 'play'),
      active: (active.find(a => a.name === name) || {}).active ?? null,
    })),
    total: totals.reduce((s, t) => s + t.total, 0),
    places, latest,
  };

  return {
    now: new Date().toISOString(), today, range, byMonth, buckets,
    library: { live: lib.live || 0, carded: lib.carded || 0, waiting: lib.waiting || 0, added: lib.added || 0, filled: lib.filled || 0, fixes: fixesWaiting, countries, sources, points, queueNew, queueFix },
    usage, leftOut, calendar, since,
    log, changes,
    stores,
  };
}

// ---- drawing ----

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => Number(v || 0).toLocaleString('en-AU');
const f1 = v => Number(v || 0).toLocaleString('en-AU', { maximumFractionDigits: 1 });
const dayLabel = d => d.length === 7
  ? new Date(d + '-15T12:00:00Z').toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' })
  : new Date(d + 'T12:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
function when(at) {
  if (!at) return '';
  if (at.length === 10) return dayLabel(at);
  const d = new Date(at);
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: TZ }) + ' ' + d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).replace(/\s/g, '').toLowerCase();
}
let regionNames = null;
function country(cc) {
  if (!cc) return 'Unknown';
  try { regionNames = regionNames || new Intl.DisplayNames(['en-AU'], { type: 'region' }); return regionNames.of(cc) || cc; } catch (e) { return cc; }
}
const ageDays = d => Math.max(0, Math.round((Date.now() - Date.parse(d.length === 10 ? d + 'T00:00:00Z' : d)) / 86400000));

function change(cur, prev) {
  if (!prev && !cur) return '<span class="chg">–</span>';
  if (!prev) return '<span class="chg up">new</span>';
  const p = Math.round(((cur - prev) / prev) * 100);
  return `<span class="chg ${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${p > 0 ? '+' : p < 0 ? '−' : '±'}${Math.abs(p)}%</span>`;
}


function roundTop(x, y, w, h, r) {
  const f = v => v.toFixed(1);
  return `M${f(x)},${f(y + h)}V${f(y + r)}${r ? `Q${f(x)},${f(y)} ${f(x + r)},${f(y)}` : ''}H${f(x + w - r)}${r ? `Q${f(x + w)},${f(y)} ${f(x + w)},${f(y + r)}` : ''}V${f(y + h)}Z`;
}
// Every day of the last 53 weeks as a square, Monday at the top, darker for fewer phones.
function calendar(cells) {
  // The first square is a Monday, so the last week holds length % 7 days (or a full seven).
  const recent = cells.slice(-(17 * 7 + (cells.length % 7 || 7)));
  return cal(cells, 13, 'wide') + cal(recent, 15, 'narrow');
}
function cal(cells, size, cls) {
  const gap = 3, left = 28, top = 18;
  const max = Math.max(1, ...cells.map(c => c.v));
  const weeks = Math.ceil(cells.length / 7);
  const W = left + weeks * (size + gap), H = top + 7 * (size + gap);
  let out = '', lastMonth = '';
  cells.forEach((c, i) => {
    const col = Math.floor(i / 7), row = i % 7, x = left + col * (size + gap), y = top + row * (size + gap);
    const lvl = !c.counted ? 0 : c.v === 0 ? 1 : 1 + Math.ceil((c.v / max) * 4);
    out += `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="3" class="h${lvl}" style="--d:${Math.round(col * 600 / weeks)}ms" data-tip="${esc(new Date(c.d + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }))}|${c.counted ? 'Players\t' + n(c.v) : 'Not counted yet'}"/>`;
    const m = c.d.slice(0, 7);
    if (row === 0 && m !== lastMonth) { if (lastMonth || c.d.slice(8) <= '07') out += `<text x="${x}" y="11" class="tick">${esc(dayLabel(m))}</text>`; lastMonth = m; }
  });
  ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].forEach((l, r) => { if (l) out += `<text x="0" y="${top + r * (size + gap) + 10}" class="tick">${l}</text>`; });
  return `<svg class="cal ${cls}" viewBox="0 0 ${W + 14} ${H}" role="img" aria-label="Players each day, last ${weeks} weeks">${out}</svg>`;
}

// Where the library's courses are: the world's countries (worker/world.mjs, drawn by app.js on a canvas), the
// ones with courses a shade stronger, a dot for every course and a brighter, pulsing one for each a player
// added or filled in. A country zooms in when it is clicked. Places are on an Equal Earth map, as the shapes are.
const EE = (() => {
  const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2, R = Math.PI / 180;
  const raw = (lng, lat) => { const t = Math.asin(M * Math.sin(lat * R)), t2 = t * t, t6 = t2 * t2 * t2; return [lng * R * Math.cos(t) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))), t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2))]; };
  const x0 = raw(180, 0)[0], top = raw(0, 84)[1], k = MAP_W / (2 * x0);
  return (lat, lng) => { const [x, y] = raw(Math.max(-180, Math.min(180, lng)), Math.max(-57, Math.min(84, lat))); return [(x + x0) * k, (top - y) * k]; };
})();
function map(L) {
  const points = L.points;
  if (!points.length) return '<div class="empty-note">No courses with a place yet.</div>';
  // Each place as two 16-bit numbers (sixtieths of a map unit), base64: 20,000 courses in about 100 KB.
  const plain = points.filter(p => p.length < 3), bytes = new Uint8Array(plain.length * 4);
  plain.forEach((p, i) => { const [x, y] = EE(p[0], p[1]), X = Math.round(x * 60), Y = Math.round(y * 60); bytes.set([X & 255, X >> 8, Y & 255, Y >> 8], i * 4); });
  let packed = '';
  for (let i = 0; i < bytes.length; i += 30000) packed += String.fromCharCode(...bytes.subarray(i, i + 30000));
  const mine = points.filter(p => p.length > 2).map(p => { const [x, y] = EE(p[0], p[1]); return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, p[2]]; });
  const stats = Object.fromEntries(L.countries.filter(c => c.cc).map(c => [c.cc, [c.n, c.carded]]));
  return `<div class="world" style="--ratio:${(100 * MAP_H / MAP_W).toFixed(1)}%" role="img" aria-label="World map of the library's courses" data-pts="${btoa(packed)}" data-mine="${esc(JSON.stringify(mine))}" data-cc="${esc(JSON.stringify(stats))}">
    <canvas class="world-land"></canvas><canvas class="world-live"></canvas>
    <div class="world-bar"><button type="button" class="world-out" hidden>World</button><span class="world-name"></span></div>
    <div class="plot-tip world-tip" hidden></div></div>`;
}

const STATUS = { live: 'Live', waiting: 'Waiting', declined: 'Turned down' };
const SOURCES = [['club', 'Club website'], ['osm', 'Map data'], ['user', 'Typed by a player'], ['scan', 'Scanned by a player'], ['none', 'No card yet']];
const PER_PAGE = 12;

// Line icons for the dock, drawn on a 20 x 20 grid.
const ICON = {
  refresh: '<path d="M16 10a6 6 0 1 1-1.8-4.3"/><path d="M16 3.5v3.2h-3.2"/>',
  overview: '<rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="11" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="11" width="6" height="6" rx="1.5"/><rect x="11" y="11" width="6" height="6" rx="1.5"/>',
  players: '<path d="M2.5 10h3l2-5 4 10 2-5h4"/>',
  courses: '<path d="M6 17V3l8 3.2L6 9.5"/><path d="M3 17h11"/>',
  downloads: '<path d="M10 3v9"/><path d="M6.5 8.5 10 12l3.5-3.5"/><path d="M4 14v2.5h12V14"/>',
};
const icon = k => `<svg class="ico" viewBox="0 0 20 20" aria-hidden="true">${ICON[k]}</svg>`;

// A plain headline number (the Courses page): tile() below without the bars.
const kpi = (label, value, chg = '', _spark = '', foot = '', hint = '') => tile({ label, value, chg, hint, foot });
const panel = (title, body, { aside = '', cls = '' } = {}) => `<section class="panel ${cls}"><div class="p-head"><h2>${title}</h2>${aside ? `<div class="aside">${aside}</div>` : ''}</div>${body}</section>`;
const statusCell = st => `<span class="st ${st}">${STATUS[st] || ''}</span>`;
// The status of something a player sent, with the AI's word on it and the owner's buttons (POST /admin/decide).
const VERDICT = { junk: 'AI: junk', real: 'AI: real', unsure: 'AI: unsure', owner: 'You' };
function decideCell(r, o) {
  const v = r.vet, rule = v && /^Rule: /.test(v.reason || '');
  const note = v && (v.verdict !== 'owner' || r.status !== 'waiting') ? `<span class="ai" title="${esc(v.reason || '')}">${rule ? 'Rule' : VERDICT[v.verdict] || ''}${v.reason ? ' · ' + esc(rule ? v.reason.slice(6) : v.reason) : ''}</span>` : '';
  const acts = !r.id ? [] : r.status === 'waiting' ? [['approve', 'Approve'], ['reject', 'Turn down']] : r.status === 'declined' && v && v.acted === 'rejected' ? [['restore', 'Put back']] : [];
  const form = acts.length ? `<form class="acts" method="post" action="${link(o).replace('/admin', '/admin/decide')}"><input type="hidden" name="kind" value="${r.kind}"><input type="hidden" name="id" value="${esc(r.id)}">${acts.map(([a, label]) => `<button name="act" value="${a}" class="act ${a}">${label}</button>`).join('')}</form>` : '';
  return statusCell(r.status) + note + form;
}
function pager(o, total) {
  const pages = Math.max(1, Math.ceil(total / PER_PAGE)), page = Math.min(o.page, pages);
  if (total <= PER_PAGE) return `<div class="pager"><span>${n(total)} ${total === 1 ? 'row' : 'rows'}</span></div>`;
  const from = (page - 1) * PER_PAGE + 1, to = Math.min(total, page * PER_PAGE);
  const go = (p, label, aria) => (p < 1 || p > pages || p === page ? `<span class="pg off" aria-hidden="true">${label}</span>` : `<a class="pg" href="${link(o, { page: p })}" aria-label="${aria}">${label}</a>`);
  return `<div class="pager"><span>${n(from)}–${n(to)} of ${n(total)}</span><span class="pgs">${go(page - 1, '‹', 'Previous page')}<span class="pg now">${page} / ${pages}</span>${go(page + 1, '›', 'Next page')}</span></div>`;
}
const pageOf = (rows, o) => { const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE)), page = Math.min(o.page, pages); return rows.slice((page - 1) * PER_PAGE, page * PER_PAGE); };

// ---- the pages ----

function context(d) {
  const S = d.stores, U = d.usage;
  const dl = d.buckets.map((_, i) => S.ios[i] + S.android[i]);
  const done = v => (d.byMonth ? v : v.slice(0, -1));          // today is not over yet
  const reported = v => (S.latest && !d.byMonth ? v.filter((_, i) => d.buckets[i] <= S.latest) : v);   // nor the stores' last days
  const anyStore = S.apple.on || S.play.on;
  const rangeName = spanName(d.range);
  const phonesAvg = U.phones.days ? sum(U.phones.series) / U.phones.days : 0;
  const phonesPrevAvg = U.phones.prevDays ? U.phones.prev / U.phones.prevDays : 0;
  return { S, U, dl, done, reported, anyStore, rangeName, phonesAvg, phonesPrevAvg };
}

// ---- the big chart ----
// One chart a page, drawn in the browser (app.js) from the numbers written here, so it can move: the headline
// numbers above it are buttons, and the chart shows whichever is picked. Each is a line (or lines stacked) for
// this range, with the range before it dotted behind, weekends shaded, and the numbers under the pointer.
const longDay = b => (b.length === 7 ? new Date(b + '-15T12:00:00Z').toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : new Date(b + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', ''));
const each = d => (d.byMonth ? 'month' : 'day');
function plot(d, metrics, pick) {
  const data = {
    pick, labels: d.buckets.map(dayLabel), full: d.buckets.map(longDay),
    was: 'The ' + spanName(d.range) + ' before', wasDay: spanName(d.range) + ' earlier',
    weekend: d.byMonth ? [] : d.buckets.map(b => ([0, 6].includes(new Date(b + 'T12:00:00Z').getUTCDay()) ? 1 : 0)),
    metrics: Object.fromEntries(metrics.map(m => [m.key, m])),
  };
  return `<div class="plot" data-plot="${esc(JSON.stringify(data))}"></div>`;
}
// What the chart needs for one headline number. `known` says which bars have a number at all (false: a gap).
function metric(key, title, parts, before, { known, knownBefore, now = -1, extra = null, dp = 0, empty = '' } = {}) {
  const gap = (v, ok) => v.map((x, i) => (ok && !ok[i] ? null : x));
  return { key, title, parts: parts.map(p => ({ ...p, values: gap(p.values, known) })), before: gap(before, knownBefore), now, extra, dp, empty };
}
const plotPanel = (d, metrics, pick) => `<section class="panel hero"><div class="p-head"><h2 data-plot-title>${esc(metrics.find(m => m.key === pick).title)}</h2><div class="legend" data-plot-legend></div></div>${plot(d, metrics, pick)}</section>`;

// A headline number: its name, the number and its change, a line saying what is counted, and two bars, this
// range against the one before. With `pick` it is a button that puts its numbers on the big chart.
function tile({ span = '', pick = '', on = false, label, value, chg = '', hint = '', now = null, before = null, fmt = n, cls = 'teal', foot = '', rows = null }) {
  // Two bars on one scale under the number: this range and the one before, unless the tile brings its own pair.
  const pair = rows || (now == null ? null : [[`Last ${span}`, now, fmt(now), cls], [`${span} before`, before || 0, fmt(before || 0), 'was']]);
  const top = pair ? Math.max(...pair.map(r => r[1]), 1e-9) : 1;
  const cmp = !pair ? '' : `<span class="cmp">${pair.map(([name, v, text, c]) => `<span class="cmp-row"><em>${esc(name)}</em><b>${text}</b><i class="${c}" style="--w:${(100 * v / top).toFixed(1)}%"></i></span>`).join('')}</span>`;
  const inner = `<span class="k-label">${esc(label)}</span><span class="k-row"><span class="k-value" data-count>${value}</span>${chg}</span>${hint ? `<span class="k-hint">${esc(hint)}</span>` : ''}${cmp}${foot ? `<span class="k-foot">${foot}</span>` : ''}`;
  return pick ? `<button type="button" class="kpi pick" data-pick="${pick}" aria-pressed="${on}">${inner}</button>` : `<div class="kpi">${inner}</div>`;
}

const noStores = '<div class="empty tall">Not connected yet. Add the store keys (docs/dashboard.md).</div>';
// Countries by downloads: a bar each, iPhone then Android, with its share of the whole.
function where(places) {
  const max = Math.max(1, ...places.map(p => p.apple + p.play)), all = Math.max(1, sum(places.map(p => p.apple + p.play)));
  return places.length ? `<ol class="hbars grow">${places.map((p, i) => `<li style="--d:${i * 60}ms" data-tip="${esc(country(p.country))}|iPhone\t${n(p.apple)}|Android\t${n(p.play)}"><span class="hb-name">${esc(country(p.country))}</span><span class="hb-num">${n(p.apple + p.play)}<em>${Math.round(100 * (p.apple + p.play) / all)}%</em></span><span class="hb-track"><span class="ios" style="width:${(100 * p.apple / max).toFixed(1)}%"></span><span class="android" style="width:${(100 * p.play / max).toFixed(1)}%"></span></span></li>`).join('')}</ol>` : '<div class="empty">No downloads in this range.</div>';
}
// The average number of players on each day of the week: seven columns that grow from the line, the busiest marked.
function weekShape(d) {
  const wd = [0, 1, 2, 3, 4, 5, 6].map(k => { const x = d.calendar.filter((c, i) => i % 7 === k && c.counted); return x.length ? sum(x.map(c => c.v)) / x.length : 0; });
  const W = 320, H = 190, top = 34, bottom = 24, max = Math.max(1, ...wd), bw = W / 7, w = 26, best = wd.indexOf(Math.max(...wd));
  const cols = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((name, k) => {
    const h = Math.max(1.5, (H - top - bottom) * wd[k] / max), x = k * bw + (bw - w) / 2, y = H - bottom - h, cx = (k * bw + bw / 2).toFixed(1);
    return `<g class="wcol${k === best && wd[k] ? ' best' : ''}" style="--d:${k * 70}ms" data-tip="${name}|Players, on average\t${f1(wd[k])}"><rect x="${(k * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H}" class="hit"/><path d="${roundTop(x, y, w, h, Math.min(5, h))}" class="bar"/><text x="${cx}" y="${(y - 7).toFixed(1)}" class="lab" text-anchor="middle">${f1(wd[k])}</text>${k === best && wd[k] ? `<text x="${cx}" y="${(y - 21).toFixed(1)}" class="tick top" text-anchor="middle">Busiest</text>` : ''}<text x="${cx}" y="${H - 6}" class="tick" text-anchor="middle">${name}</text></g>`;
  }).join('');
  return `<svg class="chart week" viewBox="0 0 ${W} ${H}" role="img" aria-label="Average players by day of the week"><line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" class="grid base"/>${cols}</svg>`;
}
const calLegend = '<div class="legend scale"><span>Fewer</span><i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i><i class="h5"></i><span>More</span></div>';

// Who was counted and who was left out: a hundred squares, one for each phone in a hundred, coloured by who it
// was; then a line for each kind with its number and its share.
const WHO = [
  ['player', 'Players', 'Pencil on a phone. These are counted.'],
  ['robot', 'Store test devices', 'Google Play and App Review opening each upload.'],
  ['owner', 'You', 'Any connection you open this page from.'],
  ['other', 'Scripts and browsers', 'Not the app: scripts, crawlers and web browsers.'],
  ['all', 'Before 14 Dec', 'Everyone together, mostly test devices and you.'],
];
function counted(d, c) {
  const v = { player: sum(c.U.phones.series), ...Object.fromEntries(LEFT_OUT.map(g => [g, d.leftOut[g].phones])) };
  const rows = WHO.filter(([k]) => k !== 'all' || v.all), total = sum(rows.map(([k]) => v[k]));
  if (!total) return '<div class="empty">Nothing counted in this range yet.</div>';
  // A hundred squares shared out by size, the leftovers going to the largest remainders.
  const exact = rows.map(([k]) => 100 * v[k] / total), cells = exact.map(Math.floor);
  exact.map((x, i) => [x - cells[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - sum(cells)).forEach(([, i]) => cells[i]++);
  const squares = rows.flatMap(([k], i) => Array(cells[i]).fill(k));
  return `<div class="counted"><div><div class="waffle" role="img" aria-label="Of every 100 phones, ${cells[0]} were players">${squares.map((k, i) => `<i class="w-${k}" style="--d:${i * 9}ms"></i>`).join('')}</div>
    <p class="waffle-say"><b>${cells[0]} in every 100</b> phones were real players.</p></div>
    <ul class="who">${rows.map(([k, label, note], i) => `<li data-tip="${esc(label)}|${esc(note)}|Phones\t${n(v[k])}|Share\t${Math.round(exact[i])}%"><i class="w-${k}"></i><span class="w-name">${esc(label)}</span><span class="w-num">${n(v[k])}<em>${Math.round(exact[i])}%</em></span></li>`).join('')}</ul></div>`;
}
const countedAside = 'phones a day';

// What each number is, in a line.
const MEANS = [
  ['Player', 'A phone that opened Pencil’s course list that day. Counted once a day, by its internet connection: two phones on one wifi count once.'],
  ['Average players a day', 'Players are counted each day. This is the average of those daily counts across the range you picked.'],
  ['Lookup', 'One load of the course list. Opening it is one; typing a name makes a few more.'],
  ['Card scanned', 'A photo of a scorecard sent to be read.'],
  ['Sent to the library', 'A new course, a card for a course that had none, or a fix, saved by a player.'],
  ['Download', 'A first install from the App Store or Google Play. Updates and re-installs are not counted.'],
  ['The days before', 'The same number of days just before the range you picked: on 7D the 7 days before those, on 30D the 30 days before. On the chart it is the dotted line.'],
  ['Day', 'Midnight to midnight UTC, which is 10:30am to 10:30am in Adelaide.'],
];
const means = () => `<details class="panel fold"><summary>What the numbers mean</summary><dl class="means">${MEANS.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></details>`;

// The numbers about players, as the big chart wants them.
function playerMetrics(d, c) {
  const U = c.U, k = { known: U.known, knownBefore: U.knownBefore, now: d.byMonth ? -1 : d.buckets.length - 1 };
  const starting = 'Real players are counted from 14 December.';
  return {
    players: metric('players', 'Players each ' + each(d), [{ name: 'Players', cls: 'teal', values: U.phones.series }], U.phones.before, { ...k, extra: { name: 'Left out', values: U.left }, empty: starting }),
    scans: metric('scans', 'Cards scanned each ' + each(d), [{ name: 'Cards scanned', cls: 'teal', values: U.scans.series }], U.scans.before, { ...k, empty: starting }),
    sent: metric('sent', 'Sent to the library each ' + each(d), [{ name: 'Sent', cls: 'teal', values: U.sent.series }], U.sent.before, { ...k, empty: starting }),
  };
}
// Downloads stop at the last day the stores have reported: after it there is no number yet, not a zero.
const reportedOnly = (d, S) => d.buckets.map(b => d.byMonth || !S.latest || b <= S.latest);

function overview(d, o, c) {
  const L = d.library, U = c.U, P = c.S.pencil, pdl = d.buckets.map((_, i) => P.ios[i] + P.android[i]);
  const waiting = d.log.filter(r => r.status === 'waiting'), M = playerMetrics(d, c);
  const metrics = [M.players, M.scans, M.sent, ...(c.anyStore ? [metric('downloads', 'Pencil downloads each ' + each(d), [{ name: 'iPhone', cls: 'ios', values: P.ios }, { name: 'Android', cls: 'android', values: P.android }], P.before, { known: reportedOnly(d, c.S) })] : [])];
  return `
  <div class="kpis picks">
    ${tile({ span: c.rangeName, pick: 'players', on: true, label: 'Average players a day', value: d.since ? f1(c.phonesAvg) : '–', chg: d.since ? change(c.phonesAvg, c.phonesPrevAvg) : '', hint: 'Opened the course list', now: c.phonesAvg, before: c.phonesPrevAvg, fmt: f1 })}
    ${tile({ span: c.rangeName, pick: 'scans', label: 'Cards scanned', value: n(sum(U.scans.series)), chg: change(sum(U.scans.series), U.scans.prev), hint: 'Scorecard photos read', now: sum(U.scans.series), before: U.scans.prev })}
    ${tile({ span: c.rangeName, pick: 'sent', label: 'Sent to the library', value: n(sum(U.sent.series)), chg: change(sum(U.sent.series), U.sent.prev), hint: 'New courses, cards and fixes', now: sum(U.sent.series), before: U.sent.prev })}
    ${c.anyStore ? tile({ span: c.rangeName, pick: 'downloads', label: 'Pencil downloads', value: n(sum(pdl)), chg: change(sum(pdl), P.prev), hint: 'First installs, both stores', now: sum(pdl), before: P.prev, cls: 'ios' }) : tile({ label: 'Pencil downloads', value: '–', hint: 'First installs, both stores', foot: 'Not connected' })}
  </div>
  ${plotPanel(d, metrics, 'players')}
  <div class="row r-1-1">
    ${panel('Needs a look', `<div class="big" data-count>${n(waiting.length)}</div><ul class="mini">${waiting.slice(0, 4).map(r => `<li><span>${esc(r.course)}</span><span class="dim">${r.type}</span></li>`).join('') || '<li class="dim">Nothing waiting</li>'}</ul><a class="more" href="${link(o, { view: 'courses', tab: 'waiting', page: 1 })}">Open courses</a>`, { aside: `${n(L.waiting)} new · ${n(L.queueFix.length)} fixes` })}
    ${panel('Where Pencil is downloaded', c.anyStore ? where(P.places) : '<div class="empty">–</div>', { aside: c.rangeName })}
  </div>`;
}

function players(d, o, c) {
  const U = c.U, ph = U.phones.series, has = i => !U.known || U.known[i];
  const perPlayer = sum(ph) ? sum(U.searches.series) / sum(ph) : 0, perBefore = U.phones.prev ? U.searches.prev / U.phones.prev : 0;
  const best = ph.reduce((b, v, i) => (has(i) && v > b.v ? { v, i } : b), { v: 0, i: -1 });
  const played = ph.filter((v, i) => has(i) && v > 0).length, counted_ = ph.filter((_, i) => has(i)).length;
  const rows = d.buckets.map((b, i) => ({ b, phones: ph[i], left: U.left[i], searches: U.searches.series[i], scans: U.scans.series[i], sent: U.sent.series[i] })).reverse();
  const widest = Math.max(1, ...rows.map(r => r.phones + r.left));
  return `
  <div class="kpis">
    ${tile({ span: c.rangeName, label: 'Average players a day', value: d.since ? f1(c.phonesAvg) : '–', chg: d.since ? change(c.phonesAvg, c.phonesPrevAvg) : '', hint: 'Opened the course list', now: c.phonesAvg, before: c.phonesPrevAvg, fmt: f1 })}
    ${tile({ span: c.rangeName, label: 'Lookups per player', value: perPlayer ? f1(perPlayer) : '–', chg: perPlayer ? change(perPlayer, perBefore) : '', hint: 'Loads of the course list', now: perPlayer, before: perBefore, fmt: f1 })}
    ${tile({ label: 'Busiest ' + each(d), value: best.v ? n(best.v) : '–', hint: best.i >= 0 ? longDay(d.buckets[best.i]) : 'No players yet', rows: best.v ? [['Busiest', best.v, n(best.v), 'teal'], ['Average', c.phonesAvg, f1(c.phonesAvg), 'was']] : null })}
    ${tile({ label: (d.byMonth ? 'Months' : 'Days') + ' with a player', value: n(played), hint: 'of ' + n(counted_), rows: counted_ ? [['With', played, n(played), 'teal'], ['Without', counted_ - played, n(counted_ - played), 'was']] : null })}
  </div>
  ${panel('The year in players', `<div class="cal-wrap">${calendar(d.calendar)}</div>`, { aside: calLegend })}
  <div class="row r-1-1">
    ${panel('By weekday', weekShape(d), { aside: 'average players' })}
    ${panel('Who was counted', counted(d, c), { aside: countedAside })}
  </div>
  ${panel((d.byMonth ? 'Month by month' : 'Day by day'), `<table class="tbl days"><thead><tr><th>${d.byMonth ? 'Month' : 'Day'}</th><th class="c-bar"></th><th class="num">Players</th><th class="num">Lookups</th><th class="num">Scans</th><th class="num">Sent</th></tr></thead>
    <tbody>${pageOf(rows, o).map((r, i) => `<tr data-tip="${esc(longDay(r.b))}|Players\t${n(r.phones)}|Left out\t${n(r.left)}"><td>${esc(longDay(r.b))}</td><td class="c-bar"><span class="pbar" style="--d:${i * 35}ms"><span class="teal" style="width:${(100 * r.phones / widest).toFixed(1)}%"></span><span class="lo" style="width:${(100 * r.left / widest).toFixed(1)}%"></span></span></td><td class="num strong">${n(r.phones)}</td><td class="num">${n(r.searches)}</td><td class="num">${n(r.scans)}</td><td class="num">${n(r.sent)}</td></tr>`).join('')}</tbody></table>${pager(o, rows.length)}`, { cls: 'flush', aside: '<div class="legend"><span><i class="sw teal"></i>Players</span><span><i class="sw lo"></i>Left out</span></div>' })}
  ${means()}`;
}

function courses(d, o, c) {
  const L = d.library;
  const lists = {
    waiting: d.log.filter(r => r.status === 'waiting'),
    sent: d.log,
    scanned: d.log.filter(r => r.scanned),
    approved: d.log.filter(r => r.status === 'live'),
    declined: d.log.filter(r => r.status === 'declined'),
    history: d.changes,
  };
  const names = { waiting: 'Waiting', sent: 'Sent', scanned: 'Scanned', approved: 'Approved', declined: 'Turned down', history: 'Library changes' };
  const rows = lists[o.tab];
  const srcOf = k => (L.sources.find(s => s.src === k) || {}).n || 0, srcTotal = Math.max(1, sum(L.sources.map(s => s.n)));
  const table = o.tab === 'history'
    ? `<table class="tbl"><thead><tr><th>Course</th><th>Change</th><th class="num">When</th><th class="num">Now</th></tr></thead>
      <tbody>${pageOf(rows, o).map(r => `<tr><td><span class="nm">${esc(r.course)}</span>${r.place ? `<span class="sub">${esc(r.place)}</span>` : ''}</td><td>${esc(r.type)}</td><td class="num">${esc(when(r.at))}</td><td class="num">${statusCell(r.status)}</td></tr>`).join('')}</tbody></table>`
    : `<table class="tbl cl"><thead><tr><th>Course</th><th>Type</th><th>How</th><th class="num">Sent</th><th class="num c-wait">Waiting</th><th class="c-from">From</th><th class="num">Status</th></tr></thead>
      <tbody>${pageOf(rows, o).map(r => `<tr><td><span class="nm">${esc(r.course)}</span><span class="sub">${esc(r.place)}<span class="s-kind">${r.place ? ' · ' : ''}${r.type}</span></span></td><td>${r.type}${r.votes > 1 ? `<span class="dim"> · ${r.votes} votes</span>` : ''}</td><td>${r.scanned ? 'Scanned' : 'Typed'}</td><td class="num">${esc(when(r.at))}</td><td class="num c-wait">${r.status === 'waiting' ? ageDays(r.at) + 'd' : '<span class="dim">–</span>'}</td><td class="c-from mono">${r.sender ? '#' + esc(String(r.sender).slice(0, 4)) : '<span class="dim">–</span>'}</td><td class="num dc">${decideCell(r, o)}</td></tr>`).join('')}</tbody></table>`;
  return `
  <div class="kpis">
    ${kpi('Courses live', n(L.live), '', '', '', 'Anyone can find these')}
    ${kpi('With a card', n(L.carded), `<span class="chg">${L.live ? Math.round(100 * L.carded / L.live) : 0}%</span>`, '', '', 'Pars filled in, ready to play')}
    ${kpi('Sent in', n(d.log.length), `<span class="chg">${n(d.log.filter(r => r.scanned).length)} scanned</span>`, '', '', 'Courses, cards and fixes, ever')}
    ${kpi('Waiting', n(lists.waiting.length), lists.waiting.length ? `<span class="chg">oldest ${ageDays(lists.waiting[lists.waiting.length - 1].at)}d</span>` : '', '', '', 'For you to approve or turn down')}
  </div>
  <section class="panel flush">
    <div class="tabs" role="tablist">${Object.keys(names).map(k => `<a role="tab" href="${link(o, { tab: k, page: 1 })}"${k === o.tab ? ' aria-selected="true"' : ''}>${names[k]}<span class="cnt">${n(lists[k].length)}</span></a>`).join('')}</div>
    ${rows.length ? table + pager(o, rows.length) : '<div class="empty pad">Nothing here.</div>'}
  </section>
  <div class="row r-2-1">
    ${panel('The library', map(L), { aside: '<div class="legend"><span><i class="dot course"></i>Course</span><span><i class="dot mine"></i>From a player</span></div>' })}
    ${panel('Where cards come from', `<div class="stack">${SOURCES.map(([k, label]) => srcOf(k) ? `<span class="src-${k}" style="flex:${srcOf(k)}" data-tip="${esc(label)}|Courses\t${n(srcOf(k))}"></span>` : '').join('')}</div>
      <ul class="keys">${SOURCES.map(([k, label]) => `<li><span class="k-name"><i class="src-${k}"></i>${esc(label)}</span><span>${n(srcOf(k))}</span><span class="dim">${Math.round(100 * srcOf(k) / srcTotal)}%</span></li>`).join('')}</ul>
      <h3>By country</h3>
      <ul class="keys zoom">${L.countries.slice(0, 8).map(x => `<li${x.cc ? ` data-zoom="${esc(x.cc)}"` : ''}><span class="k-name">${esc(country(x.cc))}</span><span>${n(x.n)}</span><span class="dim">${x.n ? Math.round(100 * x.carded / x.n) : 0}% carded</span></li>`).join('')}</ul>`)}
  </div>`;
}

function downloads(d, o, c) {
  const S = c.S;
  if (!c.anyStore) return panel('Downloads', '<p class="lede">Downloads for every app, iPhone and Android, show here once the App Store and Google Play keys are in. Steps: docs/dashboard.md.</p>');
  const apps = S.apps.slice().sort((a, b) => sum(b.series) - sum(a.series) || (b.ios + b.android) - (a.ios + a.android));
  const top = Math.max(1, ...apps.map(a => sum(a.series)));
  const note = (label, s) => (!s.on ? `<span class="note">${label} not connected</span>` : s.error ? `<span class="note bad" title="${esc(s.error)}">${label} reports failed</span>` : '');
  const known = reportedOnly(d, S), both = S.iosBefore.map((v, i) => v + S.androidBefore[i]);
  const metrics = [
    metric('all', 'Downloads each ' + each(d), [...(S.apple.on ? [{ name: 'iPhone', cls: 'ios', values: S.ios }] : []), ...(S.play.on ? [{ name: 'Android', cls: 'android', values: S.android }] : [])], both, { known }),
    ...(S.apple.on ? [metric('ios', 'iPhone downloads each ' + each(d), [{ name: 'iPhone', cls: 'ios', values: S.ios }], S.iosBefore, { known })] : []),
    ...(S.play.on ? [metric('android', 'Android downloads each ' + each(d), [{ name: 'Android', cls: 'android', values: S.android }], S.androidBefore, { known })] : []),
  ];
  return `
  <div class="kpis picks">
    ${tile({ span: c.rangeName, pick: 'all', on: true, label: 'Downloads, all apps', value: n(sum(c.dl)), chg: change(sum(c.dl), S.prev), hint: 'First installs, both stores', now: sum(c.dl), before: S.prev, cls: 'ink' })}
    ${S.apple.on ? tile({ span: c.rangeName, pick: 'ios', label: 'iPhone', value: n(sum(S.ios)), chg: change(sum(S.ios), sum(S.iosBefore)), hint: 'From the App Store', now: sum(S.ios), before: sum(S.iosBefore), cls: 'ios', foot: note('App Store', S.apple) }) : tile({ label: 'iPhone', value: '–', foot: note('App Store', S.apple) })}
    ${S.play.on ? tile({ span: c.rangeName, pick: 'android', label: 'Android', value: n(sum(S.android)), chg: change(sum(S.android), sum(S.androidBefore)), hint: n(S.uninstalls) + ' uninstalled', now: sum(S.android), before: sum(S.androidBefore), cls: 'android', foot: note('Google Play', S.play) }) : tile({ label: 'Android', value: '–', foot: note('Google Play', S.play) })}
    ${tile({ label: 'All time', value: n(S.total), hint: 'Every app, since launch', rows: [['iPhone', sum(apps.map(a => a.ios)), n(sum(apps.map(a => a.ios))), 'ios'], ['Android', sum(apps.map(a => a.android)), n(sum(apps.map(a => a.android))), 'android']] })}
  </div>
  ${plotPanel(d, metrics, 'all')}
  ${S.latest ? `<p class="fine under">Stores have reported up to ${esc(dayLabel(S.latest))}.</p>` : ''}
  <div class="row r-2-1">
    ${panel('App by app', `<table class="tbl"><thead><tr><th>App</th><th class="num">${esc(c.rangeName)}</th><th class="num">Change</th><th class="num c-x">iPhone</th><th class="num c-x">Android</th><th class="num c-x">On Android now</th><th class="num">All time</th></tr></thead>
    <tbody>${apps.map((a, i) => `<tr${a.name === 'Pencil' ? ' class="me"' : ''}><td><span class="nm">${esc(a.name)}</span><span class="share" style="--d:${i * 60}ms"><span style="width:${(100 * sum(a.series) / top).toFixed(1)}%"></span></span></td><td class="num">${n(sum(a.series))}</td><td class="num">${change(sum(a.series), a.prev)}</td><td class="num c-x">${a.hasIos ? n(a.ios) : '<span class="dim">–</span>'}</td><td class="num c-x">${a.hasAndroid ? n(a.android) : '<span class="dim">–</span>'}</td><td class="num c-x">${a.active != null ? n(a.active) : '<span class="dim">–</span>'}</td><td class="num strong">${n(a.ios + a.android)}</td></tr>`).join('')}</tbody></table>`, { cls: 'flush' })}
    ${panel('Where from', where(S.places), { aside: c.rangeName })}
  </div>`;
}

export function render(d, o = { view: 'overview', days: d.range, tab: 'waiting', page: 1 }) {
  const c = context(d);
  const views = { overview: ['Overview', overview], players: ['Players', players], courses: ['Courses', courses], downloads: ['Downloads', downloads] };
  const [title, page] = views[o.view] || views.overview;
  const waiting = d.log.filter(r => r.status === 'waiting').length;
  const updated = [c.S.apple.ok, c.S.play.ok].filter(Boolean).sort().pop();
  const tile = (inner, label, extra = '') => `<span class="tile">${inner}</span><span class="lbl" role="tooltip">${label}</span>${extra}`;
  const dock = Object.entries(views).map(([k, [label]]) => `<a class="di" href="${link(o, { view: k, page: 1, tab: 'waiting' })}" aria-label="${label}"${k === o.view ? ' aria-current="page"' : ''}>${tile(icon(k), label, k === 'courses' && waiting ? `<b class="badge">${n(waiting)}</b>` : '')}</a>`).join('')
    + `<span class="sep" aria-hidden="true"></span><form method="post" action="${link(o).replace('/admin', '/admin/refresh')}"><button class="di" type="submit" aria-label="Refresh stores">${tile(icon('refresh'), updated ? 'Refresh · read ' + esc(when(updated)) : 'Refresh stores')}</button></form>`;
  const range = o.view === 'courses' ? '' : `<nav class="range" aria-label="Range">${RANGES.map(r => `<a href="${link(o, { days: r, page: 1 })}"${r === d.range ? ' aria-current="page"' : ''}>${{ 7: '7D', 30: '30D', 90: '90D', 365: '1Y' }[r]}</a>`).join('')}</nav>`;
  const sub = o.view === 'courses' ? 'The shared course library' : o.view === 'downloads' ? `Every app, last ${c.rangeName}` : `Real players only, last ${c.rangeName}`;
  return `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#111112" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#F6F5F1" media="(prefers-color-scheme: light)">
<meta name="robots" content="noindex, nofollow">
<title>${title} · Pencil admin</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/admin/app.css">
</head>
<body>
<main class="main">
  <div class="brand"><img src="/icon.svg" alt="" width="20" height="20"><b>Pencil</b><span>Admin</span></div>
  <header class="top"><div><h1>${title}</h1><p>${esc(sub)}</p></div>${range}</header>
  ${page(d, o, c)}
</main>
<nav class="dock" aria-label="Pages"><div class="dock-bar">${dock}</div></nav>
<div id="tip" hidden></div>
${o.view === 'courses' ? '<script src="/admin/world.js"></script>\n' : ''}<script src="/admin/app.js"></script>
</body>
</html>`;
}

const CSS = `@font-face { font-family: "Hanken Grotesk"; src: url("/fonts/hanken-grotesk-latin.woff2") format("woff2"); font-weight: 400 600; font-display: swap; }
@font-face { font-family: "Source Serif 4"; src: url("/fonts/source-serif-4-latin.woff2") format("woff2"); font-weight: 400 600; font-display: swap; }
:root {
  color-scheme: dark;
  --bg: #111112; --side: #161618; --panel: #19191B; --rule: #262629; --rule2: #333337; --hover: #202023;
  --text: #ECEBE7; --text2: #A8A7A2; --muted: #7C7C7F;
  --ios: #338CED; --android: #E76624; --teal: #00A888; --mine: #F2C14E; --up: #5CC28F; --down: #EB6263; --accent: #FF8C4A;
  --num: "Source Serif 4", Georgia, serif;
  /* Greys for what is beside the point: left-out callers, map dots, chips. And the heat scale's steps. */
  --g1: #6E6E73; --g2: #4A4A4F; --g3: #323236; --chip: #232326; --on: #2A2A2E; --wash: rgba(255, 255, 255, .05); --wash2: rgba(255, 255, 255, .035);
  --h1: #1E2826; --h2: rgba(0, 168, 136, .30); --h3: rgba(0, 168, 136, .52); --h4: rgba(0, 168, 136, .76); --h5: #00B894;
  --src-club: #D9D7D0; --src-osm: #8C8B87; --src-scan: #C99A2E; --src-none: #333336;
  --tip: #232326; --shadow: rgba(0, 0, 0, .45);
  --dock: linear-gradient(180deg, rgba(42, 42, 46, .78), rgba(24, 24, 27, .82)); --dock-solid: linear-gradient(180deg, rgba(40, 40, 44, .94), rgba(22, 22, 25, .96)); --dock-edge: rgba(255, 255, 255, .08);
  --tile: linear-gradient(180deg, #303034 0%, #222225 100%); --tile-hover: linear-gradient(180deg, #3A3A3F 0%, #28282C 100%); --tile-edge: inset 0 1px 0 rgba(255, 255, 255, .09), inset 0 0 0 1px rgba(255, 255, 255, .04), 0 4px 10px rgba(0, 0, 0, .35);
}
/* In the light: paper and ink, the same marks a step darker so they hold against white. */
@media (prefers-color-scheme: light) {
  :root {
    color-scheme: light;
    --bg: #F6F5F1; --side: #F1F0EB; --panel: #FDFCFA; --rule: #E6E4DD; --rule2: #D3D1C9; --hover: #F2F0EA;
    --text: #1C1C1A; --text2: #56554F; --muted: #86847D;
    --ios: #1F6FD1; --android: #D2561A; --teal: #00876E; --mine: #C28A12; --up: #1E8E5A; --down: #C8393A; --accent: #D9601F;
    --g1: #8E8C85; --g2: #B5B3AB; --g3: #D6D4CC; --chip: #ECEAE4; --on: #FFFFFF; --wash: rgba(0, 0, 0, .04); --wash2: rgba(60, 50, 20, .045);
    --h1: #E4EBE7; --h2: rgba(0, 135, 110, .28); --h3: rgba(0, 135, 110, .50); --h4: rgba(0, 135, 110, .74); --h5: #00876E;
    --src-club: #3A3A37; --src-osm: #8E8C85; --src-scan: #E0B04A; --src-none: #DDDBD3;
    --tip: #FFFFFF; --shadow: rgba(40, 36, 20, .16);
    --dock: linear-gradient(180deg, rgba(255, 255, 255, .86), rgba(244, 243, 238, .9)); --dock-solid: linear-gradient(180deg, rgba(255, 255, 255, .96), rgba(244, 243, 238, .97)); --dock-edge: rgba(0, 0, 0, .08);
    --tile: linear-gradient(180deg, #FFFFFF 0%, #EFEDE7 100%); --tile-hover: linear-gradient(180deg, #FFFFFF 0%, #E6E4DD 100%); --tile-edge: inset 0 0 0 1px rgba(0, 0, 0, .07), 0 2px 6px rgba(40, 36, 20, .10);
  }
}
* { box-sizing: border-box; }
html { -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; }
html, body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 "Hanken Grotesk", system-ui, sans-serif; -webkit-font-smoothing: antialiased; font-variant-numeric: tabular-nums; }
a { color: inherit; text-decoration: none; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.brand { display: flex; align-items: center; gap: 8px; margin-bottom: 18px; color: var(--muted); font-size: 12.5px; }
.brand img { border-radius: 5px; }
.brand b { color: var(--text); font: 500 14px/1 var(--num); }
.brand span::before { content: "/"; margin-right: 8px; color: var(--rule2); }
button { font: inherit; font-size: 12.5px; color: var(--text2); background: none; border: 1px solid var(--rule2); border-radius: 8px; padding: 6px 10px; cursor: pointer; }
.ico { flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

/* The dock: a floating bar of square tiles along the bottom. On a computer the tiles under the pointer grow
   (app.js sets --s on each, 1 to 1.5, by its distance from the pointer) and push their neighbours aside; the
   page's name shows above the one pointed at; the page you are on has a lit tile and a dot under it. */
.dock { position: fixed; left: 0; right: 0; bottom: max(18px, env(safe-area-inset-bottom)); z-index: 20; display: flex; justify-content: center; pointer-events: none; }
.dock-bar { pointer-events: auto; display: flex; align-items: flex-end; gap: 10px; padding: 9px 10px 10px; border-radius: 22px;
  background: var(--dock); border: 1px solid var(--dock-edge);
  box-shadow: 0 18px 50px var(--shadow), 0 2px 8px var(--shadow);
  -webkit-backdrop-filter: blur(22px) saturate(150%); backdrop-filter: blur(22px) saturate(150%); }
.dock form { display: contents; }
.di { --s: 1; position: relative; display: block; width: calc(46px * var(--s)); height: calc(46px * var(--s)); padding: 0; border: 0; background: none; border-radius: 0; cursor: pointer; color: var(--text2); flex: none; }
.di .tile { position: absolute; inset: 0; display: grid; place-items: center; border-radius: calc(13px * var(--s));
  background: var(--tile); box-shadow: var(--tile-edge);
  transition: background .2s, box-shadow .2s, color .2s; }
.di .ico { width: calc(21px * var(--s)); height: calc(21px * var(--s)); stroke-width: 1.7; }
.di:hover .tile, .di:focus-visible .tile { color: var(--text); background: var(--tile-hover); }
.di[aria-current] .tile { color: #fff; background: linear-gradient(180deg, #FF9F66 0%, #E86A2C 100%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .35), 0 6px 18px rgba(255, 140, 74, .35); }
.di[aria-current] .ico { stroke: #fff; }
.di[aria-current]::after { content: ""; position: absolute; left: 50%; bottom: -7px; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%; background: var(--text); }
.di:focus-visible { outline: none; } .di:focus-visible .tile { box-shadow: 0 0 0 2px var(--accent); }
.lbl { position: absolute; left: 50%; bottom: calc(100% + 10px); transform: translate(-50%, 4px); opacity: 0; pointer-events: none; white-space: nowrap;
  font-size: 12px; color: var(--text); background: var(--tip); border: 1px solid var(--rule2); border-radius: 7px; padding: 4px 9px;
  box-shadow: 0 6px 18px var(--shadow); transition: opacity .15s, transform .15s; }
.di:hover .lbl, .di:focus-visible .lbl { opacity: 1; transform: translate(-50%, 0); }
.dock .badge { position: absolute; top: -5px; right: -5px; min-width: 18px; height: 18px; display: grid; place-items: center; padding: 0 5px; font-size: 10.5px; font-weight: 600; color: #1A1408; background: var(--mine); border-radius: 999px; box-shadow: 0 0 0 2px var(--panel); }
.sep { width: 1px; height: 34px; margin: 0 2px 6px; background: var(--rule2); align-self: flex-end; }
@media (prefers-reduced-motion: reduce) { .di .tile, .lbl { transition: none; } *, *::before, *::after { animation: none !important; } }

.main { padding: 22px 32px 120px; min-width: 0; max-width: 1280px; margin: 0 auto; }
.top { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
h1 { margin: 0; font: 400 30px/1.1 var(--num); letter-spacing: -.01em; }
.top p { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
.range { display: flex; padding: 3px; gap: 2px; background: var(--panel); border: 1px solid var(--rule); border-radius: 10px; }
.range a { padding: 4px 11px; font-size: 12.5px; color: var(--text2); border-radius: 7px; }
.range a[aria-current] { background: var(--on); color: var(--text); box-shadow: 0 0 0 1px var(--rule); }
.range a:hover:not([aria-current]) { color: var(--text); }

.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.kpi, .panel { background: var(--panel); border: 1px solid var(--rule); border-radius: 12px; }
.kpi { display: block; width: 100%; padding: 14px 16px 14px; min-width: 0; text-align: left; font: inherit; color: inherit; }
.kpi > span { display: block; }
/* A headline number that is also a button: the big chart shows the one that is pressed. */
.kpi.pick { cursor: pointer; transition: border-color .2s, background .2s, box-shadow .2s; }
.kpi.pick:hover { border-color: var(--rule2); background: var(--hover); }
.kpi.pick[aria-pressed="true"] { border-color: var(--text2); box-shadow: inset 0 0 0 1px var(--text2); background: var(--panel); }
.kpi.pick[aria-pressed="false"] .k-value { color: var(--text2); }
/* This range against the one before: two bars on one scale, each with its number. */
.cmp { margin-top: 12px; display: grid !important; gap: 8px; }
.cmp-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; column-gap: 8px; row-gap: 4px; font-size: 11.5px; color: var(--muted); }
.cmp-row i { display: block; grid-row: 2; grid-column: 1 / -1; height: 5px; border-radius: 3px; width: var(--w); min-width: 3px; background: var(--teal); transform-origin: left; animation: growx .7s cubic-bezier(.2, .7, .2, 1) both; }
.cmp-row i.ios { background: var(--ios); } .cmp-row i.android { background: var(--android); } .cmp-row i.ink { background: var(--text2); } .cmp-row i.was { background: var(--g2); animation-delay: .12s; }
.cmp-row b { font-weight: 500; color: var(--text2); font-variant-numeric: tabular-nums; text-align: right; }
.cmp-row:first-child b { color: var(--text); }
.cmp-row em { font-style: normal; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@keyframes growx { from { transform: scaleX(0); } }
@keyframes growy { from { transform: scaleY(0); } }
@keyframes pop { from { opacity: 0; transform: scale(.4); } }
@keyframes fade { from { opacity: 0; } }
.k-label { color: var(--text2); font-size: 12.5px; }
.k-row { display: flex !important; align-items: baseline; gap: 8px; margin-top: 2px; }
.k-value { font: 400 30px/1.15 var(--num); font-variant-numeric: lining-nums tabular-nums; letter-spacing: -.01em; }
.k-foot { color: var(--muted); font-size: 12px; margin-top: 4px; }
.k-hint { color: var(--muted); font-size: 12px; line-height: 1.35; margin-top: 3px; }
.chg { font-size: 12.5px; color: var(--muted); } .chg.up { color: var(--up); } .chg.down { color: var(--down); }

.row { display: grid; gap: 12px; margin-bottom: 12px; }
.r-2-1 { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
.r-1-1 { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.row > .panel { margin: 0; }
.panel { padding: 16px 18px; margin-bottom: 12px; min-width: 0; }
.panel.flush { padding: 0; overflow: hidden; }
.p-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.flush .p-head { padding: 14px 18px 0; }
h2 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: .005em; }
h3 { margin: 18px 0 6px; font-size: 12.5px; font-weight: 500; color: var(--text2); }
.aside { color: var(--muted); font-size: 12.5px; }
.legend { display: flex; gap: 4px 14px; color: var(--text2); font-size: 12.5px; flex-wrap: wrap; align-items: center; }
.sw { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 6px; }
.sw.ios { background: var(--ios); } .sw.android { background: var(--android); } .sw.teal { background: var(--teal); }
.sw.line { width: 14px; height: 2px; background: var(--text); vertical-align: 3px; }
.sw.dots { width: 16px; height: 0; border-top: 2px dotted var(--muted); border-radius: 0; vertical-align: 3px; }
.sw.band { width: 12px; height: 12px; background: var(--wash2); vertical-align: -2px; }

/* The big chart (drawn by app.js). */
.hero { padding-bottom: 12px; }
.plot { position: relative; height: 320px; touch-action: pan-y; cursor: crosshair; -webkit-user-select: none; user-select: none; }
.plot svg { display: block; overflow: visible; }
.p-grid { stroke: var(--rule); } .p-grid.base { stroke: var(--rule2); }
.p-tick { fill: var(--muted); font-size: 11px; font-family: "Hanken Grotesk", system-ui, sans-serif; font-variant-numeric: tabular-nums; }
.p-band { fill: var(--wash2); }
.p-before { fill: none; stroke: var(--muted); stroke-width: 1.5; stroke-dasharray: 1.5 5; stroke-linecap: round; }
.p-line { fill: none; stroke-width: 2.25; stroke-linejoin: round; stroke-linecap: round; }
.p-line.teal { stroke: var(--teal); } .p-line.ios { stroke: var(--ios); } .p-line.android { stroke: var(--android); }
.p-area { stroke: none; opacity: .3; }
.p-area.teal { fill: var(--teal); } .p-area.ios { fill: var(--ios); } .p-area.android { fill: var(--android); }
.p-area.fade { opacity: 1; } .p-area.fade.teal { fill: url(#fade-teal); } .p-area.fade.ios { fill: url(#fade-ios); } .p-area.fade.android { fill: url(#fade-android); }
.s0 { stop-opacity: .34; } .s1 { stop-opacity: 0; }
.s0.teal, .s1.teal { stop-color: var(--teal); } .s0.ios, .s1.ios { stop-color: var(--ios); } .s0.android, .s1.android { stop-color: var(--android); }
.p-dot { stroke: var(--panel); stroke-width: 2; }
.p-dot.teal { fill: var(--teal); } .p-dot.ios { fill: var(--ios); } .p-dot.android { fill: var(--android); } .p-dot.was { fill: var(--muted); }
.p-dot.open { fill: var(--panel); stroke-width: 2; } .p-dot.open.teal { stroke: var(--teal); } .p-dot.open.ios { stroke: var(--ios); } .p-dot.open.android { stroke: var(--android); }
.p-peak { fill: var(--text); font-size: 12px; font-weight: 600; font-family: "Hanken Grotesk", system-ui, sans-serif; }
.p-cross { stroke: var(--text2); stroke-width: 1; }
.p-col.teal { fill: var(--teal); } .p-col.ios { fill: var(--ios); } .p-col.android { fill: var(--android); } .p-col.open { fill-opacity: .4; }
.p-was { stroke: var(--text2); stroke-width: 2; stroke-dasharray: .1 4.5; stroke-linecap: round; }
.p-hover { fill: var(--text); opacity: .07; }
.plot-tip { position: absolute; top: 6px; z-index: 3; pointer-events: none; min-width: 168px; background: var(--tip); border: 1px solid var(--rule2); border-radius: 10px; padding: 9px 12px; font-size: 12.5px; line-height: 1.55; box-shadow: 0 10px 30px var(--shadow); }
.plot-tip b { display: block; font-weight: 600; margin-bottom: 3px; } .plot-tip b em { font-style: normal; font-weight: 400; color: var(--muted); }
.plot-tip div { display: flex; justify-content: space-between; gap: 18px; color: var(--text2); }
.plot-tip div span:last-child { color: var(--text); font-variant-numeric: tabular-nums; }
.plot-tip .sum { border-top: 1px solid var(--rule); margin-top: 3px; padding-top: 3px; }
.plot-tip .dim span:last-child { color: var(--muted); }
.plot-tip em { font-style: normal; color: var(--muted); } .plot-tip em.up { color: var(--up); } .plot-tip em.down { color: var(--down); }
.plot-note { position: absolute; left: 50%; top: 42%; transform: translate(-50%, -50%); max-width: 300px; text-align: center; color: var(--text2); font-size: 13px; line-height: 1.45; pointer-events: none; }
.fine.under { margin: -4px 4px 12px; }
.fine b { color: var(--text2); font-weight: 500; }
.note { color: var(--muted); } .note.bad { color: var(--down); }
.fine { margin: 10px 0 0; color: var(--muted); font-size: 12px; }
.lede { margin: 0; color: var(--text2); }
.dim { color: var(--muted); }
.mono { font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--muted); }
.empty { color: var(--muted); font-size: 13px; padding: 10px 0; }
.empty.pad { padding: 22px 18px; }
.empty.tall { min-height: 170px; display: grid; place-items: center; text-align: center; border: 1px dashed var(--rule2); border-radius: 10px; }

.big { font: 400 44px/1 var(--num); font-variant-numeric: lining-nums; margin: 2px 0 12px; }
.mini { list-style: none; margin: 0; padding: 0; font-size: 13px; }
.mini li { display: flex; justify-content: space-between; gap: 10px; padding: 7px 0; border-top: 1px solid var(--rule); }
.mini li span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.more { display: inline-block; margin-top: 12px; font-size: 13px; color: var(--accent); }
.more::after { content: " →"; }

.chart { display: block; width: 100%; height: auto; }
.chart .grid { stroke: var(--rule); } .chart .grid.base { stroke: var(--rule2); }
.tick { fill: var(--muted); font-size: 10.5px; font-family: "Hanken Grotesk", system-ui, sans-serif; }
.chart .ios { fill: var(--ios); } .chart .android { fill: var(--android); } .chart .teal { fill: var(--teal); }
.chart .hit { fill: transparent; } .chart.week g:hover .hit { fill: var(--wash); }
.lab { fill: var(--text); font-size: 11px; font-weight: 600; font-family: "Hanken Grotesk", system-ui, sans-serif; }
.chart.week { max-width: 560px; margin: 0 auto; }
.wcol .bar { fill: var(--teal); opacity: .45; transform-box: fill-box; transform-origin: bottom; animation: growy .7s cubic-bezier(.2, .7, .2, 1) both; animation-delay: var(--d, 0ms); }
.wcol.best .bar { opacity: 1; }
.wcol .lab, .wcol .tick.top { animation: fade .5s both; animation-delay: calc(var(--d, 0ms) + .35s); }
.tick.top { fill: var(--teal); font-weight: 600; }
.chart .avg { fill: none; stroke: var(--text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; pointer-events: none; }

.hbars { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.hbars li { display: grid; grid-template-columns: minmax(0, 1fr) auto; row-gap: 5px; font-size: 13px; }
.hb-num { text-align: right; color: var(--text); font-variant-numeric: tabular-nums; }
.hb-num em { font-style: normal; color: var(--muted); display: inline-block; min-width: 38px; }
.hbars.grow .hb-track { transform-origin: left; animation: growx .7s cubic-bezier(.2, .7, .2, 1) both; animation-delay: var(--d, 0ms); }
.hb-track { grid-column: 1 / -1; display: flex; gap: 2px; height: 6px; }
.hb-track span { display: block; height: 100%; border-radius: 2px; }
.hb-track .ios { background: var(--ios); } .hb-track .android { background: var(--android); } .hb-track .teal { background: var(--teal); }
.hbars.week li { grid-template-columns: 34px minmax(0, 1fr) 38px; align-items: center; column-gap: 10px; }
.hbars.week .hb-track { grid-column: 2; height: 10px; }

.cal-wrap { overflow-x: auto; }
.cal { display: block; width: 100%; height: auto; }
.cal.wide { min-width: 720px; } .cal.narrow { display: none; }
.cal rect { animation: fade .5s both; animation-delay: var(--d, 0ms); }
.cal .h0 { fill: transparent; stroke: var(--rule2); } .cal .h1 { fill: var(--h1); }
.cal .h2 { fill: var(--h2); } .cal .h3 { fill: var(--h3); } .cal .h4 { fill: var(--h4); } .cal .h5 { fill: var(--h5); }
.legend.scale { gap: 4px; } .legend.scale span { margin: 0 6px; }
.legend.scale i { display: inline-block; width: 11px; height: 11px; border-radius: 3px; }
.legend.scale .h1 { background: var(--h1); } .legend.scale .h2 { background: var(--h2); } .legend.scale .h3 { background: var(--h3); } .legend.scale .h4 { background: var(--h4); } .legend.scale .h5 { background: var(--h5); }

/* Who was counted: a hundred squares, one for each phone in a hundred, then a line for each kind. Players in colour, the rest grey. */
.counted { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.r-2-1 > .panel:first-child .counted { grid-template-columns: minmax(0, 300px) minmax(0, 1fr); gap: 28px; align-items: start; }
.r-2-1 > .panel:first-child .counted .waffle { grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 4px; }
.r-2-1 > .panel:first-child .counted .who { margin-top: 0; } .r-2-1 > .panel:first-child .counted .who li:first-child { border-top: 0; padding-top: 0; }
.waffle { display: grid; grid-template-columns: repeat(20, minmax(0, 1fr)); gap: 3px; }
.waffle i { aspect-ratio: 1; border-radius: 3px; animation: pop .4s cubic-bezier(.2, .9, .3, 1.2) both; animation-delay: var(--d, 0ms); }
.waffle-say { margin: 12px 0 2px; font-size: 13px; color: var(--text2); }
.waffle-say b { font: 400 22px/1.1 var(--num); color: var(--text); margin-right: 2px; }
.w-player { background: var(--teal); } .w-robot { background: var(--g1); } .w-owner { background: var(--g2); } .w-other { background: var(--g3); } .w-all { background: var(--g3); }
.who { list-style: none; margin: 12px 0 0; padding: 0; font-size: 13px; }
.who li { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--rule); }
.who li:first-child { padding-top: 10px; }
.who i { width: 8px; height: 8px; border-radius: 2px; align-self: center; }
.who .w-num { font-variant-numeric: tabular-nums; }
.who .w-num em { font-style: normal; color: var(--muted); display: inline-block; min-width: 40px; text-align: right; }
.who li:first-child .w-name, .who li:first-child .w-num { font-weight: 600; }

/* Day by day: a thin bar beside each day, players in colour and the left-out behind them in grey. */
.sw.lo { background: var(--g2); }
.tbl.days .c-bar { width: 34%; padding-left: 0; }
.tbl.days td:first-child { white-space: nowrap; }
.fold summary { cursor: pointer; font-size: 14px; font-weight: 600; list-style: none; display: flex; justify-content: space-between; align-items: center; }
.fold summary::-webkit-details-marker { display: none; }
.fold summary::after { content: "+"; color: var(--muted); font-weight: 400; font-size: 18px; line-height: 1; }
.fold[open] summary::after { content: "–"; }
.fold[open] summary { margin-bottom: 10px; }
.pbar { display: flex; gap: 2px; height: 6px; min-width: 60px; }
.pbar span { display: block; height: 100%; border-radius: 2px; }
.pbar, .share span { transform-origin: left; animation: growx .6s cubic-bezier(.2, .7, .2, 1) both; animation-delay: var(--d, 0ms); }
.pbar .teal { background: var(--teal); } .pbar .lo { background: var(--g2); }
.pbar span[style*="width:0.0%"] { display: none; }

/* What the numbers mean: a word, then its line. */
.means { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 28px; font-size: 13px; }
.means div { display: grid; grid-template-columns: 132px minmax(0, 1fr); gap: 12px; padding: 9px 0; border-top: 1px solid var(--rule); }
.means dt { color: var(--text); } .means dd { margin: 0; color: var(--text2); line-height: 1.45; }

/* The library map (drawn by app.js): land and dots on one canvas, the players' dots pulsing on another. */
.world { position: relative; width: 100%; flex: 1 1 auto; border-radius: 10px; overflow: hidden; cursor: default; touch-action: manipulation; }
.world::before { content: ''; display: block; padding-top: var(--ratio, 43.5%); }
.panel:has(> .world), .panel:has(.world) { display: flex; flex-direction: column; }
.world canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.world-live { pointer-events: none; }
.world.can { cursor: pointer; }
.world-bar { position: absolute; left: 8px; top: 8px; display: flex; align-items: center; gap: 10px; pointer-events: none; }
.world-out { pointer-events: auto; font: inherit; font-size: 12px; font-weight: 500; padding: 5px 11px; border-radius: 8px; border: 1px solid var(--rule); background: var(--panel); color: var(--text); cursor: pointer; }
.world-out:hover { background: var(--chip); }
.world-name { font-size: 12.5px; color: var(--text2); text-shadow: 0 0 6px var(--panel), 0 0 6px var(--panel); }
.keys.zoom li[data-zoom] { cursor: pointer; border-radius: 6px; }
.keys.zoom li[data-zoom]:hover, .keys.zoom li.on { background: var(--wash); }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--g1); margin-right: 6px; }
.dot.mine { background: var(--mine); width: 9px; height: 9px; vertical-align: -1px; }
.dot.course { background: var(--teal); }
.stack { display: flex; gap: 2px; height: 10px; }
.stack span { border-radius: 2px; min-width: 3px; }
.src-club { background: var(--src-club); } .src-osm { background: var(--src-osm); } .src-user { background: var(--mine); } .src-scan { background: var(--src-scan); } .src-none { background: var(--src-none); }
.keys { list-style: none; margin: 10px 0 0; padding: 0; font-size: 13px; }
.keys li { display: grid; grid-template-columns: minmax(0, 1fr) auto 84px; gap: 10px; padding: 3px 0; align-items: center; }
.keys li span { text-align: right; } .keys .k-name { text-align: left; }
.keys i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 8px; }

.tabs { display: flex; gap: 2px; padding: 8px 10px 0; border-bottom: 1px solid var(--rule); overflow-x: auto; }
.tabs a { display: flex; align-items: center; gap: 7px; padding: 9px 10px 10px; color: var(--text2); font-size: 13.5px; white-space: nowrap; border-bottom: 2px solid transparent; margin-bottom: -1px; }
.tabs a:hover { color: var(--text); }
.tabs a[aria-selected] { color: var(--text); border-bottom-color: var(--accent); }
.cnt { font-size: 11.5px; color: var(--muted); background: var(--chip); border-radius: 999px; padding: 0 7px; }
.tbl { width: 100%; border-collapse: collapse; font-size: 13.5px; }
.tbl th, .tbl td { padding: 10px 12px; text-align: left; border-top: 1px solid var(--rule); vertical-align: middle; white-space: nowrap; }
.tbl th:first-child, .tbl td:first-child { padding-left: 18px; white-space: normal; } .tbl th:last-child, .tbl td:last-child { padding-right: 18px; }
.tbl thead th { border-top: 0; color: var(--muted); font-weight: 400; font-size: 12px; padding-top: 12px; }
.tbl tbody tr:hover { background: var(--hover); }
.tbl .num { text-align: right; } .tbl .strong { font-weight: 600; }
.tbl .nm { display: block; } .tbl .sub { display: block; color: var(--muted); font-size: 12px; }
.tbl tr.me .nm { font-weight: 600; }
.s-kind { display: none; }
.share { display: block; height: 3px; margin-top: 5px; max-width: 150px; background: var(--rule); border-radius: 2px; }
.share span { display: block; height: 100%; background: var(--text2); border-radius: 2px; }
.st { font-size: 12.5px; color: var(--text2); }
.st::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; background: var(--muted); }
.dc .ai { display: block; white-space: normal; margin-top: 4px; font-size: 12px; color: var(--muted); max-width: 240px; margin-left: auto; line-height: 1.35; }
.dc .acts { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; }
.dc .act { font: inherit; font-size: 12px; color: var(--text); background: transparent; border: 1px solid var(--rule2); border-radius: 8px; padding: 6px 10px; cursor: pointer; }
.dc .act:hover { border-color: var(--muted); }
.dc .act.approve { border-color: var(--up); color: var(--up); }
@media (max-width: 760px) { .dc .act { padding: 9px 12px; } .dc .ai { max-width: 180px; } }
.st.live::before { background: var(--up); } .st.waiting::before { background: var(--mine); } .st.declined { color: var(--muted); }
.pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 18px; border-top: 1px solid var(--rule); color: var(--muted); font-size: 12.5px; }
.pgs { display: flex; align-items: center; gap: 4px; }
.pg { min-width: 28px; height: 28px; display: grid; place-items: center; padding: 0 8px; border-radius: 7px; border: 1px solid var(--rule2); color: var(--text2); }
a.pg:hover { color: var(--text); background: var(--hover); }
.pg.off { opacity: .35; } .pg.now { border-color: transparent; color: var(--text2); }

#tip { position: fixed; z-index: 9; pointer-events: none; background: var(--tip); border: 1px solid var(--rule2); border-radius: 8px; padding: 7px 10px; font-size: 12.5px; line-height: 1.5; min-width: 130px; box-shadow: 0 10px 30px var(--shadow); }
#tip b { display: block; font-weight: 600; margin-bottom: 2px; }
#tip div { display: flex; justify-content: space-between; gap: 16px; color: var(--text2); }
#tip div span:last-child { color: var(--text); }

@media (max-width: 1000px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .r-2-1, .r-1-1 { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .r-2-1 > .panel:first-child .counted { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .r-2-1 > .panel:first-child .counted .waffle { grid-template-columns: repeat(20, minmax(0, 1fr)); gap: 3px; }
  .r-2-1 > .panel:first-child .counted .who { margin-top: 12px; } .r-2-1 > .panel:first-child .counted .who li:first-child { border-top: 1px solid var(--rule); padding-top: 10px; }
}
@media (max-width: 760px) {
  .dock { bottom: max(10px, env(safe-area-inset-bottom)); }
  .dock-bar { gap: 8px; padding: 8px 9px 9px; border-radius: 20px; background: var(--dock-solid); }
  .lbl { display: none; }
  .main { padding: 14px 12px calc(112px + env(safe-area-inset-bottom)); }
  .range { width: 100%; } .range a { flex: 1; text-align: center; padding: 9px 0; font-size: 13px; }
  .pg { min-width: 40px; height: 40px; }
  .more { padding: 10px 0 4px; }
  .tabs a { padding: 12px 10px; }
  .tabs { -webkit-mask-image: linear-gradient(90deg, #000 85%, transparent); mask-image: linear-gradient(90deg, #000 85%, transparent); }
  .di { width: 50px; height: 50px; } .di .tile { border-radius: 14px; } .di .ico { width: 22px; height: 22px; }
  .di:active .tile { transform: scale(.92); }
  .di .tile { transition: transform .12s, background .2s, box-shadow .2s; }
  .top { flex-direction: column; align-items: flex-start; gap: 10px; }
  h1 { font-size: 26px; }
  .kpis { gap: 8px; } .kpi { padding: 12px 12px 10px; } .k-value { font-size: 24px; }
  .plot { height: 240px; } .plot-tip { min-width: 150px; font-size: 12px; }
  .r-1-1 { grid-template-columns: minmax(0, 1fr); }
  .cmp-row { font-size: 11px; }
  .cal.wide { display: none; } .cal.narrow { display: block; }
  .k-hint { font-size: 11.5px; }
  .means { grid-template-columns: minmax(0, 1fr); } .means div { grid-template-columns: 104px minmax(0, 1fr); }
  .tbl.days .c-bar { width: 22%; } .pbar { min-width: 40px; }
  .tbl.days th, .tbl.days td { padding-left: 5px; padding-right: 5px; }
  .tbl th, .tbl td { padding: 9px 8px; } .tbl th:first-child, .tbl td:first-child { padding-left: 14px; } .tbl th:last-child, .tbl td:last-child { padding-right: 14px; }
  .tbl.cl th:nth-child(2), .tbl.cl td:nth-child(2), .tbl.cl th:nth-child(3), .tbl.cl td:nth-child(3), .c-from, .c-wait, .c-x { display: none; }
  .tbl { font-size: 13px; } .s-kind { display: inline; }
  .panel:has(.tbl[data-keep]) th { display: table-cell; }
}`;

// The page's script. String.raw: a backslash here is the browser's, not this file's.
const JS = String.raw`(function () {
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fmt = function (v, dp) { return Number(v || 0).toLocaleString('en-AU', { maximumFractionDigits: dp || 0 }); };
  var ease = function (t) { return 1 - Math.pow(1 - t, 3); };

  // ---- the small card that follows the pointer over a bar, a square or a row ----
  var tip = document.getElementById('tip');
  function show(e) {
    var g = e.target.closest && e.target.closest('[data-tip]');
    if (!g) { tip.hidden = true; return; }
    var parts = g.getAttribute('data-tip').split('|');
    tip.innerHTML = '';
    var b = document.createElement('b'); b.textContent = parts[0]; tip.appendChild(b);
    for (var i = 1; i < parts.length; i++) {
      var row = document.createElement('div'), kv = parts[i].split('\t');
      for (var j = 0; j < kv.length; j++) { var s = document.createElement('span'); s.textContent = kv[j]; row.appendChild(s); }
      tip.appendChild(row);
    }
    tip.hidden = false;
    var vw = document.documentElement.clientWidth, x = Math.min(e.clientX + 14, vw - tip.offsetWidth - 12), y = e.clientY - tip.offsetHeight - 12;
    tip.style.left = Math.max(8, x) + 'px'; tip.style.top = (y < 8 ? e.clientY + 16 : y) + 'px';
  }
  document.addEventListener('mousemove', show);
  document.addEventListener('mouseleave', function () { tip.hidden = true; });
  // On a phone there is no pointer: a tap shows the numbers, a tap anywhere else or a scroll hides them.
  if (window.matchMedia('(hover: none)').matches) {
    document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-tip]')) show(e); else tip.hidden = true; });
    window.addEventListener('scroll', function () { tip.hidden = true; }, { passive: true });
  }
  document.querySelectorAll('.cal-wrap').forEach(function (w) { w.scrollLeft = w.scrollWidth; });

  // ---- headline numbers count up to their value ----
  if (!reduce) document.querySelectorAll('[data-count]').forEach(function (el) {
    var text = el.textContent, to = parseFloat(text.replace(/,/g, ''));
    if (!isFinite(to) || !to) return;
    var dp = (text.split('.')[1] || '').length, t0 = performance.now();
    (function step(now) {
      var t = Math.min(1, (now - t0) / 700);
      el.textContent = fmt(to * ease(t), dp) + (dp && t < 1 && fmt(to * ease(t), dp).indexOf('.') < 0 ? '.0' : '');
      if (t < 1) requestAnimationFrame(step); else el.textContent = text;
    })(t0);
  });

  // ---- the big chart ----
  // A smooth line through the points that never overshoots them (so a quiet day never dips below nothing).
  function curve(p) {
    var n = p.length, i, out = p[0][0].toFixed(1) + ',' + p[0][1].toFixed(1);
    if (n === 2) return out + 'L' + p[1][0].toFixed(1) + ',' + p[1][1].toFixed(1);
    if (n < 2) return out;
    var dx = [], dy = [], m = [];
    for (i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0]; dy[i] = (p[i + 1][1] - p[i][1]) / dx[i]; }
    m[0] = dy[0]; m[n - 1] = dy[n - 2];
    for (i = 1; i < n - 1; i++) m[i] = dy[i - 1] * dy[i] <= 0 ? 0 : 3 * (dx[i - 1] + dx[i]) / ((2 * dx[i] + dx[i - 1]) / dy[i - 1] + (dx[i] + 2 * dx[i - 1]) / dy[i]);
    for (i = 0; i < n - 1; i++) {
      var h = dx[i] / 3;
      out += 'C' + (p[i][0] + h).toFixed(1) + ',' + (p[i][1] + m[i] * h).toFixed(1) + ' ' + (p[i + 1][0] - h).toFixed(1) + ',' + (p[i + 1][1] - m[i + 1] * h).toFixed(1) + ' ' + p[i + 1][0].toFixed(1) + ',' + p[i + 1][1].toFixed(1);
    }
    return out;
  }
  // Stretches of the line that have numbers (a gap is a day with none yet).
  function runs(vals, upTo) {
    var out = [], cur = null;
    for (var i = 0; i < vals.length; i++) {
      if (vals[i] == null || (upTo != null && i > upTo)) { cur = null; continue; }
      if (!cur) out.push(cur = []);
      cur.push(i);
    }
    return out;
  }
  function niceTop(max) {
    var raw = Math.max(max, 1) / 3, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / mag;
    var step = Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag);
    return { step: step, top: Math.ceil(max * 1.12 / step) * step };
  }

  document.querySelectorAll('.plot').forEach(function (el) {
    var cfg = JSON.parse(el.getAttribute('data-plot')), n = cfg.labels.length;
    var panel = el.closest('.panel'), title = panel && panel.querySelector('[data-plot-title]'), legend = panel && panel.querySelector('[data-plot-legend]');
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg'), main = document.createElementNS(NS, 'g'), over = document.createElementNS(NS, 'g');
    svg.setAttribute('role', 'img'); svg.appendChild(main); svg.appendChild(over); el.appendChild(svg);
    var card = document.createElement('div'); card.className = 'plot-tip'; card.hidden = true; el.appendChild(card);
    var note = document.createElement('div'); note.className = 'plot-note'; note.hidden = true; el.appendChild(note);
    var key = cfg.pick, W = 0, H = 0, at = -1, drawn = null, raf = 0;
    var pad = { l: 36, r: 14, t: 20, b: 28 };

    // What a headline number looks like on the chart: its parts stacked, their total, and the range before.
    function shape(k) {
      var m = cfg.metrics[k], stack = [], total = [], i, j;
      for (i = 0; i < n; i++) {
        var sum = 0, none = false;
        for (j = 0; j < m.parts.length; j++) { var v = m.parts[j].values[i]; if (v == null) none = true; else sum += v; }
        total[i] = none ? null : sum;
      }
      for (j = 0; j < m.parts.length; j++) { stack[j] = []; for (i = 0; i < n; i++) stack[j][i] = total[i] == null ? null : (j ? stack[j - 1][i] : 0) + m.parts[j].values[i]; }
      var max = 1, known = 0, quiet = 0;
      for (i = 0; i < n; i++) { if (total[i] > max) max = total[i]; if (m.before[i] > max) max = m.before[i]; if (total[i] != null) { known++; if (!total[i]) quiet++; } }
      // Small or patchy numbers (three scans one day, none the next) read best as a column a day; a busy, steady number as a line.
      var cols = max <= 12 || (known > 0 && quiet / known > 0.3);
      return { m: m, stack: stack, total: total, before: m.before.slice(), top: niceTop(max).top, step: niceTop(max).step, cols: cols };
    }
    // Part of the way from one shape to the next: every point slides, and so does the scale.
    function between(a, b, t) {
      var mix = function (x, y) { return y == null ? null : (x == null ? 0 : x) + (y - (x == null ? 0 : x)) * t; };
      var row = function (x, y) { return y.map(function (v, i) { return mix(x ? x[i] : 0, v); }); };
      return { m: b.m, total: row(a && a.total, b.total), before: row(a && a.before, b.before), step: b.step, cols: b.cols,
        stack: b.stack.map(function (s, j) { return row(a && a.stack[j], s); }), top: a ? a.top + (b.top - a.top) * t : b.top };
    }
    var cols = false;
    function X(i) { var pw = W - pad.l - pad.r; return cols ? pad.l + (i + 0.5) * pw / n : n < 2 ? pad.l + pw / 2 : pad.l + i * pw / (n - 1); }
    // A column standing on the baseline with a rounded top.
    function col(x, y0, y1, w, r) {
      r = Math.max(0, Math.min(r, w / 2, y0 - y1));
      return 'M' + x.toFixed(1) + ',' + y0.toFixed(1) + 'V' + (y1 + r).toFixed(1) + 'Q' + x.toFixed(1) + ',' + y1.toFixed(1) + ' ' + (x + r).toFixed(1) + ',' + y1.toFixed(1) + 'H' + (x + w - r).toFixed(1) + 'Q' + (x + w).toFixed(1) + ',' + y1.toFixed(1) + ' ' + (x + w).toFixed(1) + ',' + (y1 + r).toFixed(1) + 'V' + y0.toFixed(1) + 'Z';
    }

    function draw(s) {
      drawn = s; cols = !!s.cols;
      var Y = function (v) { return pad.t + (H - pad.t - pad.b) * (1 - v / s.top); };
      var base = Y(0), out = '', m = s.m, i, j, single = m.parts.length === 1;
      var stepX = cols ? (W - pad.l - pad.r) / n : n > 1 ? (W - pad.l - pad.r) / (n - 1) : 0;
      out += '<defs>' + m.parts.map(function (p) { return '<linearGradient id="fade-' + p.cls + '" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="s0 ' + p.cls + '"/><stop offset="1" class="s1 ' + p.cls + '"/></linearGradient>'; }).join('') + '</defs>';
      // Weekends, lightly shaded: golf has a week to it.
      for (i = 0; i < n; i++) if (cfg.weekend[i]) {
        var x0 = Math.max(pad.l, X(i) - stepX / 2), x1 = Math.min(W - pad.r, X(i) + stepX / 2);
        out += '<rect class="p-band" x="' + x0.toFixed(1) + '" y="' + pad.t + '" width="' + Math.max(0, x1 - x0).toFixed(1) + '" height="' + (base - pad.t).toFixed(1) + '"/>';
      }
      for (var v = 0; v <= s.top + 1e-9; v += s.step) {
        out += '<line class="p-grid' + (v === 0 ? ' base' : '') + '" x1="' + pad.l + '" x2="' + (W - pad.r) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"/><text class="p-tick" x="' + (pad.l - 8) + '" y="' + (Y(v) + 3.5).toFixed(1) + '" text-anchor="end">' + fmt(v) + '</text>';
      }
      var every = Math.max(1, Math.ceil(n / (W > 760 ? 9 : W > 480 ? 6 : 4)));
      var room = X(n - 1) - cfg.labels[n - 1].length * (cols ? 3.2 : 6.4) - 10;      // where the last label begins
      for (i = 0; i < n; i++) {
        var last = i === n - 1;
        if ((i % every === 0 && X(i) + cfg.labels[i].length * 3.2 < room) || last) out += '<text class="p-tick" x="' + X(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + (cols ? 'middle' : last ? 'end' : i === 0 ? 'start' : 'middle') + '">' + cfg.labels[i] + '</text>';
      }
      var topLine = s.stack[m.parts.length - 1], topCls = m.parts[m.parts.length - 1].cls;
      if (cols) {
        // A column a day, its parts stacked with a sliver between them. Today is not over, so its column is pale.
        // The same day in the range before is a dotted mark across the column.
        var bw = Math.max(2, Math.min(28, stepX * 0.62));
        for (i = 0; i < n; i++) {
          if (s.total[i] != null) for (j = 0; j < m.parts.length; j++) {
            var y1 = Y(s.stack[j][i]), y0 = j ? Y(s.stack[j - 1][i]) - 2 : base, lastPart = j === m.parts.length - 1;
            if (y0 - y1 > 0.4) out += '<path class="p-col ' + m.parts[j].cls + (i === m.now ? ' open' : '') + '" d="' + col(X(i) - bw / 2, y0, y1, bw, lastPart ? 4 : 0) + '"/>';
          }
          if (s.before[i] > 0) out += '<line class="p-was" x1="' + (X(i) - bw / 2 - 2).toFixed(1) + '" x2="' + (X(i) + bw / 2 + 2).toFixed(1) + '" y1="' + Y(s.before[i]).toFixed(1) + '" y2="' + Y(s.before[i]).toFixed(1) + '"/>';
        }
      } else {
      // The range before, dotted, behind everything.
      runs(s.before).forEach(function (r) { if (r.length > 1) out += '<path class="p-before" d="M' + curve(r.map(function (i) { return [X(i), Y(s.before[i])]; })) + '"/>'; });
      // Each part: a wash under its line, then the line. Today is not over, so it stands apart as an open dot.
      var solidTo = m.now >= 0 ? m.now - 1 : null;
      for (j = 0; j < m.parts.length; j++) {
        var cls = m.parts[j].cls;
        runs(s.total, solidTo).forEach(function (r) {
          var topPts = r.map(function (i) { return [X(i), Y(s.stack[j][i])]; });
          if (r.length > 1) {
            var under = j ? r.slice().reverse().map(function (i) { return [X(i), Y(s.stack[j - 1][i])]; }) : [[X(r[r.length - 1]), base], [X(r[0]), base]];
            out += '<path class="p-area ' + cls + (single ? ' fade' : '') + '" d="M' + curve(topPts) + 'L' + (j ? curve(under) : under[0][0].toFixed(1) + ',' + base.toFixed(1) + 'L' + under[1][0].toFixed(1) + ',' + base.toFixed(1)) + 'Z"/>';
            out += '<path class="p-line ' + cls + '" d="M' + curve(topPts) + '"/>';
          } else out += '<circle class="p-dot ' + cls + '" cx="' + topPts[0][0].toFixed(1) + '" cy="' + topPts[0][1].toFixed(1) + '" r="4"/>';
        });
      }
      if (m.now > 0 && s.total[m.now] != null && s.total[m.now - 1] != null) {
        out += '<circle class="p-dot open ' + topCls + '" cx="' + X(m.now).toFixed(1) + '" cy="' + Y(topLine[m.now]).toFixed(1) + '" r="4"/>';
      }
      }
      // The best finished day says its number.
      var best = -1;
      for (i = 0; i < n; i++) if (i !== m.now && s.total[i] != null && (best < 0 || s.total[i] > s.total[best])) best = i;
      if (best >= 0 && s.total[best] > 0) {
        var bx = X(best), by = Y(s.total[best]);
        out += (cols ? '' : '<circle class="p-dot ' + topCls + '" cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="4"/>') + '<text class="p-peak" x="' + Math.max(pad.l + 14, Math.min(W - pad.r - 14, bx)).toFixed(1) + '" y="' + (by - 10).toFixed(1) + '" text-anchor="middle">' + fmt(target.total[best], m.dp) + '</text>';
      }
      main.innerHTML = out;
      if (at >= 0) point(at);
    }

    var target = shape(key);
    function go(from) {
      cancelAnimationFrame(raf);
      target = shape(key);
      var known = target.total.filter(function (v) { return v != null; }).length;
      note.hidden = !(known < 2 && target.m.empty); note.textContent = target.m.empty || '';
      if (title) title.textContent = target.m.title;
      if (legend) legend.innerHTML = target.m.parts.map(function (p) { return '<span><i class="sw ' + p.cls + '"></i>' + p.name + '</span>'; }).join('') + '<span><i class="sw dots"></i>' + cfg.was + '</span>' + (cfg.weekend.indexOf(1) >= 0 ? '<span><i class="sw band"></i>Weekend</span>' : '');
      svg.setAttribute('aria-label', target.m.title);
      if (reduce) { draw(between(null, target, 1)); return; }
      var same = from && from.stack.length === target.stack.length && !!from.cols === !!target.cols, t0 = performance.now(), dur = from ? 520 : 900;
      (function step(now) {
        var t = Math.min(1, (now - t0) / dur);
        draw(between(same ? from : null, target, ease(t)));
        if (t < 1) raf = requestAnimationFrame(step);
      })(t0);
    }
    function size() {
      var w = el.clientWidth, h = el.clientHeight;
      if (!w || (w === W && h === H)) return false;
      W = w; H = h; svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('width', W); svg.setAttribute('height', H);
      return true;
    }

    // Under the pointer (or the finger): a line down the day, a dot on each line, and the day's numbers.
    function point(i) {
      at = i;
      var s = drawn, m = s.m, Y = function (v) { return pad.t + (H - pad.t - pad.b) * (1 - v / s.top); }, x = X(i), out = '';
      if (cols) { var sw = (W - pad.l - pad.r) / n; out += '<rect class="p-hover" x="' + (x - sw / 2).toFixed(1) + '" y="' + pad.t + '" width="' + sw.toFixed(1) + '" height="' + (Y(0) - pad.t).toFixed(1) + '"/>'; }
      else out += '<line class="p-cross" x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + pad.t + '" y2="' + Y(0).toFixed(1) + '"/>';
      if (!cols && s.before[i] != null) out += '<circle class="p-dot was" cx="' + x.toFixed(1) + '" cy="' + Y(s.before[i]).toFixed(1) + '" r="3.5"/>';
      if (!cols && s.total[i] != null) m.parts.forEach(function (p, j) { out += '<circle class="p-dot ring ' + p.cls + '" cx="' + x.toFixed(1) + '" cy="' + Y(s.stack[j][i]).toFixed(1) + '" r="5"/>'; });
      over.innerHTML = out;
      var t = target, rows = '<b>' + cfg.full[i] + (i === m.now ? ' <em>so far</em>' : '') + '</b>';
      if (t.total[i] == null) rows += '<div><span>No number yet</span></div>';
      else {
        m.parts.forEach(function (p) { rows += '<div><span><i class="sw ' + p.cls + '"></i>' + p.name + '</span><span>' + fmt(p.values[i], m.dp) + '</span></div>'; });
        if (m.parts.length > 1) rows += '<div class="sum"><span>Together</span><span>' + fmt(t.total[i], m.dp) + '</span></div>';
      }
      if (t.before[i] != null) {
        var diff = t.total[i] != null && t.before[i] ? Math.round(100 * (t.total[i] - t.before[i]) / t.before[i]) : null;
        rows += '<div><span><i class="sw dots"></i>' + cfg.wasDay + '</span><span>' + fmt(t.before[i], m.dp) + (diff == null || i === m.now ? '' : ' <em class="' + (diff > 0 ? 'up' : diff < 0 ? 'down' : '') + '">' + (diff > 0 ? '+' : diff < 0 ? '−' : '±') + Math.abs(diff) + '%</em>') + '</span></div>';
      }
      if (m.extra && m.extra.values[i] != null && t.total[i] != null) rows += '<div class="dim"><span>' + m.extra.name + '</span><span>' + fmt(m.extra.values[i]) + '</span></div>';
      card.innerHTML = rows; card.hidden = false;
      var cw = card.offsetWidth, left = x + 14 + cw > W ? x - 14 - cw : x + 14;
      card.style.left = Math.max(4, left) + 'px';
    }
    function leave() { at = -1; over.innerHTML = ''; card.hidden = true; }
    function move(e) {
      if (!drawn || n < 1) return;
      var r = el.getBoundingClientRect(), px = e.clientX - r.left;
      var i = cols ? Math.floor((px - pad.l) / ((W - pad.l - pad.r) / n)) : n < 2 ? 0 : Math.round((px - pad.l) / ((W - pad.l - pad.r) / (n - 1)));
      point(Math.max(0, Math.min(n - 1, i)));
    }
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerdown', move);
    el.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') leave(); });
    document.addEventListener('pointerdown', function (e) { if (!el.contains(e.target)) leave(); });

    // The headline numbers above the chart are its buttons.
    var picks = document.querySelectorAll('.pick[data-pick]');
    picks.forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-pick');
        if (!cfg.metrics[k] || k === key) return;
        key = k; leave();
        picks.forEach(function (o) { o.setAttribute('aria-pressed', o === b ? 'true' : 'false'); });
        go(drawn);
      });
    });
    size(); go(null);
    if (window.ResizeObserver) new ResizeObserver(function () { if (size() && drawn) { cancelAnimationFrame(raf); draw(between(null, target, 1)); } }).observe(el);
  });

  // ---- the library map: every country's outline, a dot for every course, a pulsing one for each from a player ----
  var wm = document.querySelector('.world'), WD = window.PENCIL_WORLD;
  if (wm && WD) (function () {
    var land = wm.querySelector('.world-land'), live = wm.querySelector('.world-live'), out = wm.querySelector('.world-out'), label = wm.querySelector('.world-name'), card = wm.querySelector('.world-tip');
    var lc = land.getContext('2d'), vc = live.getContext('2d'), MW = WD.w, MH = WD.h, TAU = 6.2832;
    var stats = JSON.parse(wm.getAttribute('data-cc') || '{}'), mine = JSON.parse(wm.getAttribute('data-mine') || '[]');
    var bin = atob(wm.getAttribute('data-pts') || ''), pts = new Float32Array(bin.length >> 1), i;
    for (i = 0; i < pts.length; i++) pts[i] = (bin.charCodeAt(2 * i) | bin.charCodeAt(2 * i + 1) << 8) / 60;
    var lands = WD.c.map(function (c) { var st = stats[c[0]] || [0, 0]; return { cc: c[0], name: c[1], path: new Path2D(c[2]), box: c[3], n: st[0], carded: st[1] }; });
    var cw = 0, ch = 0, dpr = 1, home = { x: 0, y: 0, s: 1 }, view = { x: 0, y: 0, s: 1 }, hover = null, focus = null, raf = 0, shown = reduce ? 1 : 0, started = false, col = {};
    function colours() { var cs = getComputedStyle(wm); ['--panel', '--teal', '--mine', '--chip', '--g2', '--g3'].forEach(function (k) { col[k] = cs.getPropertyValue(k).trim(); }); }
    // The view that holds one country with room round it.
    function frame(c) {
      var b = c.box, bw = Math.max(b[2] - b[0], 6), bh = Math.max(b[3] - b[1], 6);
      var s = Math.min(cw / (bw * 1.3), ch / (bh * 1.3), home.s * 18);
      return { s: s, x: (b[0] + b[2]) / 2 - cw / s / 2, y: (b[1] + b[3]) / 2 - ch / s / 2 };
    }
    function size() {
      var w = wm.clientWidth, d = Math.min(2, window.devicePixelRatio || 1);
      if (!w || (w === cw && d === dpr && wm.clientHeight === ch)) return false;
      cw = w; ch = Math.max(1, wm.clientHeight); dpr = d;
      [land, live].forEach(function (c) { c.width = Math.round(cw * d); c.height = Math.round(ch * d); });
      // The far left and right edges are open ocean, so a little of them may go to let the land sit larger.
      home = { s: Math.min(cw / (MW * 0.9), ch / MH) }; home.x = (MW - cw / home.s) / 2; home.y = (MH - ch / home.s) / 2;
      view = focus ? frame(focus) : { x: home.x, y: home.y, s: home.s };
      return true;
    }
    function draw() {
      var s = view.s, k = s * dpr, x, y;
      lc.setTransform(1, 0, 0, 1, 0, 0); lc.clearRect(0, 0, land.width, land.height);
      // Land: countries with courses a shade stronger, a hairline of background between neighbours.
      lc.setTransform(k / 4, 0, 0, k / 4, -view.x * k, -view.y * k);
      lc.lineJoin = 'round'; lc.lineWidth = 4 * 0.8 / s; lc.strokeStyle = col['--panel'];
      for (var j = 0; j < lands.length; j++) { var c = lands[j]; lc.fillStyle = c === hover || c === focus ? col['--g2'] : c.n ? col['--g3'] : col['--chip']; lc.fill(c.path); lc.stroke(c.path); }
      // Courses: small and see-through from afar, so busy places read darker; larger as the map closes in.
      lc.setTransform(dpr, 0, 0, dpr, 0, 0);
      var z = Math.log(s / home.s) / Math.LN2, r = Math.min(2.3, 0.7 + z * 0.36), edge = shown * (MW + 40) - 40, d = stamp(r);
      lc.globalAlpha = Math.min(0.85, 0.36 + z * 0.1);
      for (j = 0; j < pts.length; j += 2) {
        if (pts[j] > edge) continue;
        x = (pts[j] - view.x) * s; y = (pts[j + 1] - view.y) * s;
        if (x < -4 || y < -4 || x > cw + 4 || y > ch + 4) continue;
        lc.drawImage(d, x - d.half, y - d.half, d.half * 2, d.half * 2);
      }
      lc.globalAlpha = 1;
    }
    // One disc, drawn once at the size wanted and then stamped for every course (quick, and overlaps build up).
    var disc = null;
    function stamp(r) {
      var px = Math.max(2, Math.ceil(r * dpr * 2 + 2));
      if (disc && disc.px === px && disc.r === r && disc.ink === col['--teal']) return disc;
      disc = document.createElement('canvas'); disc.width = disc.height = px;
      var c = disc.getContext('2d'); c.fillStyle = col['--teal']; c.beginPath(); c.arc(px / 2, px / 2, r * dpr, 0, TAU); c.fill();
      disc.px = px; disc.r = r; disc.ink = col['--teal']; disc.half = px / dpr / 2;
      return disc;
    }
    // The players' courses, on their own layer so their rings can keep moving without redrawing the land.
    var watching = false, ticking = false;
    function pulse(now) {
      ticking = false;
      vc.setTransform(dpr, 0, 0, dpr, 0, 0); vc.clearRect(0, 0, cw, ch);
      var edge = shown * (MW + 40) - 40, big = cw < 520 ? 0.72 : 1;      // smaller on a phone
      for (var j = 0; j < mine.length; j++) {
        if (mine[j][0] > edge) continue;
        var x = (mine[j][0] - view.x) * view.s, y = (mine[j][1] - view.y) * view.s;
        if (x < -20 || y < -20 || x > cw + 20 || y > ch + 20) continue;
        if (!reduce) {
          var t = ((now || 0) / 2600 + j * 0.37) % 1;
          vc.beginPath(); vc.arc(x, y, (4 + t * 13) * big, 0, TAU); vc.strokeStyle = col['--mine']; vc.globalAlpha = 0.6 * (1 - t); vc.lineWidth = 1.5; vc.stroke();
        }
        vc.globalAlpha = 1; vc.beginPath(); vc.arc(x, y, 4.2 * big, 0, TAU); vc.fillStyle = col['--mine']; vc.fill(); vc.lineWidth = 1.5; vc.strokeStyle = col['--panel']; vc.stroke();
      }
      if (!reduce && watching && mine.length) { ticking = true; requestAnimationFrame(pulse); }
    }
    function paint() { draw(); if (!ticking) pulse(performance.now()); }
    // Glide to a view: the middle of the map moves in a straight line while the scale changes evenly.
    function go(to, c) {
      focus = c; out.hidden = !c; label.textContent = c ? say(c).join(' · ') : '';
      document.querySelectorAll('[data-zoom]').forEach(function (li) { li.classList.toggle('on', !!c && li.getAttribute('data-zoom') === c.cc); });
      cancelAnimationFrame(raf);
      if (reduce) { view = to; paint(); return; }
      var from = view, t0 = performance.now(), fx = from.x + cw / from.s / 2, fy = from.y + ch / from.s / 2, tx = to.x + cw / to.s / 2, ty = to.y + ch / to.s / 2;
      (function step(now) {
        var t = Math.min(1, (now - t0) / 700), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, s = from.s * Math.pow(to.s / from.s, e);
        view = { s: s, x: fx + (tx - fx) * e - cw / s / 2, y: fy + (ty - fy) * e - ch / s / 2 };
        paint();
        if (t < 1) raf = requestAnimationFrame(step);
      })(t0);
    }
    function say(c) { return [c.name, c.n ? fmt(c.n) + (c.n === 1 ? ' course' : ' courses') : 'No courses yet'].concat(c.n ? [Math.round(100 * c.carded / c.n) + '% with a card'] : []); }
    // What is under the pointer: a player's course first, then the country.
    function under(e) {
      var r = land.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, mx = px / view.s + view.x, my = py / view.s + view.y, j;
      for (j = 0; j < mine.length; j++) if (Math.abs((mine[j][0] - view.x) * view.s - px) < 9 && Math.abs((mine[j][1] - view.y) * view.s - py) < 9) return { px: px, py: py, mine: mine[j] };
      lc.setTransform(1, 0, 0, 1, 0, 0);
      for (j = lands.length - 1; j >= 0; j--) if (lc.isPointInPath(lands[j].path, mx * 4, my * 4)) return { px: px, py: py, land: lands[j] };
      return { px: px, py: py };
    }
    function tell(u) {
      var rows = u.mine ? ['<b>' + String(u.mine[2]).replace(/[&<>]/g, '') + '</b>', '<div><span>From a player</span></div>'] : u.land ? say(u.land).map(function (t, k) { return k ? '<div><span>' + t + '</span></div>' : '<b>' + t + '</b>'; }) : null;
      if (!rows) { card.hidden = true; return; }
      card.innerHTML = rows.join(''); card.hidden = false;
      var w = card.offsetWidth, h = card.offsetHeight, left = u.px + 14 + w > cw ? u.px - 14 - w : u.px + 14;
      card.style.left = Math.max(4, left) + 'px'; card.style.top = Math.max(4, Math.min(ch - h - 4, u.py - h - 10)) + 'px';
    }
    wm.addEventListener('pointermove', function (e) {
      if (e.target === out) return;
      var u = under(e), was = hover;
      hover = u.land || null; wm.classList.toggle('can', !!u.land || !!focus);
      tell(u);
      if (was !== hover) draw();
    });
    wm.addEventListener('pointerleave', function () { card.hidden = true; if (hover) { hover = null; draw(); } });
    wm.addEventListener('click', function (e) {
      if (e.target === out) { go(home, null); return; }
      var u = under(e);
      if (u.land && u.land !== focus) go(frame(u.land), u.land); else if (focus) go(home, null);
      card.hidden = true;
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && focus) go(home, null); });
    document.querySelectorAll('[data-zoom]').forEach(function (li) {
      li.addEventListener('click', function () {
        var c = lands.filter(function (l) { return l.cc === li.getAttribute('data-zoom'); })[0];
        if (!c) return;
        if (c === focus) go(home, null); else go(frame(c), c);
        if (wm.getBoundingClientRect().top < 0) wm.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      });
    });
    // The dots arrive from the west the first time the map is seen.
    function arrive() {
      if (started) return; started = true;
      if (reduce) { shown = 1; paint(); return; }
      var t0 = performance.now();
      (function step(now) { shown = Math.min(1, (now - t0) / 1100); paint(); if (shown < 1) requestAnimationFrame(step); })(t0);
    }
    colours(); size(); paint();
    if (window.IntersectionObserver) new IntersectionObserver(function (es) { watching = es[0].isIntersecting; if (watching) { arrive(); if (!ticking) pulse(performance.now()); } }, { threshold: 0.2 }).observe(wm);
    else { watching = true; arrive(); }
    if (window.ResizeObserver) new ResizeObserver(function () { if (size()) paint(); }).observe(wm);
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', function () { colours(); paint(); });
  })();

  // ---- the dock: tiles near the pointer grow, the nearest most, easing toward their size each frame ----
  var bar = document.querySelector('.dock-bar');
  if (!bar || !window.matchMedia('(hover: hover) and (pointer: fine)').matches || reduce) return;
  var items = Array.prototype.slice.call(bar.querySelectorAll('.di')), MAX = 0.55, REACH = 70;
  var cur = items.map(function () { return 1; }), goal = cur.slice(), px = null, running = false;
  function aim() {
    items.forEach(function (el, i) {
      if (px == null) { goal[i] = 1; return; }
      var r = el.getBoundingClientRect(), d = px - (r.left + r.width / 2);
      goal[i] = 1 + MAX * Math.exp(-(d * d) / (2 * REACH * REACH));
    });
  }
  function frame() {
    aim();
    var moving = false;
    items.forEach(function (el, i) {
      var next = cur[i] + (goal[i] - cur[i]) * 0.22;
      if (Math.abs(goal[i] - next) < 0.002) next = goal[i]; else moving = true;
      if (next !== cur[i]) { cur[i] = next; el.style.setProperty('--s', next.toFixed(3)); }
    });
    if (moving) requestAnimationFrame(frame); else running = false;
  }
  function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }
  bar.addEventListener('mousemove', function (e) { px = e.clientX; kick(); });
  bar.addEventListener('mouseleave', function () { px = null; kick(); });
})();`;
