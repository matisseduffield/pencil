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

const TZ = 'Australia/Adelaide';
const RANGES = [7, 30, 90, 365];
const LEFT_OUT = ['robot', 'owner', 'other', 'all'];
// Players were told apart from test devices, the owner and scripts from this day on (worker/who.mjs went live on
// the 13th, part of the way through it). The days before are everyone together: shown as left out, not as players.
const SORTED_FROM = '2026-12-14';
const sum = a => a.reduce((x, y) => x + y, 0);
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
  if (p === '/admin/app.js') return new Response(JS, { headers: { ...PAGE_HEADERS, 'content-type': 'text/javascript; charset=utf-8' } });
  if (p === '/admin/refresh' && request.method === 'POST') {
    await Promise.all([refreshStores(env, fetcher), vetQueue(env).catch(() => null)]);
    return new Response(null, { status: 303, headers: { location: link(options(url)), 'cache-control': 'no-store' } });
  }
  // Approve, turn down or put back one submission. Only from this page (the browser says where a form came from).
  if (p === '/admin/decide' && request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    const f = new URLSearchParams(await request.text());
    const kind = f.get('kind'), id = f.get('id') || '', act = f.get('act');
    if (!['course', 'fix'].includes(kind) || !/^[\w-]{1,40}$/.test(id) || !['approve', 'reject', 'restore'].includes(act)) return new Response('Bad request', { status: 400 });
    await ownerDecides(env, kind, id, act);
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
  const points = (await all(env, "SELECT lat, lng, status, src FROM courses WHERE lat IS NOT NULL AND status != 'no'"))
    .map(r => [r.lat, r.lng, r.src === 'user' || r.src === 'scan' || /\+(user|auto)/.test(r.src) ? 2 : r.status === 'new' ? 2 : 1]);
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
  // Days with numbers in them (not chart bars: in the year view a bar is a month).
  const counted = (kind, list) => { const want = new Set(list); return new Set(daily.filter(r => r.kind === kind && want.has(keyOf(r.day))).map(r => r.day)).size; };
  const usage = {};
  for (const [name, kind, field] of [['phones', 'search', 'callers'], ['searches', 'search', 'requests'], ['scans', 'scan', 'requests'], ['sent', 'add', 'requests']]) {
    usage[name] = { series: useSeries(kind, field, buckets), prev: useSeries(kind, field, prevBuckets).reduce((a, b) => a + b, 0) };
    if (name === 'phones') { usage.phones.days = counted(kind, buckets) ; usage.phones.prevDays = counted(kind, prevBuckets); }
  }
  // What was left out of those numbers (worker/who.mjs): the stores' test devices, the owner's own connections and
  // anything that is not Pencil, each counted beside the players'. 'all' is the days before they were told apart.
  const leftOut = {};
  for (const g of LEFT_OUT) {
    leftOut[g] = { phones: sum(useSeries('search-' + g, 'callers', buckets)), lookups: sum(useSeries('search-' + g, 'requests', buckets)), scans: sum(useSeries('scan-' + g, 'requests', buckets)), sent: sum(useSeries('add-' + g, 'requests', buckets)) };
  }
  usage.left = buckets.map((_, i) => sum(LEFT_OUT.map(g => useSeries('search-' + g, 'callers', [buckets[i]])[0])));
  // Each day of the last 53 weeks, for the calendar.
  const calFrom = addDays(today, -(7 * 53 - 1) - ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 6);
  const calendar = days(calFrom, today).map(d => ({ d, v: (daily.find(r => r.day === d && r.kind === 'search') || {}).callers || 0, counted: !!daily.find(r => r.day === d && r.kind === 'search') }));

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
    prev: series(() => true, prevBuckets).reduce((a, b) => a + b, 0),
    uninstalls: series(r => r.store === 'play', buckets, 'uninstalls').reduce((a, b) => a + b, 0),
    // Pencil alone, for the Overview (this is Pencil's dashboard; the Downloads page has every app).
    pencil: { ios: series(r => r.store === 'apple' && r.name === 'Pencil', buckets), android: series(r => r.store === 'play' && r.name === 'Pencil', buckets), prev: series(r => r.name === 'Pencil', prevBuckets).reduce((a, b) => a + b, 0), places: placesPencil },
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

// A small line of values, its last point marked.
function spark(values, cls = 'ink', w = 120, h = 30) {
  if (!values.length) return '';
  const max = Math.max(1, ...values), step = values.length > 1 ? w / (values.length - 1) : 0;
  const pts = values.map((v, i) => [i * step, 3 + (h - 6) * (1 - v / max)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
  const last = pts[pts.length - 1];
  return `<svg class="spark ${cls}" viewBox="-3 0 ${w + 6} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" vector-effect="non-scaling-stroke"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.5"/></svg>`;
}

// Bars, each one or more stacked parts, with one axis and a light grid, the top of each bar rounded; and, if given,
// a line over them (a rolling average). Drawn twice: wide for a computer, narrower for a phone.
function bars(labels, series, opts = {}) {
  return chart(labels, series, opts, 760, 200, 'wide') + chart(labels, series, opts, 360, 200, 'narrow');
}
function chart(labels, series, { line, lineName, now = -1, peak = false } = {}, W, H, cls) {
  const top = 12, bottom = 24, left = 32, right = 6, gap = 2;
  const totals = labels.map((_, i) => series.reduce((s, ser) => s + (ser.values[i] || 0), 0));
  const max = Math.max(1, ...totals, ...(line || []));
  const step = niceStep(max), ceil = Math.ceil((peak ? max * 1.08 : max) / step) * step;
  const y = v => top + (H - top - bottom) * (1 - v / ceil);
  const bw = (W - left - right) / labels.length;
  const every = Math.max(1, Math.ceil(labels.length / (W > 500 ? 6 : 4)));
  let out = '';
  for (let v = 0; v <= ceil; v += step) out += `<line x1="${left}" x2="${W - right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid${v === 0 ? ' base' : ''}"/><text x="${left - 8}" y="${(y(v) + 3.5).toFixed(1)}" class="tick" text-anchor="end">${n(v)}</text>`;
  labels.forEach((d, i) => {
    const pad = Math.min(4, bw * 0.16), w = Math.min(22, Math.max(1.5, bw - 2 * pad)), x = left + i * bw + (bw - w) / 2;
    let base = 0;
    const parts = series.map(s => ({ s, v: s.values[i] || 0 })).filter(p => p.v > 0);
    const tip = esc(dayLabel(d)) + '|' + series.map(s => esc(s.name) + '\t' + n(s.values[i])).join('|') + (line ? '|' + esc(lineName) + '\t' + f1(line[i]) : '');
    out += `<g class="col${i === now ? ' now' : ''}" data-tip="${tip}${i === now ? '|So far today' : ''}"><rect x="${(left + i * bw).toFixed(1)}" y="${top}" width="${bw.toFixed(1)}" height="${H - top - bottom}" class="hit"/>`;
    parts.forEach((p, j) => {
      const y0 = y(base) - (j > 0 ? gap : 0), y1 = y(base + p.v);
      base += p.v;
      const h = Math.max(1, y0 - y1), r = j === parts.length - 1 ? Math.min(3, w / 2, h) : 0;
      out += `<path d="${roundTop(x, y1, w, h, r)}" class="${p.s.cls}"/>`;
    });
    out += '</g>';
    const last = i === labels.length - 1;
    if ((i % every === 0 && labels.length - 1 - i >= every * 0.6) || last) {
      out += `<text x="${(last ? W - right : left + i * bw + bw / 2).toFixed(1)}" y="${H - 7}" class="tick" text-anchor="${last ? 'end' : 'middle'}">${esc(dayLabel(d))}</text>`;
    }
  });
  // The tallest finished bar says its number: the one figure worth reading without a tap.
  if (peak) {
    const best = totals.reduce((b, v, i) => (i !== now && v > totals[b] ? i : b), 0);
    if (totals[best] > 0) { const cx = left + best * bw + bw / 2; out += `<text x="${Math.max(left + 8, Math.min(W - right - 8, cx)).toFixed(1)}" y="${(y(totals[best]) - 5).toFixed(1)}" class="lab" text-anchor="middle">${n(totals[best])}</text>`; }
  }
  if (line) {
    const pts = line.map((v, i) => (v == null ? null : [left + i * bw + bw / 2, y(v)]));
    let d = '';
    pts.forEach((p, i) => { if (p) d += (d && pts[i - 1] ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1); });
    out += `<path d="${d}" class="avg"/>`;
  }
  return `<svg class="chart ${cls}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chart">${out}</svg>`;
}
function roundTop(x, y, w, h, r) {
  const f = v => v.toFixed(1);
  return `M${f(x)},${f(y + h)}V${f(y + r)}${r ? `Q${f(x)},${f(y)} ${f(x + r)},${f(y)}` : ''}H${f(x + w - r)}${r ? `Q${f(x + w)},${f(y)} ${f(x + w)},${f(y + r)}` : ''}V${f(y + h)}Z`;
}
function niceStep(max) {
  const raw = max / 3, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag);
}
const rolling = (values, k) => values.map((_, i) => (i < k - 1 ? null : values.slice(i - k + 1, i + 1).reduce((a, b) => a + b, 0) / k));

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
    out += `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="3" class="h${lvl}" data-tip="${esc(new Date(c.d + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }))}|${c.counted ? 'Players\t' + n(c.v) : 'Not counted yet'}"/>`;
    const m = c.d.slice(0, 7);
    if (row === 0 && m !== lastMonth) { if (lastMonth || c.d.slice(8) <= '07') out += `<text x="${x}" y="11" class="tick">${esc(dayLabel(m))}</text>`; lastMonth = m; }
  });
  ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].forEach((l, r) => { if (l) out += `<text x="0" y="${top + r * (size + gap) + 10}" class="tick">${l}</text>`; });
  return `<svg class="cal ${cls}" viewBox="0 0 ${W + 14} ${H}" role="img" aria-label="Players each day, last ${weeks} weeks">${out}</svg>`;
}

