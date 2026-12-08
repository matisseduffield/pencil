// The owner's dashboard at icant.golf/admin: what players have done with the course library, how many phones use
// it, and downloads from both stores. Only the owner can open it:
// - Cloudflare Access stands in front of /admin and /api/admin (an Access application on icant.golf, with a policy
//   that lets in the owner's email address alone, signed in by a one-time code). See docs/dashboard.md.
// - This code checks Access's signed token as well (ACCESS_TEAM and ACCESS_AUD in wrangler.toml), so if Access
//   were ever switched off by mistake the page would refuse everyone instead of opening to everyone.
// It only reads: nothing here changes a course, a correction or a count.
import { connected, refreshStores } from './stores.mjs';

const TZ = 'Australia/Sydney';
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
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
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
    return new Response(null, { status: 303, headers: { location: '/admin', 'cache-control': 'no-store' } });
  }
  if (p === '/api/admin/stats') return new Response(JSON.stringify(await gather(env)), { headers: { ...PAGE_HEADERS, 'content-type': 'application/json; charset=utf-8' } });
  if (p === '/admin') return new Response(render(await gather(env)), { headers: PAGE_HEADERS });
  return new Response('Not found', { status: 404 });
}

// ---- the numbers ----

const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
const one = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).first()) || {};

export async function gather(env) {
  const today = day(0), from30 = day(-29), from7 = day(-6);
  const t = new Date();
  const lastMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);

  // The library.
  const lib = await one(env, `SELECT SUM(status = 'ok') AS live, SUM(status = 'ok' AND holes > 0) AS carded, SUM(status = 'new') AS waiting,
    SUM(src IN ('user', 'scan')) AS added, SUM(src LIKE '%+user' OR src LIKE '%+auto') AS filled FROM courses`);
  const fixesWaiting = (await one(env, 'SELECT COUNT(*) AS n FROM fixes')).n || 0;

  // Use of the library: finished days from the nightly totals, and today so far from the live counts.
  const daily = await all(env, 'SELECT day, kind, callers, requests FROM daily WHERE day >= ? ORDER BY day', from30);
  const live = await all(env, "SELECT substr(key, 1, instr(key, ':') - 1) AS kind, COUNT(*) AS callers, SUM(n) AS requests FROM limits WHERE day = ? AND key NOT LIKE '%:all' GROUP BY 1", today);
  for (const r of live) daily.push({ day: today, ...r });
  const firstCount = (await one(env, 'SELECT MIN(day) AS d FROM daily')).d || null;

  // What players did, newest first.
  const events = [];
  for (const c of await all(env, "SELECT id, name, status, src, created, cc, place, who, proof FROM courses WHERE src IN ('user', 'scan') ORDER BY created DESC, rowid DESC LIMIT 60")) {
    events.push({ at: c.created, kind: 'added', course: c.name, place: [c.place, c.cc].filter(Boolean).join(', '), how: c.src === 'scan' ? 'Scanned card' : 'Typed in', status: c.status, sender: c.who });
  }
  for (const c of await all(env, "SELECT name, card_src, card_at, place, cc FROM courses WHERE (src LIKE '%+user' OR src LIKE '%+auto') AND card_at IS NOT NULL ORDER BY card_at DESC LIMIT 40")) {
    events.push({ at: c.card_at, kind: 'card', course: c.name, place: [c.place, c.cc].filter(Boolean).join(', '), how: c.card_src === 'scan' ? 'Scanned card' : 'Typed in', status: 'ok' });
  }
  for (const f of await all(env, 'SELECT f.created, f.who, f.proof, c.name, c.place, c.cc, c.status FROM fixes f LEFT JOIN courses c ON c.id = f.course ORDER BY f.created DESC LIMIT 60')) {
    events.push({ at: f.created, kind: 'fix', course: f.name || 'A removed course', place: [f.place, f.cc].filter(Boolean).join(', '), how: f.proof ? 'Scanned card' : 'Typed in', status: 'waiting', sender: f.who });
  }
  // Changes the library made (or the owner did): from the history each change leaves. A burst of many at once is an
  // import, shown as one line.
  const hist = await all(env, "SELECT h.at, h.name, h.status AS was, c.status AS now, c.place, c.cc FROM history h LEFT JOIN courses c ON c.id = h.course ORDER BY h.n DESC LIMIT 400");
  const byMinute = new Map();
  for (const h of hist) { const k = h.at.slice(0, 16); byMinute.set(k, (byMinute.get(k) || []).concat(h)); }
  for (const [minute, rows] of byMinute) {
    if (rows.length >= 5) { events.push({ at: minute.replace(' ', 'T') + ':00Z', kind: 'import', course: rows.length.toLocaleString('en-AU') + ' courses updated', place: '', how: 'Library import', status: 'ok' }); continue; }
    for (const h of rows) {
      const kind = !h.now ? 'removed' : h.was === 'new' && h.now === 'ok' ? 'live' : h.was === 'new' && h.now === 'no' ? 'declined' : h.was === 'ok' && h.now === 'no' ? 'hidden' : 'changed';
      events.push({ at: h.at.replace(' ', 'T') + 'Z', kind, course: h.name, place: [h.place, h.cc].filter(Boolean).join(', '), how: '', status: h.now || 'removed' });
    }
  }
  events.sort((a, b) => String(b.at).localeCompare(String(a.at)));

  // The stores. Apple's older months come as month totals, so a total adds those to the days since last month began.
  const on = connected(env), seen = Object.fromEntries((await all(env, "SELECT k, v FROM store_seen WHERE k IN ('apple:ok', 'apple:error', 'play:ok', 'play:error')")).map(r => [r.k, r.v]));
  const counted = "(store = 'play' OR (length(period) = 10 AND period >= ?) OR (length(period) = 7 AND period < substr(?, 1, 7)))";
  const apps = await all(env, `SELECT name, store, SUM(installs) AS total, SUM(CASE WHEN length(period) = 10 AND period >= ? THEN installs ELSE 0 END) AS week,
    SUM(CASE WHEN length(period) = 10 AND period >= ? THEN installs ELSE 0 END) AS month FROM store_daily WHERE ${counted} GROUP BY name, store`, from7, from30, lastMonth, lastMonth);
  const days = await all(env, 'SELECT period AS day, store, SUM(installs) AS n FROM store_daily WHERE length(period) = 10 AND period >= ? GROUP BY 1, 2', from30);
  const active = await all(env, "SELECT name, active FROM store_daily s WHERE store = 'play' AND active IS NOT NULL AND period = (SELECT MAX(period) FROM store_daily WHERE store = 'play' AND app = s.app AND active IS NOT NULL)");
  const latest = await one(env, "SELECT MAX(period) AS d FROM store_daily WHERE length(period) = 10");

  return {
    now: new Date().toISOString(), from30, today,
    library: { live: lib.live || 0, carded: lib.carded || 0, waiting: lib.waiting || 0, added: lib.added || 0, filled: lib.filled || 0, fixes: fixesWaiting },
    usage: { daily, since: firstCount },
    events: events.slice(0, 50),
    stores: {
      apple: { on: on.apple, ok: seen['apple:ok'] || null, error: seen['apple:error'] || null },
      play: { on: on.play, ok: seen['play:ok'] || null, error: seen['play:error'] || null },
      apps, days, active, latest: latest.d || null,
    },
  };
}

