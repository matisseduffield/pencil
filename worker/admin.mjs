// The owner's dashboard at icant.golf/admin: what players have done with the course library, how many phones use
// it, and downloads from both stores. Only the owner can open it:
// - Cloudflare Access stands in front of /admin and /api/admin (an Access application on icant.golf, with a policy
//   that lets in the owner's email address alone, signed in by a one-time code). See docs/dashboard.md.
// - This code checks Access's signed token as well (ACCESS_TEAM and ACCESS_AUD in wrangler.toml), so if Access
//   were ever switched off by mistake the page would refuse everyone instead of opening to everyone.
// It only reads: nothing here changes a course, a correction or a count.
import { connected, refreshStores } from './stores.mjs';

const TZ = 'Australia/Adelaide';
const RANGES = [7, 30, 90, 365];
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

export async function admin(request, env, url, fetcher = fetch) {
  if (!(await who(request, env, fetcher))) return new Response('Not allowed', { status: 403, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  const p = url.pathname.replace(/\/+$/, '');
  if (p === '/admin/app.css') return new Response(CSS, { headers: { ...PAGE_HEADERS, 'content-type': 'text/css; charset=utf-8' } });
  if (p === '/admin/app.js') return new Response(JS, { headers: { ...PAGE_HEADERS, 'content-type': 'text/javascript; charset=utf-8' } });
  if (p === '/admin/refresh' && request.method === 'POST') {
    await refreshStores(env, fetcher);
    const back = RANGES.includes(Number(url.searchParams.get('days'))) ? '/admin?days=' + url.searchParams.get('days') : '/admin';
    return new Response(null, { status: 303, headers: { location: back, 'cache-control': 'no-store' } });
  }
  const range = RANGES.includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
  if (p === '/api/admin/stats') return new Response(JSON.stringify(await gather(env, range)), { headers: { ...PAGE_HEADERS, 'content-type': 'application/json; charset=utf-8' } });
  if (p === '/admin') return new Response(render(await gather(env, range)), { headers: PAGE_HEADERS });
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
  const since = (await one(env, 'SELECT MIN(day) AS d FROM daily')).d || (live.length ? today : null);
  const useSeries = (kind, field, list) => list.map(b => daily.filter(r => r.kind === kind && keyOf(r.day) === b).reduce((s, r) => s + (r[field] || 0), 0));
  const counted = (kind, list) => list.map(b => daily.some(r => r.kind === kind && keyOf(r.day) === b)).filter(Boolean).length;
  const usage = {};
  for (const [name, kind, field] of [['phones', 'search', 'callers'], ['searches', 'search', 'requests'], ['scans', 'scan', 'requests'], ['sent', 'add', 'requests']]) {
    usage[name] = { series: useSeries(kind, field, buckets), prev: useSeries(kind, field, prevBuckets).reduce((a, b) => a + b, 0) };
    if (name === 'phones') { usage.phones.days = counted(kind, buckets) ; usage.phones.prevDays = counted(kind, prevBuckets); }
  }
  // Each day of the last 53 weeks, for the calendar.
  const calFrom = addDays(today, -(7 * 53 - 1) - ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 6);
  const calendar = days(calFrom, today).map(d => ({ d, v: (daily.find(r => r.day === d && r.kind === 'search') || {}).callers || 0, counted: !!daily.find(r => r.day === d && r.kind === 'search') }));

  // What players did, newest first.
  const events = [];
  for (const c of await all(env, "SELECT name, status, src, created, cc, place, who FROM courses WHERE src IN ('user', 'scan') ORDER BY created DESC, rowid DESC LIMIT 60")) {
    events.push({ at: c.created, kind: 'added', group: 'courses', course: c.name, place: [c.place, c.cc].filter(Boolean).join(', '), how: c.src === 'scan' ? 'scanned' : 'typed', status: c.status, sender: c.who });
  }
  for (const c of await all(env, "SELECT name, card_src, card_at, place, cc FROM courses WHERE (src LIKE '%+user' OR src LIKE '%+auto') AND card_at IS NOT NULL ORDER BY card_at DESC LIMIT 40")) {
    events.push({ at: c.card_at, kind: 'card', group: 'cards', course: c.name, place: [c.place, c.cc].filter(Boolean).join(', '), how: c.card_src === 'scan' ? 'scanned' : 'typed', status: 'ok' });
  }
  for (const f of await all(env, 'SELECT f.created, f.who, f.proof, c.name, c.place, c.cc FROM fixes f LEFT JOIN courses c ON c.id = f.course ORDER BY f.created DESC LIMIT 60')) {
    events.push({ at: f.created, kind: 'fix', group: 'cards', course: f.name || 'A removed course', place: [f.place, f.cc].filter(Boolean).join(', '), how: f.proof ? 'scanned' : 'typed', status: 'waiting', sender: f.who });
  }
  // Changes the library made (or the owner did), from the history each change leaves. Many at once is an import.
  const hist = await all(env, 'SELECT h.at, h.name, h.status AS was, c.status AS now, c.place, c.cc FROM history h LEFT JOIN courses c ON c.id = h.course ORDER BY h.n DESC LIMIT 400');
  const byMinute = new Map();
  for (const h of hist) { const k = h.at.slice(0, 16); byMinute.set(k, (byMinute.get(k) || []).concat(h)); }
  for (const [minute, rows] of byMinute) {
    if (rows.length >= 5) { events.push({ at: minute.replace(' ', 'T') + ':00Z', kind: 'import', group: 'library', course: rows.length.toLocaleString('en-AU') + ' courses updated', place: '', how: '', status: 'ok' }); continue; }
    for (const h of rows) {
      const kind = !h.now ? 'removed' : h.was === 'new' && h.now === 'ok' ? 'live' : h.was === 'new' && h.now === 'no' ? 'declined' : h.was === 'ok' && h.now === 'no' ? 'hidden' : 'changed';
      events.push({ at: h.at.replace(' ', 'T') + 'Z', kind, group: 'library', course: h.name, place: [h.place, h.cc].filter(Boolean).join(', '), how: '', status: h.now || 'removed' });
    }
  }
  events.sort((a, b) => String(b.at).localeCompare(String(a.at)));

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

  const stores = {
    apple: { on: on.apple, ok: seen['apple:ok'] || null, error: seen['apple:error'] || null },
    play: { on: on.play, ok: seen['play:ok'] || null, error: seen['play:error'] || null },
    ios: series(r => r.store === 'apple', buckets), android: series(r => r.store === 'play', buckets),
    prev: series(() => true, prevBuckets).reduce((a, b) => a + b, 0),
    uninstalls: series(r => r.store === 'play', buckets, 'uninstalls').reduce((a, b) => a + b, 0),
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
    usage, calendar, since,
    events: events.slice(0, 60),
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
function chart(labels, series, { line, lineName } = {}, W, H, cls) {
  const top = 12, bottom = 24, left = 32, right = 6, gap = 2;
  const totals = labels.map((_, i) => series.reduce((s, ser) => s + (ser.values[i] || 0), 0));
  const max = Math.max(1, ...totals, ...(line || []));
  const step = niceStep(max), ceil = Math.ceil(max / step) * step;
  const y = v => top + (H - top - bottom) * (1 - v / ceil);
  const bw = (W - left - right) / labels.length;
  const every = Math.max(1, Math.ceil(labels.length / (W > 500 ? 6 : 4)));
  let out = '';
  for (let v = 0; v <= ceil; v += step) out += `<line x1="${left}" x2="${W - right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid${v === 0 ? ' base' : ''}"/><text x="${left - 8}" y="${(y(v) + 3.5).toFixed(1)}" class="tick" text-anchor="end">${n(v)}</text>`;
  labels.forEach((d, i) => {
    const pad = Math.min(4, bw * 0.16), x = left + i * bw + pad, w = Math.max(1.5, bw - 2 * pad);
    let base = 0;
    const parts = series.map(s => ({ s, v: s.values[i] || 0 })).filter(p => p.v > 0);
    const tip = esc(dayLabel(d)) + '|' + series.map(s => esc(s.name) + '\t' + n(s.values[i])).join('|') + (line ? '|' + esc(lineName) + '\t' + f1(line[i]) : '');
    out += `<g class="col" data-tip="${tip}"><rect x="${(left + i * bw).toFixed(1)}" y="${top}" width="${bw.toFixed(1)}" height="${H - top - bottom}" class="hit"/>`;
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
  const size = 13, gap = 3, left = 28, top = 18;
  const max = Math.max(1, ...cells.map(c => c.v));
  const weeks = Math.ceil(cells.length / 7);
  const W = left + weeks * (size + gap), H = top + 7 * (size + gap);
  let out = '', lastMonth = '';
  cells.forEach((c, i) => {
    const col = Math.floor(i / 7), row = i % 7, x = left + col * (size + gap), y = top + row * (size + gap);
    const lvl = !c.counted ? 0 : c.v === 0 ? 1 : 1 + Math.ceil((c.v / max) * 4);
    out += `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="3" class="h${lvl}" data-tip="${esc(new Date(c.d + 'T12:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }))}|${c.counted ? 'Phones\t' + n(c.v) : 'Not counted yet'}"/>`;
    const m = c.d.slice(0, 7);
    if (row === 0 && m !== lastMonth) { if (lastMonth || c.d.slice(8) <= '07') out += `<text x="${x}" y="11" class="tick">${esc(dayLabel(m))}</text>`; lastMonth = m; }
  });
  ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].forEach((l, r) => { if (l) out += `<text x="0" y="${top + r * (size + gap) + 10}" class="tick">${l}</text>`; });
  return `<svg class="cal" viewBox="0 0 ${W + 14} ${H}" role="img" aria-label="Phones each day, last 53 weeks">${out}</svg>`;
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

const KINDS = { added: 'Added', card: 'Card filled in', fix: 'Correction', live: 'Went live', declined: 'Turned down', hidden: 'Hidden', removed: 'Removed', changed: 'Card changed', import: 'Import' };
const STATE = { ok: ['live', 'ok'], new: ['waiting', 'wait'], waiting: ['waiting', 'wait'], no: ['hidden', 'off'], removed: ['removed', 'off'] };
const SOURCES = [['club', 'Club website'], ['osm', 'Map data'], ['user', 'Typed by a player'], ['scan', 'Scanned by a player'], ['none', 'No card yet']];

function kpi(label, value, chg, sparkline, foot = '') {
  return `<div class="kpi"><div class="k-label">${esc(label)}</div><div class="k-row"><div class="k-value">${value}</div>${chg}</div>${sparkline}${foot ? `<div class="k-foot">${foot}</div>` : ''}</div>`;
}

export function render(d) {
  const S = d.stores, L = d.library, U = d.usage;
  const sum = a => a.reduce((x, y) => x + y, 0);
  const anyStore = S.apple.on || S.play.on;
  const rangeName = { 7: '7 days', 30: '30 days', 90: '90 days', 365: '12 months' }[d.range];
  const prevName = { 7: 'the week before', 30: 'the 30 days before', 90: 'the 90 days before', 365: 'the year before' }[d.range];
  const dl = d.buckets.map((_, i) => S.ios[i] + S.android[i]);
  const phonesAvg = U.phones.days ? sum(U.phones.series) / U.phones.days : 0;
  const phonesPrevAvg = U.phones.prevDays ? U.phones.prev / U.phones.prevDays : 0;
  const unit = d.byMonth ? 'month' : 'day';
  // Sparklines leave out what is not in yet: days the stores have not reported, and today so far.
  const done = v => (d.byMonth ? v : v.slice(0, -1));
  const reported = v => (S.latest && !d.byMonth ? v.filter((_, i) => d.buckets[i] <= S.latest) : v);

  const kpis = `
  <div class="kpis">
    ${kpi('Downloads', anyStore ? n(sum(dl)) : '–', anyStore ? change(sum(dl), S.prev) : '', anyStore ? spark(reported(dl)) : '', anyStore ? '' : 'Stores not connected')}
    ${kpi('Phones a day', d.since ? f1(phonesAvg) : '–', d.since ? change(phonesAvg, phonesPrevAvg) : '', spark(done(U.phones.series), 'teal'), d.since ? '' : 'Counting starts today')}
    ${kpi('Course searches', n(sum(U.searches.series)), change(sum(U.searches.series), U.searches.prev), spark(done(U.searches.series)))}
    ${kpi('Card scans', n(sum(U.scans.series)), change(sum(U.scans.series), U.scans.prev), spark(done(U.scans.series)))}
    ${kpi('Courses sent', n(sum(U.sent.series)), change(sum(U.sent.series), U.sent.prev), spark(done(U.sent.series)))}
  </div>`;

  // Downloads.
  const storeNote = (label, s) => !s.on ? `<span class="note">${label} not connected</span>` : s.error ? `<span class="note bad" title="${esc(s.error)}">${label}: can’t read reports</span>` : '';
  const apps = S.apps.slice().sort((a, b) => sum(b.series) - sum(a.series) || (b.ios + b.android) - (a.ios + a.android));
  const topApp = Math.max(1, ...apps.map(a => sum(a.series)));
  const placesMax = Math.max(1, ...S.places.map(p => p.apple + p.play));
  const downloads = anyStore ? `
  <section class="grid-2-1">
    <div class="block">
      <div class="b-head"><h2>Downloads</h2><div class="legend">${S.apple.on ? '<span><i class="sw ios"></i>iPhone</span>' : ''}${S.play.on ? '<span><i class="sw android"></i>Android</span>' : ''}${!d.byMonth && d.range >= 30 ? '<span><i class="sw line"></i>7-day average</span>' : ''}${storeNote('App Store', S.apple)}${storeNote('Google Play', S.play)}</div></div>
      ${bars(d.buckets, [...(S.apple.on ? [{ name: 'iPhone', cls: 'ios', values: S.ios }] : []), ...(S.play.on ? [{ name: 'Android', cls: 'android', values: S.android }] : [])], !d.byMonth && d.range >= 30 ? { line: rolling(dl, 7).map((v, i) => (S.latest && d.buckets[i] > S.latest ? null : v)), lineName: '7-day average' } : {})}
      <p class="fine">Per ${unit}. The stores report a day or two late${S.latest ? `; latest day in: ${esc(dayLabel(S.latest))}` : ''}.${S.play.on && S.uninstalls ? ` Android uninstalls in ${rangeName}: ${n(S.uninstalls)}.` : ''}</p>
    </div>
    <div class="block">
      <div class="b-head"><h2>Where</h2><span class="aside">${rangeName}</span></div>
      ${S.places.length ? `<ol class="bars">${S.places.map(p => `<li data-tip="${esc(country(p.country))}|iPhone\t${n(p.apple)}|Android\t${n(p.play)}"><span class="b-name">${esc(country(p.country))}</span><span class="b-num">${n(p.apple + p.play)}</span><span class="b-track"><span class="ios" style="width:${(100 * p.apple / placesMax).toFixed(1)}%"></span><span class="android" style="width:${(100 * p.play / placesMax).toFixed(1)}%"></span></span></li>`).join('')}</ol>` : '<div class="empty-note">No downloads in this range.</div>'}
    </div>
  </section>
  ${apps.length ? `<section class="block flush">
    <table class="ledger">
      <thead><tr><th>App</th><th class="num">${esc(rangeName)}</th><th class="num">Change</th><th class="trend">Trend</th><th class="num">iPhone, all time</th><th class="num">Android, all time</th><th class="num">On Android phones</th><th class="num">All time</th></tr></thead>
      <tbody>${apps.map(a => `<tr${a.name === 'Pencil' ? ' class="me"' : ''}>
        <td><span class="app">${esc(a.name)}</span><span class="share"><span style="width:${(100 * sum(a.series) / topApp).toFixed(1)}%"></span></span></td>
        <td class="num">${n(sum(a.series))}</td><td class="num">${change(sum(a.series), a.prev)}</td><td class="trend">${spark(reported(a.series), 'ink', 120, 22)}</td>
        <td class="num">${a.hasIos ? n(a.ios) : '<span class="dim">–</span>'}</td><td class="num">${a.hasAndroid ? n(a.android) : '<span class="dim">–</span>'}</td>
        <td class="num">${a.active != null ? n(a.active) : '<span class="dim">–</span>'}</td><td class="num strong">${n(a.ios + a.android)}</td></tr>`).join('')}
      </tbody>
      <tfoot><tr><td>All apps</td><td class="num">${n(sum(dl))}</td><td class="num">${change(sum(dl), S.prev)}</td><td class="trend"></td><td class="num">${n(sum(apps.map(a => a.ios)))}</td><td class="num">${n(sum(apps.map(a => a.android)))}</td><td class="num">${n(sum(apps.map(a => a.active || 0)))}</td><td class="num strong">${n(S.total)}</td></tr></tfoot>
    </table>
  </section>` : ''}` : `
  <section class="block">
    <div class="b-head"><h2>Downloads</h2></div>
    <p class="lede">Downloads for every app, iPhone and Android, show here once the App Store and Google Play keys are in. Steps: docs/dashboard.md.</p>
  </section>`;

  // Playing: phones each day.
  const weekday = [0, 1, 2, 3, 4, 5, 6].map(k => { const c = d.calendar.filter((x, i) => i % 7 === k && x.counted); return c.length ? sum(c.map(x => x.v)) / c.length : 0; });
  const wdMax = Math.max(1, ...weekday);
  const playing = `
  <section class="grid-2-1">
    <div class="block">
      <div class="b-head"><h2>Phones using Pencil</h2><div class="legend"><span><i class="sw teal"></i>Phones that looked up a course</span></div></div>
      ${d.since ? bars(d.buckets, [{ name: 'Phones', cls: 'teal', values: U.phones.series }]) : '<div class="empty-note tall">Counting starts the day this goes live. The first full day shows the morning after.</div>'}
      <p class="fine">Rounds stay on the phone, so a phone looking up a course is the nearest thing to a round started.${d.byMonth ? ' A month adds up each day’s phones.' : ''}</p>
    </div>
    <div class="block">
      <div class="b-head"><h2>Week shape</h2><span class="aside">average a day</span></div>
      <ol class="bars week">${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((w, k) => `<li><span class="b-name">${w.slice(0, 3)}</span><span class="b-num">${f1(weekday[k])}</span><span class="b-track"><span class="teal" style="width:${(100 * weekday[k] / wdMax).toFixed(1)}%"></span></span></li>`).join('')}</ol>
    </div>
  </section>
  <section class="block">
    <div class="b-head"><h2>The year</h2><div class="legend scale"><span>Fewer</span><i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i><i class="h5"></i><span>More phones</span></div></div>
    <div class="cal-wrap">${calendar(d.calendar)}</div>
  </section>`;

  // The library.
  const srcTotal = Math.max(1, sum(L.sources.map(s => s.n)));
  const srcOf = k => (L.sources.find(s => s.src === k) || {}).n || 0;
  const queue = [...L.queueNew.map(q => ({ ...q, kind: 'New course' })), ...L.queueFix.map(q => ({ ...q, kind: 'Correction' }))].sort((a, b) => String(a.created).localeCompare(String(b.created)));
  const library = `
  <section class="grid-2-1">
    <div class="block">
      <div class="b-head"><h2>The library</h2><div class="legend"><span><i class="dot"></i>Course</span><span><i class="dot mine"></i>Added or filled in by a player</span></div></div>
      ${map(L.points)}
    </div>
    <div class="block">
      <dl class="facts">
        <div><dt>Courses live</dt><dd>${n(L.live)}</dd></div>
        <div><dt>With a card</dt><dd>${n(L.carded)} <span class="dim">${L.live ? Math.round(100 * L.carded / L.live) + '%' : ''}</span></dd></div>
        <div><dt>Added by players</dt><dd>${n(L.added)}</dd></div>
        <div><dt>Cards filled in</dt><dd>${n(L.filled)}</dd></div>
      </dl>
      <h3>Where cards come from</h3>
      <div class="stack" role="img" aria-label="Where cards come from">${SOURCES.map(([k, label]) => srcOf(k) ? `<span class="src-${k}" style="flex:${srcOf(k)}" data-tip="${esc(label)}|Courses\t${n(srcOf(k))}"></span>` : '').join('')}</div>
      <ul class="keys">${SOURCES.map(([k, label]) => `<li><span class="k-name"><i class="src-${k}"></i>${esc(label)}</span><span>${n(srcOf(k))}</span><span class="dim">${Math.round(100 * srcOf(k) / srcTotal)}%</span></li>`).join('')}</ul>
      <h3>By country</h3>
      <ul class="keys countries">${L.countries.slice(0, 6).map(c => `<li><span class="k-name">${esc(country(c.cc))}</span><span>${n(c.n)}</span><span class="dim">${c.n ? Math.round(100 * c.carded / c.n) : 0}% carded</span></li>`).join('')}</ul>
    </div>
  </section>
  <section class="block flush">
    <div class="b-head pad"><h2>Waiting</h2><span class="aside">${n(L.waiting)} new course${L.waiting === 1 ? '' : 's'} · ${n(L.queueFix.length)} course${L.queueFix.length === 1 ? '' : 's'} with corrections</span></div>
    ${queue.length ? `<table class="ledger queue">
      <thead><tr><th>Course</th><th class="kind-col">Kind</th><th class="num">Sent</th><th class="num">Waiting</th><th class="num">Votes</th><th>From</th></tr></thead>
      <tbody>${queue.map(q => `<tr><td><span class="app">${esc(q.name || 'A removed course')}</span><span class="sub">${esc([q.place, q.cc].filter(Boolean).join(', '))}<span class="s-kind">${q.place || q.cc ? ' · ' : ''}${q.kind}</span></span></td><td class="kind-col">${q.kind}</td><td class="num">${esc(dayLabel(q.created))}</td><td class="num">${ageDays(q.created)} d</td><td class="num">${q.kind === 'Correction' ? `${n(q.votes)}<span class="dim"> / ${n(q.senders)} sender${q.senders === 1 ? '' : 's'}</span>` : '<span class="dim">–</span>'}</td><td>${q.proof ? 'Clean scan' : q.src === 'scan' ? 'Scan' : 'Typed'}</td></tr>`).join('')}</tbody>
    </table>` : '<div class="empty-note">Nothing waiting.</div>'}
  </section>`;

  // What happened.
  const feed = `
  <section class="block flush">
    <div class="b-head pad"><h2>Activity</h2><div class="tabs" role="tablist">${[['all', 'All'], ['courses', 'Courses'], ['cards', 'Cards'], ['library', 'Library']].map(([k, l], i) => `<button type="button" data-filter="${k}"${i ? '' : ' aria-pressed="true"'}>${l}</button>`).join('')}</div></div>
    ${d.events.length ? `<ol class="feed">${d.events.map(e => {
      const st = STATE[e.status] || ['', ''];
      return `<li data-group="${e.group}"><time>${esc(when(e.at))}</time><span class="what"><b>${esc(KINDS[e.kind] || e.kind)}</b> ${esc(e.course)}${e.place ? `<span class="dim">, ${esc(e.place)}</span>` : ''}${e.how ? `<span class="how"> · ${e.how}</span>` : ''}</span><span class="who">${e.sender ? `#${esc(String(e.sender).slice(0, 4))}` : ''}</span><span class="state ${st[1]}">${st[0]}</span></li>`;
    }).join('')}</ol>` : '<div class="empty-note">Nothing yet.</div>'}
  </section>`;

  const updated = [S.apple.ok, S.play.ok].filter(Boolean).sort().pop();
  const nav = [7, 30, 90, 365].map(r => `<a href="/admin?days=${r}"${r === d.range ? ' aria-current="page"' : ''}>${{ 7: '7D', 30: '30D', 90: '90D', 365: '1Y' }[r]}</a>`).join('');
  const dateLine = new Date(d.now).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
  return `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Admin · icant.golf</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/admin/app.css">
</head>
<body>
<main class="wrap">
  <header class="top">
    <div class="title"><img src="/icon.svg" alt="" width="28" height="28"><div><h1>Pencil</h1><p>${esc(dateLine)}</p></div></div>
    <div class="controls">
      <nav class="range" aria-label="Range">${nav}</nav>
      <form method="post" action="/admin/refresh?days=${d.range}"><button type="submit" title="${updated ? 'Stores last read ' + esc(when(updated)) : 'Read the stores now'}">Refresh</button></form>
    </div>
  </header>
  <p class="compare">Last ${rangeName}, compared with ${prevName}.</p>
  ${kpis}
  ${playing}
  ${library}
  ${feed}
  ${downloads}
  <footer>icant.golf · only you can see this page${updated ? ' · stores read ' + esc(when(updated)) : ''}</footer>
</main>
<div id="tip" hidden></div>
<script src="/admin/app.js"></script>
</body>
</html>`;
}

const CSS = `@font-face { font-family: "Hanken Grotesk"; src: url("/fonts/hanken-grotesk-latin.woff2") format("woff2"); font-weight: 400 600; font-display: swap; }
@font-face { font-family: "Source Serif 4"; src: url("/fonts/source-serif-4-latin.woff2") format("woff2"); font-weight: 400 600; font-display: swap; }
:root {
  color-scheme: dark;
  --bg: #141415; --rule: #2A2A2D; --rule2: #38383C; --text: #ECEBE7; --text2: #A8A7A2; --muted: #7E7E80;
  --ios: #338CED; --android: #E76624; --teal: #00A888; --mine: #F2C14E; --up: #5CC28F; --down: #EB6263; --accent: #FF8C4A;
  --num: "Source Serif 4", Georgia, serif;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 "Hanken Grotesk", system-ui, sans-serif; -webkit-font-smoothing: antialiased; font-variant-numeric: tabular-nums; }
a { color: inherit; }
.wrap { max-width: 1180px; margin: 0 auto; padding: 28px 32px 56px; }
.top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-bottom: 18px; border-bottom: 1px solid var(--rule); }
.title { display: flex; align-items: center; gap: 12px; }
.title img { border-radius: 7px; }
h1 { margin: 0; font: 500 19px/1.1 var(--num); letter-spacing: .005em; }
.title p { margin: 2px 0 0; color: var(--muted); font-size: 12.5px; }
.controls { display: flex; align-items: center; gap: 10px; }
.range { display: flex; border: 1px solid var(--rule2); border-radius: 8px; overflow: hidden; }
.range a { padding: 5px 11px; font-size: 12.5px; color: var(--text2); text-decoration: none; letter-spacing: .02em; }
.range a + a { border-left: 1px solid var(--rule2); }
.range a[aria-current] { background: var(--text); color: var(--bg); font-weight: 600; }
.range a:hover:not([aria-current]) { color: var(--text); }
button { font: inherit; font-size: 12.5px; color: var(--text2); background: none; border: 1px solid var(--rule2); border-radius: 8px; padding: 5px 11px; cursor: pointer; }
button:hover { color: var(--text); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.compare { margin: 14px 0 0; color: var(--muted); font-size: 12.5px; }

.kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); margin-top: 10px; border-bottom: 1px solid var(--rule); }
.kpi { padding: 14px 18px 16px; border-left: 1px solid var(--rule); }
.kpi:first-child { border-left: 0; padding-left: 0; }
.k-label { color: var(--text2); font-size: 12.5px; }
.k-row { display: flex; align-items: baseline; gap: 10px; margin-top: 2px; }
.k-value { font: 400 34px/1.15 var(--num); font-variant-numeric: lining-nums tabular-nums; letter-spacing: -.01em; }
.k-foot { color: var(--muted); font-size: 12px; margin-top: 2px; }
.chg { font-size: 12.5px; color: var(--muted); }
.chg.up { color: var(--up); } .chg.down { color: var(--down); }
.spark { display: block; width: 100%; height: 30px; margin-top: 8px; overflow: visible; }
.spark path { fill: none; stroke: var(--text2); stroke-width: 1.5; stroke-linejoin: round; }
.spark circle { fill: var(--text); }
.spark.teal path { stroke: var(--teal); } .spark.teal circle { fill: var(--teal); }
td .spark { height: 22px; margin: 0; width: 120px; }

section { margin-top: 0; }
.block { padding: 22px 0 22px; border-bottom: 1px solid var(--rule); min-width: 0; }
.block.flush { padding-bottom: 6px; }
.grid-2-1 { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); border-bottom: 1px solid var(--rule); }
.grid-2-1 > .block { border-bottom: 0; }
.grid-2-1 > .block + .block { border-left: 1px solid var(--rule); padding-left: 24px; }
.grid-2-1 > .block:first-child { padding-right: 24px; }
.b-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.b-head.pad { margin-bottom: 4px; }
h2 { margin: 0; font: 500 17px/1.25 var(--num); }
h3 { margin: 20px 0 8px; font-size: 12.5px; font-weight: 500; color: var(--text2); }
.aside { color: var(--muted); font-size: 12.5px; }
.legend { display: flex; gap: 6px 16px; color: var(--text2); font-size: 12.5px; flex-wrap: wrap; align-items: center; }
.sw { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 6px; vertical-align: 0; }
.sw.ios { background: var(--ios); } .sw.android { background: var(--android); } .sw.teal { background: var(--teal); }
.sw.line { width: 14px; height: 2px; border-radius: 1px; background: var(--text); vertical-align: 3px; }
.note { color: var(--muted); } .note.bad { color: var(--down); }
.fine { margin: 10px 0 0; color: var(--muted); font-size: 12px; }
.lede { margin: 0; color: var(--text2); max-width: 60ch; }
.dim { color: var(--muted); }
.empty-note { color: var(--muted); font-size: 13px; padding: 18px 0; }
.empty-note.tall { min-height: 160px; display: grid; place-items: center; border: 1px dashed var(--rule2); border-radius: 10px; }

.chart { display: block; width: 100%; height: auto; }
.chart.narrow { display: none; }
.chart .grid { stroke: var(--rule); } .chart .grid.base { stroke: var(--rule2); }
.tick { fill: var(--muted); font-size: 10.5px; font-family: "Hanken Grotesk", system-ui, sans-serif; }
.chart .ios { fill: var(--ios); } .chart .android { fill: var(--android); } .chart .teal { fill: var(--teal); }
.chart .hit { fill: transparent; }
.chart .col:hover .hit { fill: rgba(255, 255, 255, .05); }
.chart .avg { fill: none; stroke: var(--text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; pointer-events: none; }

.bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 9px; }
.bars li { display: grid; grid-template-columns: minmax(0, 1fr) auto; row-gap: 4px; font-size: 13px; }
.b-num { text-align: right; color: var(--text2); }
.b-track { grid-column: 1 / -1; display: flex; gap: 2px; height: 6px; }
.b-track span { display: block; height: 100%; border-radius: 2px; min-width: 0; }
.b-track .ios { background: var(--ios); } .b-track .android { background: var(--android); } .b-track .teal { background: var(--teal); }
.bars.week li { grid-template-columns: 34px minmax(0, 1fr) 40px; align-items: center; column-gap: 10px; }
.bars.week .b-track { grid-column: 2; grid-row: 1; height: 10px; }
.bars.week .b-num { grid-column: 3; }

.cal-wrap { overflow-x: auto; }
.cal { display: block; width: 100%; min-width: 720px; height: auto; }
.cal .h0 { fill: transparent; stroke: var(--rule); } .cal .h1 { fill: #1F2A27; }
.cal .h2 { fill: rgba(0, 168, 136, .30); } .cal .h3 { fill: rgba(0, 168, 136, .52); } .cal .h4 { fill: rgba(0, 168, 136, .76); } .cal .h5 { fill: #00B894; }
.legend.scale i { display: inline-block; width: 11px; height: 11px; border-radius: 3px; }
.legend.scale { gap: 4px; } .legend.scale span { margin: 0 6px; }
.legend.scale .h1 { background: #1F2A27; } .legend.scale .h2 { background: rgba(0, 168, 136, .30); } .legend.scale .h3 { background: rgba(0, 168, 136, .52); } .legend.scale .h4 { background: rgba(0, 168, 136, .76); } .legend.scale .h5 { background: #00B894; }

.map { display: block; width: 100%; height: auto; max-height: 460px; }
.map .dots circle { fill: #5A5A5E; }
.map .mine { fill: var(--mine); stroke: var(--bg); stroke-width: 1.5; }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #5A5A5E; margin-right: 6px; }
.dot.mine { background: var(--mine); width: 9px; height: 9px; vertical-align: -1px; }
.facts { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 16px; margin: 0; }
.facts dt { color: var(--text2); font-size: 12.5px; }
.facts dd { margin: 0; font: 400 26px/1.2 var(--num); font-variant-numeric: lining-nums tabular-nums; }
.facts dd .dim { font: 13px "Hanken Grotesk", system-ui, sans-serif; }
.stack { display: flex; gap: 2px; height: 10px; }
.stack span { border-radius: 2px; min-width: 3px; }
.src-club { background: #D9D7D0; } .src-osm { background: #8C8B87; } .src-user { background: var(--mine); } .src-scan { background: #C99A2E; } .src-none { background: #3A3A3E; }
.keys { list-style: none; margin: 10px 0 0; padding: 0; font-size: 13px; }
.keys li { display: grid; grid-template-columns: minmax(0, 1fr) auto 76px; gap: 10px; padding: 3px 0; align-items: center; }
.keys li span { text-align: right; } .keys li .k-name { text-align: left; }
.keys i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 8px; }
.keys.countries li { grid-template-columns: minmax(0, 1fr) auto 92px; }

.ledger { width: 100%; border-collapse: collapse; font-size: 13.5px; }
.ledger th, .ledger td { padding: 9px 12px; text-align: left; border-top: 1px solid var(--rule); vertical-align: middle; }
.ledger th:first-child, .ledger td:first-child { padding-left: 0; } .ledger th:last-child, .ledger td:last-child { padding-right: 0; }
.ledger thead th { border-top: 0; color: var(--muted); font-weight: 400; font-size: 12px; padding-top: 4px; }
.ledger tfoot td { color: var(--text2); border-top: 1px solid var(--rule2); }
.ledger .num { text-align: right; } .ledger .strong { font-weight: 600; }
.ledger .trend { width: 140px; }
.ledger .app { display: block; } .ledger .sub { display: block; color: var(--muted); font-size: 12px; }
.ledger tr.me .app { font-weight: 600; }
.ledger td { white-space: nowrap; } .ledger td:first-child { white-space: normal; }
.s-kind { display: none; }
.share { display: block; height: 3px; margin-top: 5px; max-width: 160px; background: var(--rule); border-radius: 2px; }
.share span { display: block; height: 100%; background: var(--text2); border-radius: 2px; }

.tabs { display: flex; gap: 4px; }
.tabs button { border-color: transparent; padding: 3px 9px; }
.tabs button[aria-pressed="true"] { border-color: var(--rule2); color: var(--text); }
.feed { list-style: none; margin: 0; padding: 0; max-height: 520px; overflow-y: auto; }
.feed li { display: grid; grid-template-columns: 116px minmax(0, 1fr) 60px 70px; gap: 14px; padding: 8px 0; border-top: 1px solid var(--rule); align-items: baseline; font-size: 13.5px; }
.feed li[hidden] { display: none; }
.feed time { color: var(--muted); font-size: 12.5px; }
.feed .what { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.feed .what b { font-weight: 600; }
.feed .how { color: var(--muted); }
.feed .who { color: var(--muted); font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
.state { text-align: right; font-size: 12.5px; color: var(--muted); }
.state::before { content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; background: var(--muted); }
.state.ok { color: var(--text2); } .state.ok::before { background: var(--up); }
.state.wait { color: var(--text2); } .state.wait::before { background: var(--mine); }

footer { margin-top: 22px; color: var(--muted); font-size: 12px; }
#tip { position: fixed; z-index: 9; pointer-events: none; background: #222225; border: 1px solid var(--rule2); border-radius: 8px; padding: 7px 10px; font-size: 12.5px; line-height: 1.5; min-width: 130px; box-shadow: 0 10px 30px rgba(0, 0, 0, .45); }
#tip b { display: block; font-weight: 600; margin-bottom: 2px; }
#tip div { display: flex; justify-content: space-between; gap: 16px; color: var(--text2); }
#tip div span:last-child { color: var(--text); }

@media (max-width: 900px) {
  .wrap { padding: 20px 16px 40px; }
  .top { flex-wrap: wrap; }
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kpi, .kpi:first-child { border-left: 0; padding: 14px 0 14px; border-top: 1px solid var(--rule); }
  .kpi:nth-child(even) { padding-left: 16px; border-left: 1px solid var(--rule); }
  .kpi:nth-child(-n+2) { border-top: 0; }
  .k-value { font-size: 28px; }
  .grid-2-1 { grid-template-columns: minmax(0, 1fr); }
  .grid-2-1 > .block + .block { border-left: 0; padding-left: 0; border-top: 1px solid var(--rule); }
  .grid-2-1 > .block:first-child { padding-right: 0; }
  .chart.wide { display: none; } .chart.narrow { display: block; }
  .ledger .hide-s, .ledger th:nth-child(n+5):not(:last-child), .ledger td:nth-child(n+5):not(:last-child) { display: none; }
  .ledger .trend { display: none; }
  .ledger.queue th, .ledger.queue td { display: table-cell; }
  .ledger.queue .kind-col, .ledger.queue th:last-child, .ledger.queue td:last-child, .ledger.queue th:nth-child(5), .ledger.queue td:nth-child(5) { display: none; }
  .ledger.queue th:nth-child(4), .ledger.queue td:nth-child(4) { padding-right: 0; }
  .s-kind { display: inline; }
  .kpi:nth-child(5) { grid-column: 1 / -1; padding-left: 0; border-left: 0; }
  .feed li { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "what state" "time who"; row-gap: 0; }
  .feed .what { grid-area: what; white-space: normal; } .feed .state { grid-area: state; } .feed time { grid-area: time; } .feed .who { grid-area: who; text-align: right; }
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
    var x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8), y = e.clientY - tip.offsetHeight - 12;
    tip.style.left = Math.max(8, x) + 'px'; tip.style.top = (y < 8 ? e.clientY + 16 : y) + 'px';
  }
  document.addEventListener('mousemove', show);
  document.addEventListener('mouseleave', function () { tip.hidden = true; });
  document.querySelectorAll('.cal-wrap').forEach(function (w) { w.scrollLeft = w.scrollWidth; });
  document.querySelectorAll('[data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var f = btn.getAttribute('data-filter');
      document.querySelectorAll('[data-filter]').forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
      document.querySelectorAll('.feed li').forEach(function (li) { li.hidden = f !== 'all' && li.getAttribute('data-group') !== f; });
    });
  });
})();`;