// Where the library's courses are: every course a dot, the ones players added or filled in brighter and larger.
function map(points) {
  if (!points.length) return '<div class="empty-note">No courses with a place yet.</div>';
  const lng = p => (p[1] < -30 ? p[1] + 360 : p[1]);           // keep the Pacific in one piece
  const q = (arr, f) => { const s = arr.map(f).sort((a, b) => a - b); return [s[Math.floor(s.length * 0.005)], s[Math.ceil(s.length * 0.995) - 1]]; };
  const [la0, la1] = q(points, p => p[0]), [lo0, lo1] = q(points, lng);
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const spanX = (lo1 - lo0) * k + 2, spanY = la1 - la0 + 2;
  const W = 640, H = Math.round(Math.min(560, Math.max(260, W * spanY / spanX)));
  const s = Math.min((W - 20) / spanX, (H - 20) / spanY);
  const ox = (W - (lo1 - lo0) * k * s) / 2, oy = (H - (la1 - la0) * s) / 2;
  let base = '', mine = '';
  for (const p of points) {
    const x = ox + (lng(p) - lo0) * k * s, y = oy + (la1 - p[0]) * s;
    if (x < -5 || x > W + 5 || y < -5 || y > H + 5) continue;
    if (p[2] === 2) mine += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" class="mine"/>`;
    else base += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.6"/>`;
  }
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of the library's courses"><g class="dots">${base}</g>${mine}</svg>`;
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

// One headline number: its name, the number and its change, a line saying what is counted, and its shape over time.
function kpi(label, value, chg = '', sparkline = '', foot = '', hint = '') {
  return `<div class="kpi"><div class="k-label">${esc(label)}</div><div class="k-row"><div class="k-value">${value}</div>${chg}</div>${hint ? `<div class="k-hint">${esc(hint)}</div>` : ''}${sparkline}${foot ? `<div class="k-foot">${foot}</div>` : ''}</div>`;
}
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
  const rangeName = { 7: '7 days', 30: '30 days', 90: '90 days', 365: '12 months' }[d.range];
  const phonesAvg = U.phones.days ? sum(U.phones.series) / U.phones.days : 0;
  const phonesPrevAvg = U.phones.prevDays ? U.phones.prev / U.phones.prevDays : 0;
  return { S, U, dl, done, reported, anyStore, rangeName, phonesAvg, phonesPrevAvg };
}

