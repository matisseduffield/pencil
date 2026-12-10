// Download numbers from the App Store and Google Play, for the owner's dashboard (worker/admin.mjs).
// Fetched by the nightly run and by the dashboard's Refresh, and kept in `store_daily` (schema.sql).
// Nothing here is about a person: both stores only ever give counts.
//
// The keys are the owner's and are set as Worker secrets, never put in a file (see docs/dashboard.md):
//   App Store Connect  ASC_ISSUER, ASC_KEY_ID, ASC_KEY (the .p8 file's text), ASC_VENDOR (vendor number).
//                      A key with the Sales role is enough: it reads Sales and Trends reports.
//   Google Play        PLAY_KEY (a service account's JSON key), PLAY_BUCKET (pubsite_prod_rev_...).
//                      The service account is a Play Console user with "View app information and download
//                      bulk reports". Play's install reports are CSV files in that Cloud Storage bucket.
// With a store's secrets missing, that store is skipped and the dashboard says it is not connected.

const ASC = 'https://api.appstoreconnect.apple.com/v1/salesReports';
// Product Type Identifier in Apple's summary sales report: which rows are first downloads, which are
// downloads again by someone who had the app, and which are updates. In-app purchases are left out.
const FIRST = new Set(['1', '1F', '1T', 'F1', '1E', '1EP', '1EU']);
const AGAIN = new Set(['3', '3F', '3T', 'F3']);
const UPDATE = new Set(['7', '7F', '7T', 'F7']);
// Requests one run may spend on each store (a Worker on the free plan gets 50 in all).
const APPLE_BUDGET = 30, PLAY_BUDGET = 16;
// Months before last month come from Apple's monthly report; from the first of last month, from its daily one.
const MONTHS_BACK = 12, DAYS_BACK = 180;

export const connected = env => ({ apple: !!(env.ASC_ISSUER && env.ASC_KEY_ID && env.ASC_KEY && env.ASC_VENDOR), play: !!(env.PLAY_KEY && env.PLAY_BUCKET) });

// The short name an app goes by, from its Apple title or its Android package.
const PACKAGES = { pencil: 'Pencil', muster: 'Muster', ladder: 'Dailies', dailies: 'Dailies', tally: 'Tally', currency: 'Bureau', bureau: 'Bureau', nudge: 'Nudge', bourse: 'Bourse', parlour: 'Parlour' };
export function shortName(s) {
  const last = String(s || '').split('.').pop().toLowerCase();
  if (PACKAGES[last]) return PACKAGES[last];
  return String(s || '').split(/\s*[:–—|]\s*|\s+-\s+/)[0].trim() || String(s || '');
}

const day = (offset, from = Date.now()) => new Date(from + offset * 86400000).toISOString().slice(0, 10);
export function windowDays(today = day(0)) {
  // The last 180 days up to yesterday, newest first: enough for the 90-day view and the 90 days before it.
  // Apple keeps daily reports for a year; older history comes from the month reports.
  const t = new Date(today + 'T00:00:00Z');
  const start = day(-DAYS_BACK, t.getTime());
  const out = [];
  for (let d = day(-1, t.getTime()); d >= start; d = day(-1, new Date(d + 'T00:00:00Z').getTime())) out.push(d);
  return out;
}
export function windowMonths(today = day(0)) {
  const t = new Date(today + 'T00:00:00Z'), out = [];
  for (let k = 2; k < 2 + MONTHS_BACK; k++) out.push(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - k, 1)).toISOString().slice(0, 7));
  return out;
}

// ---- tokens ----

const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const textB64 = s => b64url(new TextEncoder().encode(s));
function pemBytes(pem) {
  const body = String(pem).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(body), c => c.charCodeAt(0));
}
async function signJwt(header, claims, pem, algo) {
  const key = await crypto.subtle.importKey('pkcs8', pemBytes(pem), algo.importAs, false, ['sign']);
  const head = textB64(JSON.stringify(header)) + '.' + textB64(JSON.stringify(claims));
  return head + '.' + b64url(await crypto.subtle.sign(algo.signAs, key, new TextEncoder().encode(head)));
}
const ES256 = { importAs: { name: 'ECDSA', namedCurve: 'P-256' }, signAs: { name: 'ECDSA', hash: 'SHA-256' } };
const RS256 = { importAs: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, signAs: { name: 'RSASSA-PKCS1-v1_5' } };