// ---- the page ----

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => Number(v || 0).toLocaleString('en-AU');
const dayLabel = d => new Date(d.length === 10 ? d + 'T12:00:00Z' : d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: d.length === 10 ? 'UTC' : TZ });
function when(at) {
  if (!at) return '';
  if (at.length === 10) return dayLabel(at);
  const d = new Date(at);
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: TZ }) + ', ' + d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).replace(' ', ' ');
}
const range = (from, count) => Array.from({ length: count }, (_, k) => new Date(Date.parse(from + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10));

// Bars for the last 30 days, each one or more stacked parts. One axis, a light grid, the top of each bar rounded.
function bars(dates, series) {
  return chart(dates, series, 720, 168, 7, 'wide') + chart(dates, series, 360, 190, 10, 'narrow');
}
function chart(dates, series, W, H, every, cls) {
  const top = 10, bottom = 22, left = 30, right = 4, gap = 2;
  const totals = dates.map((d, i) => series.reduce((s, ser) => s + (ser.values[i] || 0), 0));
  const max = Math.max(1, ...totals);
  const step = niceStep(max), ceil = Math.ceil(max / step) * step;
  const y = v => top + (H - top - bottom) * (1 - v / ceil);
  const bw = (W - left - right) / dates.length;
  let grid = '';
  for (let v = 0; v <= ceil; v += step) grid += `<line x1="${left}" x2="${W - right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid${v === 0 ? ' base' : ''}"/><text x="${left - 8}" y="${(y(v) + 4).toFixed(1)}" class="tick" text-anchor="end">${n(v)}</text>`;
  let marks = '';
  dates.forEach((d, i) => {
    const pad = Math.min(3, bw * 0.14), x = left + i * bw + pad, w = Math.max(2, bw - 2 * pad);
    let base = 0;
    const parts = series.map((s, k) => ({ s, k, v: s.values[i] || 0 })).filter(p => p.v > 0);
    const tip = esc(dayLabel(d)) + '|' + series.map(s => esc(s.name) + ': ' + n(s.values[i])).join('|');
    marks += `<g class="col" data-tip="${tip}"><rect x="${left + i * bw}" y="${top}" width="${bw}" height="${H - top - bottom}" class="hit"/>`;
    parts.forEach((p, j) => {
      const y0 = y(base) - (j > 0 ? gap : 0), y1 = y(base + p.v);
      base += p.v;
      const h = Math.max(1, y0 - y1), r = j === parts.length - 1 ? Math.min(4, w / 2, h) : 0;
      marks += `<path d="${roundTop(x, y1, w, h, r)}" class="s${p.s.slot}"/>`;
    });
    marks += '</g>';
    if ((i % every === 0 && dates.length - 1 - i >= every / 2) || i === dates.length - 1) marks += `<text x="${(i === dates.length - 1 ? W - right : left + i * bw + bw / 2).toFixed(1)}" y="${H - 6}" class="tick" text-anchor="${i === dates.length - 1 ? 'end' : 'middle'}">${esc(dayLabel(d))}</text>`;
  });
  return `<svg class="chart ${cls}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily counts, last 30 days">${grid}${marks}</svg>`;
}
function roundTop(x, y, w, h, r) {
  return `M${x.toFixed(1)},${(y + h).toFixed(1)}V${(y + r).toFixed(1)}${r ? `Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)}` : ''}H${(x + w - r).toFixed(1)}${r ? `Q${(x + w).toFixed(1)},${y.toFixed(1)} ${(x + w).toFixed(1)},${(y + r).toFixed(1)}` : ''}V${(y + h).toFixed(1)}Z`;
}
function niceStep(max) {
  const raw = max / 3, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag);
}