// Players each day (or month): bars, today's lighter because it is not over, the 7-day average drawn over them.
function phonesChart(d, c) {
  if (!d.since) return '<div class="empty tall">Counting starts the day this goes live.</div>';
  const v = d.usage.phones.series, avg = !d.byMonth && d.range >= 30;
  return bars(d.buckets, [{ name: 'Players', cls: 'teal', values: v }], { now: d.byMonth ? -1 : v.length - 1, peak: true, ...(avg ? { line: rolling(v, 7).map((x, i) => (i === v.length - 1 ? null : x)), lineName: '7-day average' } : {}) });
}
const phonesLegend = d => `<div class="legend"><span><i class="sw teal"></i>Players</span>${!d.byMonth && d.range >= 30 ? '<span><i class="sw line"></i>7-day avg</span>' : ''}</div>`;
function downloadsChart(d, c, ios = c.S.ios, android = c.S.android) {
  const avg = !d.byMonth && d.range >= 30, total = ios.map((v, i) => v + android[i]);
  return bars(d.buckets, [...(c.S.apple.on ? [{ name: 'iPhone', cls: 'ios', values: ios }] : []), ...(c.S.play.on ? [{ name: 'Android', cls: 'android', values: android }] : [])],
    avg ? { line: rolling(total, 7).map((v, i) => (c.S.latest && d.buckets[i] > c.S.latest ? null : v)), lineName: '7-day average' } : {});
}
const storesLegend = (d, c) => `<div class="legend">${c.S.apple.on ? '<span><i class="sw ios"></i>iPhone</span>' : ''}${c.S.play.on ? '<span><i class="sw android"></i>Android</span>' : ''}${!d.byMonth && d.range >= 30 ? '<span><i class="sw line"></i>7-day avg</span>' : ''}</div>`;
const noStores = '<div class="empty tall">Not connected yet. Add the store keys (docs/dashboard.md).</div>';
function where(places) {
  const max = Math.max(1, ...places.map(p => p.apple + p.play));
  return places.length ? `<ol class="hbars">${places.map(p => `<li data-tip="${esc(country(p.country))}|iPhone\t${n(p.apple)}|Android\t${n(p.play)}"><span class="hb-name">${esc(country(p.country))}</span><span class="hb-num">${n(p.apple + p.play)}</span><span class="hb-track"><span class="ios" style="width:${(100 * p.apple / max).toFixed(1)}%"></span><span class="android" style="width:${(100 * p.play / max).toFixed(1)}%"></span></span></li>`).join('')}</ol>` : '<div class="empty">No downloads in this range.</div>';
}
// The average number of players on each day of the week, as seven columns with their numbers on top.
function weekShape(d) {
  const wd = [0, 1, 2, 3, 4, 5, 6].map(k => { const x = d.calendar.filter((c, i) => i % 7 === k && c.counted); return x.length ? sum(x.map(c => c.v)) / x.length : 0; });
  const W = 300, H = 170, top = 20, bottom = 22, max = Math.max(1, ...wd), bw = W / 7, w = 22;
  const cols = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((name, k) => {
    const h = Math.max(1, (H - top - bottom) * wd[k] / max), x = k * bw + (bw - w) / 2, y = H - bottom - h;
    return `<g data-tip="${name}|Players, on average\t${f1(wd[k])}"><rect x="${(k * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H}" class="hit"/><path d="${roundTop(x, y, w, h, Math.min(3, h))}" class="teal${k > 4 ? '' : ' soft'}"/><text x="${(k * bw + bw / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" class="lab" text-anchor="middle">${f1(wd[k])}</text><text x="${(k * bw + bw / 2).toFixed(1)}" y="${H - 6}" class="tick" text-anchor="middle">${name}</text></g>`;
  }).join('');
  return `<svg class="chart week" viewBox="0 0 ${W} ${H}" role="img" aria-label="Average players by day of the week"><line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" class="grid base"/>${cols}</svg>`;
}
const calLegend = '<div class="legend scale"><span>Fewer</span><i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i><i class="h5"></i><span>More</span></div>';