async function appleToken(env) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({ alg: 'ES256', kid: env.ASC_KEY_ID, typ: 'JWT' }, { iss: env.ASC_ISSUER, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' }, env.ASC_KEY, ES256);
}
async function googleToken(env, fetcher) {
  const sa = JSON.parse(env.PLAY_KEY), now = Math.floor(Date.now() / 1000);
  const assertion = await signJwt({ alg: 'RS256', typ: 'JWT' }, { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/devstorage.read_only', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }, sa.private_key, RS256);
  const res = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  if (!res.ok) throw new Error('google token ' + res.status);
  return (await res.json()).access_token;
}

// ---- reading the reports ----

// Apple's summary sales report (tab-separated) -> one row an app: first downloads, downloads again, updates.
export function readAppleReport(tsv) {
  const lines = tsv.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const head = lines[0].split('\t'), col = n => head.indexOf(n);
  const [cId, cTitle, cType, cUnits, cParent] = ['Apple Identifier', 'Title', 'Product Type Identifier', 'Units', 'Parent Identifier'].map(col);
  const apps = new Map();
  for (const line of lines.slice(1)) {
    const f = line.split('\t');
    if (cParent >= 0 && (f[cParent] || '').trim()) continue;                 // an in-app purchase
    const type = (f[cType] || '').trim(), units = Number(f[cUnits]) || 0;
    if (!FIRST.has(type) && !AGAIN.has(type) && !UPDATE.has(type)) continue;
    const id = (f[cId] || '').trim();
    const a = apps.get(id) || { app: id, name: shortName(f[cTitle]), installs: 0, redownloads: 0, updates: 0 };
    if (FIRST.has(type)) a.installs += units; else if (AGAIN.has(type)) a.redownloads += units; else a.updates += units;
    apps.set(id, a);
  }
  return [...apps.values()];
}

// The same report, first downloads by country: one row an app and country.
export function readAppleCountries(tsv) {
  const lines = tsv.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const head = lines[0].split('\t'), col = n => head.indexOf(n);
  const [cId, cTitle, cType, cUnits, cParent, cCountry] = ['Apple Identifier', 'Title', 'Product Type Identifier', 'Units', 'Parent Identifier', 'Country Code'].map(col);
  if (cCountry < 0) return [];
  const out = new Map();
  for (const line of lines.slice(1)) {
    const f = line.split('\t');
    if (cParent >= 0 && (f[cParent] || '').trim()) continue;
    if (!FIRST.has((f[cType] || '').trim())) continue;
    const app = (f[cId] || '').trim(), country = (f[cCountry] || '').trim().toUpperCase(), k = app + '|' + country;
    const r = out.get(k) || { app, name: shortName(f[cTitle]), country, installs: 0 };
    r.installs += Number(f[cUnits]) || 0;
    out.set(k, r);
  }
  return [...out.values()];
}

// Play's installs CSV, the overview or the one by country (UTF-16 with a byte-order mark, or plain UTF-8) -> one row a day.
export function readPlayCsv(bytes) {
  const u8 = new Uint8Array(bytes);
  // Google writes these as UTF-16 (with or without a byte-order mark); older files were UTF-8.
  const utf16 = (u8[0] === 0xff && u8[1] === 0xfe) || (u8.length > 3 && u8[1] === 0 && u8[3] === 0);
  const text = (utf16 ? new TextDecoder('utf-16le').decode(u8) : new TextDecoder().decode(u8)).replace(/^\ufeff/, '');
  const rows = text.split(/\r?\n/).filter(l => l.trim()).map(splitCsv);
  if (!rows.length) return [];
  // Header names are matched without case ("Package Name" and "Package name" both occur).
  const head = rows[0].map(h => h.replace(/^\ufeff/, '').trim().toLowerCase()), col = n => head.indexOf(n.toLowerCase());
  const pick = (f, ...names) => { for (const n of names) { const k = col(n); if (k >= 0 && f[k] !== '' && f[k] != null) return Number(f[k]) || 0; } return null; };
  const cCountry = col('Country');
  return rows.slice(1).map(f => ({
    period: (f[col('Date')] || '').trim(),
    app: (f[col('Package Name')] || '').trim(),
    ...(cCountry >= 0 ? { country: (f[cCountry] || '').trim().toUpperCase() } : {}),
    installs: pick(f, 'Daily User Installs', 'Daily Device Installs') || 0,
    updates: pick(f, 'Daily Device Upgrades', 'Update events') || 0,
    uninstalls: pick(f, 'Daily User Uninstalls', 'Daily Device Uninstalls') || 0,
    active: pick(f, 'Installs on active devices', 'Active Device Installs', 'Current Device Installs'),
  })).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.period) && r.app);
}
function splitCsv(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

// ---- keeping them ----

async function put(env, store, r) {
  await env.DB.prepare(`INSERT INTO store_daily (store, app, name, period, installs, redownloads, updates, uninstalls, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (store, app, period) DO UPDATE SET name = excluded.name, installs = excluded.installs, redownloads = excluded.redownloads, updates = excluded.updates, uninstalls = excluded.uninstalls, active = excluded.active`)
    .bind(store, r.app, r.name || shortName(r.app), r.period, r.installs || 0, r.redownloads || 0, r.updates || 0, r.uninstalls || 0, r.active ?? null).run();
}
async function putCountry(env, store, r) {
  if (!r.country || !r.installs) return;
  await env.DB.prepare(`INSERT INTO store_country (store, app, name, country, period, installs) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (store, app, country, period) DO UPDATE SET name = excluded.name, installs = excluded.installs`)
    .bind(store, r.app, r.name || shortName(r.app), r.country, r.period, r.installs).run();
}
const seenKey = (store, what) => store + ':' + what;
async function seen(env, key) { return (await env.DB.prepare('SELECT v FROM store_seen WHERE k = ?').bind(key).first())?.v ?? null; }
async function mark(env, key, at) { await env.DB.prepare('INSERT INTO store_seen (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(key, at).run(); }

// Apple: each daily report of the last 180 days, and each monthly report of the year before, once.
// A report that is not out yet (the last two days) is asked for again next time.
async function refreshApple(env, fetcher) {
  const token = await appleToken(env), today = day(0);
  const wanted = [...windowDays(today).map(d => ['DAILY', d]), ...windowMonths(today).map(m => ['MONTHLY', m])];
  let spent = 0, got = 0;
  for (const [freq, period] of wanted) {
    if (spent >= APPLE_BUDGET) break;
    const key = seenKey('apple', period);
    if (await seen(env, key)) continue;
    spent++;
    const q = new URLSearchParams({ 'filter[frequency]': freq, 'filter[reportType]': 'SALES', 'filter[reportSubType]': 'SUMMARY', 'filter[vendorNumber]': env.ASC_VENDOR, 'filter[reportDate]': period, 'filter[version]': '1_0' });
    const res = await fetcher(ASC + '?' + q, { headers: { authorization: 'Bearer ' + token, accept: 'application/a-gzip' } });
    if (res.status === 404) {
      // No report: no downloads that day, or not out yet. Only an older one is taken as none.
      if (freq === 'MONTHLY' || period <= day(-3)) await mark(env, key, new Date().toISOString());
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error('apple ' + res.status);
    if (!res.ok) continue;
    const tsv = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
    for (const a of readAppleReport(tsv)) await put(env, 'apple', { ...a, period });
    for (const c of readAppleCountries(tsv)) await putCountry(env, 'apple', { ...c, period });
    await mark(env, key, new Date().toISOString());
    got++;
  }
  return got;
}

// Play: every month's installs overview file in the bucket, fetched again whenever Google has updated it.
async function refreshPlay(env, fetcher) {
  const token = await googleToken(env, fetcher), auth = { authorization: 'Bearer ' + token };
  const bucket = encodeURIComponent(String(env.PLAY_BUCKET).replace(/^gs:\/\//, '').split('/')[0]);
  // A big bucket takes more than one run to list: where the last run stopped is kept, and the next goes on from there.
  const resume = (await seen(env, 'play:page')) || '';
  let spent = 1, got = 0, pageToken = resume, files = [];
  do {
    const q = new URLSearchParams({ prefix: 'stats/installs/installs_', fields: 'items(name,updated),nextPageToken', ...(pageToken ? { pageToken } : {}) });
    const res = await fetcher(`https://storage.googleapis.com/storage/v1/b/${bucket}/o?${q}`, { headers: auth });
    spent++;
    if (!res.ok) throw new Error('play list ' + res.status);
    const out = await res.json();
    files = files.concat((out.items || []).filter(i => i.name.endsWith('_overview.csv') || i.name.endsWith('_country.csv')));
    pageToken = out.nextPageToken || '';
  } while (pageToken && spent < 4);
  if (pageToken || resume) await mark(env, 'play:page', pageToken);
  files.sort((a, b) => b.name.localeCompare(a.name));
  for (const f of files) {
    if (spent >= PLAY_BUDGET) break;
    const key = seenKey('play', f.name);
    if ((await seen(env, key)) === f.updated) continue;
    spent++;
    const res = await fetcher(`https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(f.name)}?alt=media`, { headers: auth });
    if (!res.ok) continue;
    const bytes = await res.arrayBuffer(), found = readPlayCsv(bytes);
    for (const r of found) await (r.country ? putCountry(env, 'play', r) : put(env, 'play', r));
    if (!found.length) {
      // Nothing read: keep the first line (column names only) to see why, and try the file again next time.
      const u8 = new Uint8Array(bytes), first = new TextDecoder(u8[1] === 0 || u8[0] === 0xff ? 'utf-16le' : 'utf-8').decode(u8.subarray(0, 600)).split(/\r?\n/)[0];
      await mark(env, 'play:unread', f.name + ' | ' + first.slice(0, 300));
      continue;
    }
    await mark(env, key, f.updated);
    got++;
  }
  return got;
}

// Both stores, each on its own: one failing leaves the other. What went wrong is kept for the dashboard to show.
export async function refreshStores(env, fetcher = fetch) {
  const on = connected(env), out = {};
  for (const [store, run] of [['apple', refreshApple], ['play', refreshPlay]]) {
    if (!on[store]) continue;
    try {
      out[store] = await run(env, fetcher);
      await mark(env, store + ':ok', new Date().toISOString());
      await env.DB.prepare('DELETE FROM store_seen WHERE k = ?').bind(store + ':error').run();
    } catch (e) {
      await mark(env, store + ':error', String(e.message || e).slice(0, 200));
    }
  }
  return out;
}
