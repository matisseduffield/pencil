// Error reports. POST /api/oops: the app's error reports (src/oops.js sends them as text/plain with no-cors, so no CORS is needed;
// platform is i, a or w: iPhone, Android or website),
// and anything that breaks in this Worker itself. One row per distinct error (table `oops`): how many times, first
// and last seen. No IP address, names, links or ids are kept: they're blanked by the app and again here.
// D1 writes are shared by every app on the account, so this can't flood them: the table holds at most OOPS_ROWS
// errors, a known error is written again at most once per OOPS_EVERY per server copy (the times in between are
// added up in memory and written then), and one server copy writes at most OOPS_HOURLY times an hour.
// The daily email of what broke is sent by the dailies Worker. Rows not seen for OOPS_KEEP_DAYS are deleted.
const OOPS_ROWS = 1000;
const OOPS_EVERY = 10 * 60 * 1000;
const OOPS_HOURLY = 30;
const OOPS_KEEP_DAYS = 30;
const OOPS_NOISE = /Failed to fetch|Load failed|NetworkError|network connection|Internet connection|offline|AbortError|aborted|ResizeObserver loop|^Script error\.?$/i;
const oopsState = { hour: 0, writes: 0, keys: new Map() };

function oopsClean(s, n) {
  return String(s == null ? '' : s).slice(0, n * 4)
    .replace(/(?:https?|app|file):\/\/[^\/\s)]*/g, '')
    .replace(/[?#][^\s)'":]*/g, '')
    .replace(/\/([gj])\/[^\/\s):]+/g, '/$1/~')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '~@~')
    .replace(/[\w-]{12,}/g, function (w) { return /\d/.test(w) ? '~' : w; })
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '')
    .slice(0, n);
}

// Quoted text in a message (or the message at the top of a stack) can be what someone typed: blanked.
const oopsQuotes = s => s.replace(/(["'`])([^"'`\n]{25,}|[^"'`\n]*\s[^"'`\n]*)\1/g, '$1~$1');

// Keep one error: side is 'app' or 'server'. Never throws.
export async function oopsKeep(env, side, r) {
  try {
    if (!env.DB) return;
    const message = oopsQuotes(oopsClean(r.message, 300).replace(/\d{5,}/g, '#'));
    if (!message || OOPS_NOISE.test(message)) return;
    const row = {
      side, message,
      stack: oopsQuotes(oopsClean(r.stack, 800).replace(/(^|[^:\d])\d{5,}/g, '$1#')),
      place: oopsClean(r.place, 80),
      platform: { i: 'ios', a: 'android', w: 'web', server: 'server' }[r.platform] || 'web',
      version: String(r.version || '').replace(/[^\w.-]/g, '').slice(0, 20),
    };
    const top = (row.stack.split('\n').find(l => /:\d+/.test(l)) || '').trim();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([side, row.platform, row.version, row.message, top].join('|')));
    const key = [...new Uint8Array(digest).slice(0, 10)].map(b => b.toString(16).padStart(2, '0')).join('');
    const now = Date.now(), hour = Math.floor(now / 3600000);
    const k = oopsState.keys.get(key) || { at: 0, n: 0 };
    k.n++;
    oopsState.keys.set(key, k);
    if (oopsState.keys.size > 500) { oopsState.keys.clear(); oopsState.keys.set(key, k); }
    if (now - k.at < OOPS_EVERY) return;
    if (oopsState.hour !== hour) { oopsState.hour = hour; oopsState.writes = 0; }
    if (oopsState.writes >= OOPS_HOURLY) return;
    oopsState.writes++;
    const n = k.n;
    k.at = now; k.n = 0;
    await env.DB.prepare(
      'INSERT INTO oops (key, side, platform, version, place, message, stack, count, first_at, last_at) ' +
      'SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9 WHERE EXISTS (SELECT 1 FROM oops WHERE key = ?1) OR (SELECT COUNT(*) FROM oops) < ?10 ' +
      'ON CONFLICT(key) DO UPDATE SET count = count + excluded.count, last_at = excluded.last_at')
      .bind(key, side, row.platform, row.version, row.place, row.message, row.stack, n, now, OOPS_ROWS).run();
  } catch (e) { /* reporting must never break the app */ }
}

// The app's report: always answers 204, whatever it sent.
export async function oopsReport(request, env) {
  try {
    const text = await request.text();
    if (text.length <= 8192) {
      const r = JSON.parse(text);
      if (r && typeof r === 'object') await oopsKeep(env, 'app', r);
    }
  } catch (e) { /* not a report */ }
  return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } });
}

// This Worker's own error, from a catch that answers 500 or a nightly job that failed.
export function oopsServer(env, ctx, e, place) {
  const p = oopsKeep(env, 'server', { message: (e && (e.name ? e.name + ': ' : '') + e.message) || String(e), stack: e && e.stack, place, platform: 'server' });
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
  return p;
}

// Nightly: forget errors not seen for a while.
export async function oopsTidy(env) {
  try { await env.DB.prepare('DELETE FROM oops WHERE last_at < ?').bind(Date.now() - OOPS_KEEP_DAYS * 86400000).run(); } catch (e) { /* no table yet */ }
}