// Who was counted and who was left out: one bar split four ways, and a line for each part saying who that is.
const WHO = [
  ['player', 'Players', 'Counted. Pencil on a phone.'],
  ['robot', 'Store test devices', 'Google Play and App Review opening each upload.'],
  ['owner', 'You', 'Any connection you open this page from.'],
  ['other', 'Not Pencil', 'Scripts, crawlers and browsers.'],
  ['all', 'Before 14 Dec', 'Everyone together, mostly test devices and you.'],
];
function counted(d, c) {
  const v = { player: sum(c.U.phones.series), ...Object.fromEntries(LEFT_OUT.map(g => [g, d.leftOut[g].phones])) };
  const rows = WHO.filter(([k]) => k !== 'all' || v.all), total = sum(rows.map(([k]) => v[k]));
  if (!total) return '<div class="empty">Nothing counted in this range yet.</div>';
  return `<div class="split">${rows.map(([k, label]) => (v[k] ? `<span class="w-${k}" style="flex:${v[k]}" data-tip="${esc(label)}|Phones\t${n(v[k])}|Share\t${Math.round(100 * v[k] / total)}%"></span>` : '')).join('')}</div>
    <ul class="who">${rows.map(([k, label, note]) => `<li><i class="w-${k}"></i><span class="w-name">${esc(label)}</span><span class="w-num">${n(v[k])}</span><span class="w-note">${esc(note)}</span></li>`).join('')}</ul>`;
}
const countedAside = 'phones, once a day each';