const KINDS = {
  added: 'New course', card: 'Card added', fix: 'Correction', live: 'Went live', declined: 'Turned down',
  hidden: 'Hidden', removed: 'Removed', changed: 'Card changed', import: 'Import',
};
const STATUS = { ok: ['Live', 'ok'], new: ['Waiting', 'wait'], waiting: ['Waiting', 'wait'], no: ['Hidden', 'no'], removed: ['Removed', 'no'] };

const tile = (label, value, sub = '') => `<div class="tile"><div class="label">${esc(label)}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;

export function render(d) {
  const dates = range(d.from30, 30);
  const S = d.stores, apps = S.apps;
  const sum = (store, key) => apps.filter(a => !store || a.store === store).reduce((s, a) => s + (a[key] || 0), 0);
  const anyStore = S.apple.on || S.play.on;

  // Downloads.
  const perDay = store => dates.map(x => (S.days.find(r => r.day === x && r.store === store) || {}).n || 0);
  const names = [...new Set(apps.map(a => a.name))];
  const rows = names.map(name => {
    const a = apps.filter(x => x.name === name), get = (st, k) => a.filter(x => x.store === st).reduce((s, x) => s + (x[k] || 0), 0);
    return { name, ios: get('apple', 'total'), android: get('play', 'total'), hasIos: a.some(x => x.store === 'apple'), hasAndroid: a.some(x => x.store === 'play'), week: get('apple', 'week') + get('play', 'week'), total: get('apple', 'total') + get('play', 'total'), active: (S.active.find(x => x.name === name) || {}).active };
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const storeNote = (label, s) => !s.on ? `<span class="pill no">${label} not connected</span>` : s.error ? `<span class="pill bad" title="${esc(s.error)}">${label}: can’t read reports</span>` : '';
  const notes = [storeNote('App Store', S.apple), storeNote('Google Play', S.play)].filter(Boolean).join(' ');
  const split = key => [S.apple.on ? 'iPhone ' + n(sum('apple', key)) : '', S.play.on ? 'Android ' + n(sum('play', key)) : ''].filter(Boolean).map(x => `<span>${x}</span>`).join('');
  const downloads = `
  <section>
    <div class="head"><h2>Downloads</h2><div class="notes">${notes}</div></div>
    ${anyStore ? `
    <div class="tiles">
      ${tile('All time', n(sum(null, 'total')), split('total'))}
      ${tile('Last 30 days', n(sum(null, 'month')), split('month'))}
      ${tile('Last 7 days', n(sum(null, 'week')), split('week'))}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Each day</h3><div class="legend">${S.apple.on ? '<span><i class="s1"></i>iPhone</span>' : ''}${S.play.on ? '<span><i class="s2"></i>Android</span>' : ''}</div></div>
      ${bars(dates, [...(S.apple.on ? [{ name: 'iPhone', slot: 1, values: perDay('apple') }] : []), ...(S.play.on ? [{ name: 'Android', slot: 2, values: perDay('play') }] : [])])}
      <p class="foot">The stores report a day or two late${S.latest ? `. Latest day: ${esc(dayLabel(S.latest))}` : ''}.</p>
    </div>
    ${rows.length ? `<div class="panel flush"><table>
      <thead><tr><th>App</th><th class="num">iPhone</th><th class="num">Android</th><th class="num">7 days</th><th class="num">All time</th></tr></thead>
      <tbody>${rows.map(r => `<tr${r.name === 'Pencil' ? ' class="me"' : ''}><td>${esc(r.name)}</td><td class="num">${r.hasIos ? n(r.ios) : '–'}</td><td class="num">${r.hasAndroid ? n(r.android) : '–'}</td><td class="num">${n(r.week)}</td><td class="num strong">${n(r.total)}</td></tr>`).join('')}</tbody>
    </table></div>` : ''}` : `
    <div class="panel empty"><p>Connect the App Store and Google Play to see downloads for every app here.</p><p class="foot">Steps are in docs/dashboard.md in the Pencil repo.</p></div>`}
  </section>`;

  // The library and its use.
  const L = d.library;
  const use = kind => dates.map(x => (d.usage.daily.find(r => r.day === x && r.kind === kind) || {}).callers || 0);
  const useReq = kind => dates.slice(-7).reduce((s, x) => s + ((d.usage.daily.find(r => r.day === x && r.kind === kind) || {}).requests || 0), 0);
  const todayPhones = (d.usage.daily.find(r => r.day === d.today && r.kind === 'search') || {}).callers || 0;
  const counting = d.usage.since;
  const library = `
  <section>
    <div class="head"><h2>Pencil</h2></div>
    <div class="tiles four">
      ${tile('Courses live', n(L.live), n(L.carded) + ' with a card')}
      ${tile('Added by players', n(L.added), n(L.filled) + (L.filled === 1 ? ' card' : ' cards') + ' filled in')}
      ${tile('Waiting', n(L.waiting), 'new courses')}
      ${tile('Corrections', n(L.fixes), 'waiting')}
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Phones using the course library</h3><div class="legend"><span>Today ${n(todayPhones)}</span><span>Searches, 7 days ${n(useReq('search'))}</span><span>Card scans, 7 days ${n(useReq('scan'))}</span></div></div>
      ${counting || todayPhones ? bars(dates, [{ name: 'Phones', slot: 3, values: use('search') }]) : '<div class="chart-empty">Counting starts today. The first full day shows tomorrow.</div>'}
      <p class="foot">Phones that looked up a course each day. Pencil keeps rounds on the phone, so this is the closest count of people playing.</p>
    </div>
    <div class="panel flush">
      <div class="panel-head pad"><h3>Recent activity</h3></div>
      ${d.events.length ? `<ul class="feed">${d.events.map(e => {
        const st = STATUS[e.status] || ['', ''];
        return `<li><span class="when">${esc(when(e.at))}</span><span class="what"><span class="course">${esc(e.course)}</span>${e.place ? `<span class="place">${esc(e.place)}</span>` : ''}</span><span class="kind">${esc(KINDS[e.kind] || e.kind)}${e.how ? `<span class="how">${esc(e.how)}</span>` : ''}</span><span class="who">${e.sender ? `<span title="Scrambled sender code">#${esc(String(e.sender).slice(0, 4))}</span>` : ''}</span><span class="state">${st[0] ? `<span class="pill ${st[1]}">${st[0]}</span>` : ''}</span></li>`;
      }).join('')}</ul>` : '<div class="chart-empty">Nothing yet.</div>'}
    </div>
  </section>`;

  const updated = S.apple.ok || S.play.ok;
  return `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Dashboard · icant.golf</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/admin/app.css">