// What each number is, in a line.
const MEANS = [
  ['Player', 'A phone that opened Pencil’s course list that day. Counted once a day, by its internet connection: two phones on one wifi count once.'],
  ['Players a day', 'The average of the daily counts in the range.'],
  ['Lookup', 'One load of the course list. Opening it is one; typing a name makes a few more.'],
  ['Card scanned', 'A photo of a scorecard sent to be read.'],
  ['Sent to the library', 'A new course, a card for a course that had none, or a fix, saved by a player.'],
  ['Download', 'A first install from the App Store or Google Play. Updates and re-installs are not counted.'],
  ['Day', 'Midnight to midnight UTC, which is 10:30am to 10:30am in Adelaide.'],
];
const means = () => `<dl class="means">${MEANS.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;

function overview(d, o, c) {
  const L = d.library, U = c.U, P = c.S.pencil, pdl = d.buckets.map((_, i) => P.ios[i] + P.android[i]);
  const waiting = d.log.filter(r => r.status === 'waiting');
  return `
  <div class="kpis">
    ${kpi('Players a day', d.since ? f1(c.phonesAvg) : '–', d.since ? change(c.phonesAvg, c.phonesPrevAvg) : '', spark(c.done(U.phones.series), 'teal'), '', 'Opened the course list')}
    ${kpi('Cards scanned', n(sum(U.scans.series)), change(sum(U.scans.series), U.scans.prev), spark(c.done(U.scans.series)), '', 'Scorecard photos read')}
    ${kpi('Sent to the library', n(sum(U.sent.series)), change(sum(U.sent.series), U.sent.prev), spark(c.done(U.sent.series)), '', 'New courses, cards and fixes')}
    ${kpi('Pencil downloads', c.anyStore ? n(sum(pdl)) : '–', c.anyStore ? change(sum(pdl), P.prev) : '', c.anyStore ? spark(c.reported(pdl)) : '', c.anyStore ? '' : 'Not connected', 'First installs, both stores')}
  </div>
  <div class="row r-2-1">
    ${panel('Players each ' + (d.byMonth ? 'month' : 'day'), phonesChart(d, c), { aside: phonesLegend(d) })}
    ${panel('Who was counted', counted(d, c), { aside: countedAside })}
  </div>
  <div class="row r-2-1">
    ${panel('The year in players', `<div class="cal-wrap">${calendar(d.calendar)}</div>`, { aside: calLegend })}
    ${panel('Needs a look', `<div class="big">${n(waiting.length)}</div><ul class="mini">${waiting.slice(0, 4).map(r => `<li><span>${esc(r.course)}</span><span class="dim">${r.type}</span></li>`).join('') || '<li class="dim">Nothing waiting</li>'}</ul><a class="more" href="${link(o, { view: 'courses', tab: 'waiting', page: 1 })}">Open courses</a>`, { aside: `${n(L.waiting)} new · ${n(L.queueFix.length)} fixes` })}
  </div>
  <div class="row r-2-1">
    ${panel('Pencil downloads', c.anyStore ? downloadsChart(d, c, P.ios, P.android) : noStores, { aside: c.anyStore ? storesLegend(d, c) : '' })}
    ${panel('Where from', c.anyStore ? where(P.places) : '<div class="empty">–</div>', { aside: c.rangeName })}
  </div>`;
}

function players(d, o, c) {
  const U = c.U, ph = U.phones.series, finished = d.byMonth ? ph : ph.slice(0, -1);
  const best = finished.reduce((b, v, i) => (v > finished[b] ? i : b), 0);
  const bestName = !finished.length || !finished[best] ? '' : d.byMonth ? dayLabel(d.buckets[best]) : new Date(d.buckets[best] + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const perPlayer = sum(ph) ? sum(U.searches.series) / sum(ph) : 0;
  const rows = d.buckets.map((b, i) => ({ b, phones: ph[i], left: U.left[i], searches: U.searches.series[i], scans: U.scans.series[i], sent: U.sent.series[i] })).reverse();
  const widest = Math.max(1, ...rows.map(r => r.phones + r.left));
  const dayName = b => (b.length === 7 ? new Date(b + '-15T12:00:00Z').toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : new Date(b + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', ''));
  return `
  <div class="kpis">
    ${kpi('Players a day', d.since ? f1(c.phonesAvg) : '–', d.since ? change(c.phonesAvg, c.phonesPrevAvg) : '', spark(c.done(ph), 'teal'), '', 'Opened the course list')}
    ${kpi('Busiest ' + (d.byMonth ? 'month' : 'day'), finished.length && finished[best] ? n(finished[best]) : '–', bestName ? `<span class="chg">${esc(bestName)}</span>` : '', '', '', 'Most players in one ' + (d.byMonth ? 'month' : 'day'))}
    ${kpi('Lookups per player', perPlayer ? f1(perPlayer) : '–', '', spark(c.done(U.searches.series)), '', 'Loads of the course list, each')}
    ${kpi('Cards scanned', n(sum(U.scans.series)), change(sum(U.scans.series), U.scans.prev), spark(c.done(U.scans.series)), '', 'Scorecard photos read')}
  </div>
  <div class="row r-2-1">
    ${panel('Players each ' + (d.byMonth ? 'month' : 'day'), phonesChart(d, c) + '<p class="fine">Rounds stay on the phone, so opening the course list is the closest sign of a round.</p>', { aside: phonesLegend(d) })}
    ${panel('By weekday', weekShape(d), { aside: 'average players' })}
  </div>
  <div class="row r-2-1">
    ${panel('The year in players', `<div class="cal-wrap">${calendar(d.calendar)}</div>`, { aside: calLegend })}
    ${panel('Who was counted', counted(d, c), { aside: countedAside })}
  </div>
  ${panel((d.byMonth ? 'Month by month' : 'Day by day'), `<table class="tbl days"><thead><tr><th>${d.byMonth ? 'Month' : 'Day'}</th><th class="c-bar"></th><th class="num">Players</th><th class="num">Lookups</th><th class="num">Scans</th><th class="num">Sent</th></tr></thead>
    <tbody>${pageOf(rows, o).map(r => `<tr data-tip="${esc(dayName(r.b))}|Players\t${n(r.phones)}|Left out\t${n(r.left)}"><td>${esc(dayName(r.b))}</td><td class="c-bar"><span class="pbar"><span class="teal" style="width:${(100 * r.phones / widest).toFixed(1)}%"></span><span class="lo" style="width:${(100 * r.left / widest).toFixed(1)}%"></span></span></td><td class="num strong">${n(r.phones)}</td><td class="num">${n(r.searches)}</td><td class="num">${n(r.scans)}</td><td class="num">${n(r.sent)}</td></tr>`).join('')}</tbody></table>${pager(o, rows.length)}`, { cls: 'flush', aside: '<div class="legend"><span><i class="sw teal"></i>Players</span><span><i class="sw lo"></i>Left out</span></div>' })}
  <details class="panel fold"><summary>What the numbers mean</summary>${means()}</details>`;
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
    ${kpi('Sent by players', n(d.log.length), `<span class="chg">${n(d.log.filter(r => r.scanned).length)} scanned</span>`, '', '', 'Courses, cards and fixes, ever')}
    ${kpi('Waiting', n(lists.waiting.length), lists.waiting.length ? `<span class="chg">oldest ${ageDays(lists.waiting[lists.waiting.length - 1].at)}d</span>` : '', '', '', 'For you to approve or turn down')}
  </div>
  <section class="panel flush">
    <div class="tabs" role="tablist">${Object.keys(names).map(k => `<a role="tab" href="${link(o, { tab: k, page: 1 })}"${k === o.tab ? ' aria-selected="true"' : ''}>${names[k]}<span class="cnt">${n(lists[k].length)}</span></a>`).join('')}</div>
    ${rows.length ? table + pager(o, rows.length) : '<div class="empty pad">Nothing here.</div>'}
  </section>
  <div class="row r-2-1">
    ${panel('The library', map(L.points), { aside: '<div class="legend"><span><i class="dot"></i>Course</span><span><i class="dot mine"></i>From a player</span></div>' })}
    ${panel('Where cards come from', `<div class="stack">${SOURCES.map(([k, label]) => srcOf(k) ? `<span class="src-${k}" style="flex:${srcOf(k)}" data-tip="${esc(label)}|Courses\t${n(srcOf(k))}"></span>` : '').join('')}</div>
      <ul class="keys">${SOURCES.map(([k, label]) => `<li><span class="k-name"><i class="src-${k}"></i>${esc(label)}</span><span>${n(srcOf(k))}</span><span class="dim">${Math.round(100 * srcOf(k) / srcTotal)}%</span></li>`).join('')}</ul>
      <h3>By country</h3>
      <ul class="keys">${L.countries.slice(0, 6).map(x => `<li><span class="k-name">${esc(country(x.cc))}</span><span>${n(x.n)}</span><span class="dim">${x.n ? Math.round(100 * x.carded / x.n) : 0}% carded</span></li>`).join('')}</ul>`)}
  </div>`;
}

function downloads(d, o, c) {
  const S = c.S;
  if (!c.anyStore) return panel('Downloads', '<p class="lede">Downloads for every app, iPhone and Android, show here once the App Store and Google Play keys are in. Steps: docs/dashboard.md.</p>');
  const apps = S.apps.slice().sort((a, b) => sum(b.series) - sum(a.series) || (b.ios + b.android) - (a.ios + a.android));
  const top = Math.max(1, ...apps.map(a => sum(a.series)));
  const note = (label, s) => (!s.on ? `<span class="note">${label} not connected</span>` : s.error ? `<span class="note bad" title="${esc(s.error)}">${label} reports failed</span>` : '');
  return `
  <div class="kpis">
    ${kpi('Downloads, all apps', n(sum(c.dl)), change(sum(c.dl), S.prev), spark(c.reported(c.dl)), '', 'First installs, both stores')}
    ${kpi('iPhone', S.apple.on ? n(sum(S.ios)) : '–', '', S.apple.on ? spark(c.reported(S.ios), 'ios') : '', note('App Store', S.apple), 'From the App Store')}
    ${kpi('Android', S.play.on ? n(sum(S.android)) : '–', '', S.play.on ? spark(c.reported(S.android), 'android') : '', note('Google Play', S.play), S.play.on ? n(S.uninstalls) + ' uninstalled' : 'From Google Play')}
    ${kpi('All time', n(S.total), '', '', '', 'Every app, since launch')}
  </div>
  <div class="row r-2-1">
    ${panel('Downloads each ' + (d.byMonth ? 'month' : 'day'), downloadsChart(d, c) + `<p class="fine">Stores report a day or two late${S.latest ? `. Latest: ${esc(dayLabel(S.latest))}` : ''}.</p>`, { aside: storesLegend(d, c) })}
    ${panel('Where from', where(S.places), { aside: c.rangeName })}
  </div>
  ${panel('App by app', `<table class="tbl"><thead><tr><th>App</th><th class="num">${esc(c.rangeName)}</th><th class="num">Change</th><th class="c-trend">Trend</th><th class="num c-x">iPhone</th><th class="num c-x">Android</th><th class="num c-x">On Android now</th><th class="num">All time</th></tr></thead>
    <tbody>${apps.map(a => `<tr${a.name === 'Pencil' ? ' class="me"' : ''}><td><span class="nm">${esc(a.name)}</span><span class="share"><span style="width:${(100 * sum(a.series) / top).toFixed(1)}%"></span></span></td><td class="num">${n(sum(a.series))}</td><td class="num">${change(sum(a.series), a.prev)}</td><td class="c-trend">${spark(c.reported(a.series), 'ink', 120, 22)}</td><td class="num c-x">${a.hasIos ? n(a.ios) : '<span class="dim">–</span>'}</td><td class="num c-x">${a.hasAndroid ? n(a.android) : '<span class="dim">–</span>'}</td><td class="num c-x">${a.active != null ? n(a.active) : '<span class="dim">–</span>'}</td><td class="num strong">${n(a.ios + a.android)}</td></tr>`).join('')}</tbody></table>`, { cls: 'flush' })}`;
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
  const sub = o.view === 'courses' ? 'The shared course library' : o.view === 'downloads' ? `Every app, last ${c.rangeName}, against the ${c.rangeName} before` : `Players only, last ${c.rangeName}, against the ${c.rangeName} before`;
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
<script src="/admin/app.js"></script>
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
  --g1: #6E6E73; --g2: #4A4A4F; --g3: #323236; --chip: #232326; --on: #2A2A2E; --wash: rgba(255, 255, 255, .05);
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
    --g1: #8E8C85; --g2: #B5B3AB; --g3: #D6D4CC; --chip: #ECEAE4; --on: #FFFFFF; --wash: rgba(0, 0, 0, .04);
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
@media (prefers-reduced-motion: reduce) { .di .tile, .lbl { transition: none; } }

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
.kpi { padding: 14px 16px 12px; min-width: 0; }
.k-label { color: var(--text2); font-size: 12.5px; }
.k-row { display: flex; align-items: baseline; gap: 8px; margin-top: 2px; }
.k-value { font: 400 30px/1.15 var(--num); font-variant-numeric: lining-nums tabular-nums; letter-spacing: -.01em; }
.k-foot { color: var(--muted); font-size: 12px; margin-top: 4px; }
.k-hint { color: var(--muted); font-size: 12px; line-height: 1.35; margin-top: 3px; }
.chg { font-size: 12.5px; color: var(--muted); } .chg.up { color: var(--up); } .chg.down { color: var(--down); }
.spark { display: block; width: 100%; height: 28px; margin-top: 8px; overflow: visible; }
.spark path { fill: none; stroke: var(--text2); stroke-width: 1.5; stroke-linejoin: round; }
.spark circle { fill: var(--text); }
.spark.teal path { stroke: var(--teal); } .spark.teal circle { fill: var(--teal); }
.spark.ios path { stroke: var(--ios); } .spark.ios circle { fill: var(--ios); }
.spark.android path { stroke: var(--android); } .spark.android circle { fill: var(--android); }
td .spark { height: 22px; margin: 0; width: 120px; }

.row { display: grid; gap: 12px; margin-bottom: 12px; }
.r-2-1 { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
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
.chart.narrow { display: none; }
.chart .grid { stroke: var(--rule); } .chart .grid.base { stroke: var(--rule2); }
.tick { fill: var(--muted); font-size: 10.5px; font-family: "Hanken Grotesk", system-ui, sans-serif; }
.chart .ios { fill: var(--ios); } .chart .android { fill: var(--android); } .chart .teal { fill: var(--teal); }
.chart .hit { fill: transparent; } .chart .col:hover .hit, .chart.week g:hover .hit { fill: var(--wash); }
.chart .col.now path { opacity: .4; }
.chart .soft { opacity: .55; }
.lab { fill: var(--text); font-size: 11px; font-weight: 600; font-family: "Hanken Grotesk", system-ui, sans-serif; }
.chart.week { max-width: 420px; margin: 0 auto; }
.chart .avg { fill: none; stroke: var(--text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; pointer-events: none; }

.hbars { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.hbars li { display: grid; grid-template-columns: minmax(0, 1fr) auto; row-gap: 5px; font-size: 13px; }
.hb-num { text-align: right; color: var(--text2); }
.hb-track { grid-column: 1 / -1; display: flex; gap: 2px; height: 6px; }
.hb-track span { display: block; height: 100%; border-radius: 2px; }
.hb-track .ios { background: var(--ios); } .hb-track .android { background: var(--android); } .hb-track .teal { background: var(--teal); }
.hbars.week li { grid-template-columns: 34px minmax(0, 1fr) 38px; align-items: center; column-gap: 10px; }
.hbars.week .hb-track { grid-column: 2; height: 10px; }

.cal-wrap { overflow-x: auto; }
.cal { display: block; width: 100%; height: auto; }
.cal.wide { min-width: 720px; } .cal.narrow { display: none; }
.cal .h0 { fill: transparent; stroke: var(--rule2); } .cal .h1 { fill: var(--h1); }
.cal .h2 { fill: var(--h2); } .cal .h3 { fill: var(--h3); } .cal .h4 { fill: var(--h4); } .cal .h5 { fill: var(--h5); }
.legend.scale { gap: 4px; } .legend.scale span { margin: 0 6px; }
.legend.scale i { display: inline-block; width: 11px; height: 11px; border-radius: 3px; }
.legend.scale .h1 { background: var(--h1); } .legend.scale .h2 { background: var(--h2); } .legend.scale .h3 { background: var(--h3); } .legend.scale .h4 { background: var(--h4); } .legend.scale .h5 { background: var(--h5); }

/* Who was counted: one bar split by who was asking, then a line for each part. Players in colour, the rest grey. */
.split { display: flex; gap: 2px; height: 14px; }
.split span { min-width: 3px; border-radius: 2px; }
.w-player { background: var(--teal); } .w-robot { background: var(--g1); } .w-owner { background: var(--g2); } .w-other { background: var(--g3); } .w-all { background: var(--g3); }
.who { list-style: none; margin: 12px 0 0; padding: 0; font-size: 13px; }
.who li { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--rule); }
.who li:first-child { border-top: 0; padding-top: 0; }
.who i { width: 8px; height: 8px; border-radius: 2px; align-self: center; }
.who .w-num { font-variant-numeric: tabular-nums; }
.who li:first-child .w-name, .who li:first-child .w-num { font-weight: 600; }
.who .w-note { grid-column: 2 / -1; color: var(--muted); font-size: 12px; line-height: 1.35; }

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
.pbar .teal { background: var(--teal); } .pbar .lo { background: var(--g2); }
.pbar span[style*="width:0.0%"] { display: none; }

/* What the numbers mean: a word, then its line. */
.means { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 28px; font-size: 13px; }
.means div { display: grid; grid-template-columns: 132px minmax(0, 1fr); gap: 12px; padding: 9px 0; border-top: 1px solid var(--rule); }
.means dt { color: var(--text); } .means dd { margin: 0; color: var(--text2); line-height: 1.45; }

.map { display: block; width: 100%; height: auto; max-height: 430px; }
.map .dots circle { fill: var(--g1); }
.map .mine { fill: var(--mine); stroke: var(--panel); stroke-width: 1.5; }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--g1); margin-right: 6px; }
.dot.mine { background: var(--mine); width: 9px; height: 9px; vertical-align: -1px; }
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

@media (max-width: 1000px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .r-2-1 { grid-template-columns: minmax(0, 1fr); } }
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
  .chart.wide { display: none; } .chart.narrow { display: block; }
  .cal.wide { display: none; } .cal.narrow { display: block; }
  .k-hint { font-size: 11.5px; }
  .means { grid-template-columns: minmax(0, 1fr); } .means div { grid-template-columns: 104px minmax(0, 1fr); }
  .tbl.days .c-bar { width: 22%; } .pbar { min-width: 40px; }
  .tbl.days th, .tbl.days td { padding-left: 5px; padding-right: 5px; }
  .tbl th, .tbl td { padding: 9px 8px; } .tbl th:first-child, .tbl td:first-child { padding-left: 14px; } .tbl th:last-child, .tbl td:last-child { padding-right: 14px; }
  .tbl.cl th:nth-child(2), .tbl.cl td:nth-child(2), .tbl.cl th:nth-child(3), .tbl.cl td:nth-child(3), .c-from, .c-wait, .c-trend, .c-x { display: none; }
  .tbl { font-size: 13px; } .s-kind { display: inline; }
  .panel:has(.tbl[data-keep]) th { display: table-cell; }
}`;

const JS = `(function () {
  var tip = document.getElementById('tip');
  function show(e) {
    var g = e.target.closest && e.target.closest('[data-tip]');
    if (!g) { tip.hidden = true; return; }
    var parts = g.getAttribute('data-tip').split('|');
    tip.innerHTML = '';
    var b = document.createElement('b'); b.textContent = parts[0]; tip.appendChild(b);
    for (var i = 1; i < parts.length; i++) {
      var row = document.createElement('div'), kv = parts[i].split('\\t');
      for (var j = 0; j < kv.length; j++) { var s = document.createElement('span'); s.textContent = kv[j]; row.appendChild(s); }
      tip.appendChild(row);
    }
    tip.hidden = false;
    var vw = document.documentElement.clientWidth, x = Math.min(e.clientX + 14, vw - tip.offsetWidth - 12), y = e.clientY - tip.offsetHeight - 12;
    tip.style.left = Math.max(8, x) + 'px'; tip.style.top = (y < 8 ? e.clientY + 16 : y) + 'px';
  }
  document.addEventListener('mousemove', show);
  document.addEventListener('mouseleave', function () { tip.hidden = true; });
  // On a phone there is no pointer: a tap on a bar or a square shows its numbers, a tap anywhere else or a scroll hides them.
  if (window.matchMedia('(hover: none)').matches) {
    document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-tip]')) show(e); else tip.hidden = true; });
    window.addEventListener('scroll', function () { tip.hidden = true; }, { passive: true });
  }
  document.querySelectorAll('.cal-wrap').forEach(function (w) { w.scrollLeft = w.scrollWidth; });

  // The dock: tiles near the pointer grow, the nearest most, easing toward their size each frame.
  var bar = document.querySelector('.dock-bar');
  if (!bar || !window.matchMedia('(hover: hover) and (pointer: fine)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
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