</head>
<body>
<main class="wrap">
  <header>
    <div><div class="eyebrow">icant.golf</div><h1>Dashboard</h1></div>
    <form method="post" action="/admin/refresh"><span class="stamp">${updated ? 'Stores read ' + esc(when(updated)) : esc(when(d.now))}</span>${anyStore ? '<button type="submit">Refresh</button>' : ''}</form>
  </header>
  ${library}
  ${downloads}
</main>
<div id="tip" hidden></div>
<script src="/admin/app.js"></script>
</body>
</html>`;
}

const CSS = `@font-face { font-family: "Hanken Grotesk"; src: url("/fonts/hanken-grotesk-latin.woff2") format("woff2"); font-weight: 400 600; font-display: swap; }
@font-face { font-family: "Source Serif 4"; src: url("/fonts/source-serif-4-latin.woff2") format("woff2"); font-weight: 400 600; font-display: swap; }
:root { color-scheme: dark; --bg: #171719; --panel: #1F1F22; --line: #2C2C30; --text: #EAEAEA; --text2: #A0A0A3; --muted: #8D8F96; --s1: #338CED; --s2: #E76624; --s3: #00A888; --ok: #3FB27F; --wait: #E0A43A; --bad: #EB6263; }
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.5 "Hanken Grotesk", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
.wrap { max-width: 1040px; margin: 0 auto; padding: 40px 24px 72px; }
header { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 36px; }
.eyebrow { color: var(--muted); font-size: 13px; letter-spacing: .02em; }
h1 { margin: 2px 0 0; font: 400 44px/1 "Source Serif 4", Georgia, serif; letter-spacing: -.01em; }
header form { display: flex; align-items: center; gap: 12px; }
.stamp { color: var(--muted); font-size: 13px; }
button { font: inherit; font-size: 14px; color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 999px; padding: 7px 16px; cursor: pointer; }
button:hover { border-color: #45454B; }
button:focus-visible { outline: 2px solid #FF8C4A; outline-offset: 2px; }
section { margin-top: 44px; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
h2 { margin: 0; font: 400 26px/1.2 "Source Serif 4", Georgia, serif; }
h3 { margin: 0; font-size: 14px; font-weight: 500; color: var(--text2); }
.tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.tiles.four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.tile, .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 16px; }
.tile { padding: 16px 18px 15px; }
.label { color: var(--text2); font-size: 13px; }
.value { margin-top: 4px; font: 400 36px/1.1 "Source Serif 4", Georgia, serif; font-variant-numeric: lining-nums tabular-nums; }
.sub { margin-top: 6px; color: var(--muted); font-size: 13px; }
.sub span + span::before { content: ' · '; }
.chart.narrow { display: none; }
.panel { margin-top: 12px; padding: 16px 18px 14px; }
.panel.flush { padding: 0; overflow: hidden; }
.panel-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
.panel-head.pad { padding: 16px 18px 6px; margin: 0; }
.legend { display: flex; gap: 16px; color: var(--text2); font-size: 13px; flex-wrap: wrap; }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
.legend i.s1 { background: var(--s1); } .legend i.s2 { background: var(--s2); }
.chart { display: block; width: 100%; height: auto; }
.chart .grid { stroke: var(--line); stroke-width: 1; } .chart .grid.base { stroke: #3A3A3F; }
.chart .tick { fill: var(--muted); font-size: 11px; font-family: "Hanken Grotesk", system-ui, sans-serif; }
.chart .s1 { fill: var(--s1); } .chart .s2 { fill: var(--s2); } .chart .s3 { fill: var(--s3); }
.chart .hit { fill: transparent; }
.chart .col:hover .hit { fill: rgba(255, 255, 255, .04); }
.chart-empty { display: grid; place-items: center; min-height: 140px; color: var(--muted); font-size: 14px; text-align: center; padding: 16px; }
.empty { padding: 28px 22px; } .empty p { margin: 0; color: var(--text2); } .empty .foot { margin-top: 6px; }
.foot { margin: 8px 0 0; color: var(--muted); font-size: 12.5px; }
.notes { display: flex; gap: 8px; flex-wrap: wrap; }
.pill { display: inline-block; font-size: 12px; line-height: 1; padding: 5px 9px; border-radius: 999px; background: #2A2A2E; color: var(--text2); white-space: nowrap; }
.pill.ok { background: rgba(63, 178, 127, .14); color: #7FD3AC; }
.pill.wait { background: rgba(224, 164, 58, .14); color: #EBC27A; }
.pill.bad { background: rgba(235, 98, 99, .14); color: #F2A0A0; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 11px 18px; text-align: left; border-top: 1px solid var(--line); }
thead th { border-top: 0; color: var(--muted); font-weight: 400; font-size: 13px; }
.num { text-align: right; } .strong { font-weight: 600; }
tr.me td:first-child { font-weight: 600; }
.feed { list-style: none; margin: 0; padding: 0; }
.feed li { display: grid; grid-template-columns: 112px minmax(0, 1fr) 170px 56px 92px; align-items: center; gap: 12px; padding: 11px 18px; border-top: 1px solid var(--line); }
.when { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
.what { min-width: 0; display: flex; flex-direction: column; }
.course { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.place, .how { color: var(--muted); font-size: 12.5px; }
.kind { display: flex; flex-direction: column; font-size: 14px; }
.who { color: var(--muted); font-size: 12.5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.state { text-align: right; }
#tip { position: fixed; z-index: 9; pointer-events: none; background: #2A2A2E; border: 1px solid #3A3A3F; border-radius: 10px; padding: 8px 10px; font-size: 12.5px; line-height: 1.45; box-shadow: 0 8px 24px rgba(0,0,0,.4); }
#tip b { display: block; font-weight: 600; margin-bottom: 2px; }
@media (max-width: 760px) {
  .wrap { padding: 28px 16px 56px; }
  h1 { font-size: 36px; }
  header { flex-direction: column; align-items: flex-start; }
  .tiles.four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tiles { gap: 8px; } .tile { padding: 13px 13px 12px; }
  .value { font-size: 30px; }
  .tiles:not(.four) .value { font-size: 24px; }
  .tiles:not(.four) .sub span { display: block; } .tiles:not(.four) .sub span + span::before { content: none; }
  .chart.wide { display: none; } .chart.narrow { display: block; }
  .legend { gap: 4px 14px; }
  .feed li { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "what state" "when kind"; row-gap: 2px; }
  .feed .what { grid-area: what; } .feed .state { grid-area: state; } .feed .when { grid-area: when; } .feed .kind { grid-area: kind; flex-direction: row; gap: 6px; color: var(--muted); font-size: 12.5px; }
  .feed .who { display: none; }
  th, td { padding: 10px 12px; }
}`;

const JS = `(function () {
  var tip = document.getElementById('tip');
  function show(e) {
    var g = e.target.closest && e.target.closest('.col');
    if (!g) { tip.hidden = true; return; }
    var parts = g.getAttribute('data-tip').split('|');
    tip.innerHTML = '';
    var b = document.createElement('b'); b.textContent = parts[0]; tip.appendChild(b);
    for (var i = 1; i < parts.length; i++) { var d = document.createElement('div'); d.textContent = parts[i]; tip.appendChild(d); }
    tip.hidden = false;
    var x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8), y = e.clientY - tip.offsetHeight - 12;
    tip.style.left = x + 'px'; tip.style.top = (y < 8 ? e.clientY + 16 : y) + 'px';
  }
  document.addEventListener('mousemove', show);
  document.addEventListener('mouseleave', function () { tip.hidden = true; });
})();`;
