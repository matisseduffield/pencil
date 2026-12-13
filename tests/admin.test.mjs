import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { rollUp } from '../worker/worker.mjs';
import { verifyAccess, gather, render, options } from '../worker/admin.mjs';
import { readAppleReport, readPlayCsv, windowDays, windowMonths, shortName } from '../worker/stores.mjs';
import { memoryDb, seed, DEMO_COURSES } from '../scripts/d1.mjs';

const env = (extra = {}) => { const DB = memoryDb(); seed(DB, DEMO_COURSES); return { DB, ...extra }; };
const call = (e, path, init = {}) => worker.fetch(new Request('https://icant.golf' + path, { ...init, headers: { 'cf-connecting-ip': '203.0.113.7', origin: 'https://appassets.androidplatform.net', ...(init.headers || {}) } }), e);
const b64url = b => Buffer.from(b).toString('base64url');

// A pretend Access team: its key, its certs and a token it would sign.
async function team() {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const sign = async (claims, kid = 'k1') => {
    const head = b64url(JSON.stringify({ alg: 'RS256', kid })) + '.' + b64url(JSON.stringify(claims));
    return head + '.' + b64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head))));
  };
  const fetcher = async u => (String(u) === 'https://t.cloudflareaccess.com/cdn-cgi/access/certs' ? new Response(JSON.stringify({ keys: [jwk] })) : new Response('', { status: 404 }));
  return { sign, fetcher };
}
const E = { ACCESS_TEAM: 't.cloudflareaccess.com', ACCESS_AUD: 'aud1' };
const good = () => ({ iss: 'https://t.cloudflareaccess.com', aud: ['aud1'], email: 'owner@example.com', exp: Date.now() / 1000 + 600 });

test('the dashboard refuses anyone without an Access token, and refuses everyone if Access is not set up', async () => {
  for (const path of ['/admin', '/admin/', '/api/admin/stats', '/admin/app.js']) assert.equal((await call(env(E), path)).status, 403);
  assert.equal((await call(env(), '/admin', { headers: { 'cf-access-jwt-assertion': 'x.y.z' } })).status, 403);
  assert.equal((await call(env({ ADMIN_OPEN: 'local' }), '/admin')).status, 403);      // only on localhost
});

test('an Access token is checked: signature, team, application, expiry and (if set) the email', async () => {
  const t = await team();
  assert.equal(await verifyAccess(await t.sign(good()), E, t.fetcher), 'owner@example.com');
  assert.equal(await verifyAccess(await t.sign({ ...good(), aud: ['other'] }), E, t.fetcher), null);
  assert.equal(await verifyAccess(await t.sign({ ...good(), iss: 'https://evil.cloudflareaccess.com' }), E, t.fetcher), null);
  assert.equal(await verifyAccess(await t.sign({ ...good(), exp: Date.now() / 1000 - 5 }), E, t.fetcher), null);
  assert.equal(await verifyAccess(await t.sign(good(), 'k9'), E, t.fetcher), null);
  const tok = await t.sign(good());
  assert.equal(await verifyAccess(tok.slice(0, -4) + 'AAAA', E, t.fetcher), null);
  assert.equal(await verifyAccess(tok, { ...E, ADMIN_EMAILS: 'someone@else.com' }, t.fetcher), null);
  assert.equal(await verifyAccess(tok, { ...E, ADMIN_EMAILS: 'Owner@Example.com' }, t.fetcher), 'owner@example.com');
  assert.equal(await verifyAccess(tok, { ACCESS_TEAM: E.ACCESS_TEAM }, t.fetcher), null);
});

test('searches are counted per phone, and the nightly run keeps only the day totals', async () => {
  const e = env();
  await call(e, '/api/courses?q=river');
  await call(e, '/api/courses?q=lake');
  await call(e, '/api/courses?q=lake', { headers: { 'cf-connecting-ip': '198.51.100.9' } });
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  e.DB.raw.prepare('UPDATE limits SET day = ?').run(yesterday);
  e.DB.raw.prepare("INSERT INTO limits VALUES ('scan:all', ?, 5)").run(yesterday);
  await rollUp(e);
  assert.deepEqual(e.DB.raw.prepare('SELECT day, kind, callers, requests FROM daily').all().map(r => ({ ...r })), [{ day: yesterday, kind: 'search', callers: 2, requests: 3 }]);
});

test('only players are counted: test devices, the owner and scripts each go on a counter of their own', async () => {
  const e = env({ ADMIN_OPEN: 'local' });
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14; moto g play - 2024 Build/U1TFS34; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.8127.92 Mobile Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
  const TESTER = 'Mozilla/5.0 (Linux; Android 11; OnePlus8Pro Build/QKR1.191246.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/90.0.4430.210 Mobile Safari/537.36';
  const from = (ip, ua, cf, path = '/api/courses?q=river', init = {}) => {
    const req = new Request('https://icant.golf' + path, { ...init, headers: { 'cf-connecting-ip': ip, 'user-agent': ua, ...(init.headers || {}) } });
    if (cf) Object.defineProperty(req, 'cf', { value: cf });
    return worker.fetch(req, e);
  };
  await from('198.51.100.1', ANDROID);                                          // a player on Android
  await from('198.51.100.2', IPHONE);                                           // a player on iPhone
  await from('198.51.100.2', IPHONE);
  await from('198.51.100.3', TESTER);                                           // the tester that comes with a Play upload
  await from('198.51.100.4', ANDROID.replace('moto g play - 2024', 'sdk_gphone64_arm64'));   // an emulator
  await from('198.51.100.5', IPHONE, { asn: 714 });                             // App Review, on Apple's network
  await from('198.51.100.6', ANDROID, { asn: 15169 });                          // a test device in a Google data centre
  await from('198.51.100.7', 'curl/8.23.0');                                    // a script
  await from('198.51.100.8', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36');
  await from('198.51.100.9', IPHONE.replace('Mobile/15E148', 'Version/18.0 Mobile/15E148 Safari/604.1'));   // Safari is not Pencil
  // The owner opens the dashboard at home; Pencil on the same connection is then theirs, not a player's.
  assert.equal((await worker.fetch(new Request('http://localhost/admin', { headers: { 'cf-connecting-ip': '203.0.113.50' } }), e)).status, 200);
  await from('203.0.113.50', ANDROID);
  await from('203.0.113.50', 'curl/8.23.0');
  const counts = Object.fromEntries(e.DB.raw.prepare("SELECT substr(key, 1, instr(key, ':') - 1) AS kind, COUNT(*) AS callers, SUM(n) AS requests FROM limits GROUP BY 1").all().map(r => [r.kind, [r.callers, r.requests]]));
  assert.deepEqual(counts, { search: [2, 3], 'search-robot': [4, 4], 'search-other': [3, 3], 'search-owner': [1, 2] });
  assert.ok(!JSON.stringify(e.DB.raw.prepare('SELECT * FROM meta').all()).includes('203.0.113.50'));

  // What a test device saves is not kept; what a player saves is.
  const send = (ip, ua, name) => from(ip, ua, null, '/api/courses', { method: 'POST', body: JSON.stringify({ name, par: [4, 4, 4, 4, 4, 4, 4, 4, 4] }) });
  assert.equal((await send('198.51.100.3', TESTER, 'ztsymr')).status, 200);
  assert.equal((await send('198.51.100.1', ANDROID, 'Pinecrest')).status, 200);
  assert.deepEqual(e.DB.raw.prepare("SELECT name FROM courses WHERE status = 'new'").all().map(r => r.name), ['Pinecrest']);
  const adds = e.DB.raw.prepare("SELECT substr(key, 1, instr(key, ':') - 1) AS kind FROM limits WHERE key LIKE 'add%' ORDER BY 1").all().map(r => r.kind);
  assert.deepEqual(adds, ['add', 'add-robot']);
});

test('days before players were told apart are shown as left out, not as players', async () => {
  const e = env();
  e.DB.raw.prepare("INSERT INTO daily VALUES ('2026-12-10', 'search', 30, 81), ('2026-12-10', 'scan', 8, 8)").run();
  const d = await gather(e, 365);
  assert.equal(d.usage.phones.series.reduce((a, b) => a + b, 0), 0);
  assert.equal(d.usage.scans.series.reduce((a, b) => a + b, 0), 0);
  assert.deepEqual(d.leftOut.all, { phones: 30, lookups: 81, scans: 8, sent: 0 });
  assert.match(render(d, options(new URL('https://icant.golf/admin?view=players&days=365'))), /Before 14 Dec/);
});

test('a day nobody played still counts as a day: it pulls the average down and shows on the calendar', async () => {
  const e = env({ SORTED_FROM: '2000-01-01' });
  const ago = k => new Date(Date.now() - k * 86400000).toISOString().slice(0, 10);
  // Counting began three days ago; four players came yesterday and nobody on the other days.
  e.DB.raw.prepare('INSERT INTO daily VALUES (?, ?, 1, 1), (?, ?, 4, 9)').run(ago(3), 'export', ago(1), 'search');
  const d = await gather(e, 7);
  assert.equal(d.usage.phones.days, 4);
  assert.equal(d.usage.phones.series.reduce((a, b) => a + b, 0), 4);
  assert.deepEqual(d.calendar.slice(-5).map(c => [c.counted, c.v]), [[false, 0], [true, 0], [true, 0], [true, 4], [true, 0]]);
  assert.match(render(d, options(new URL('https://icant.golf/admin?days=7'))), /Average players a day<\/span><span class="k-row"><span class="k-value" data-count>1</);
});

test('the library map: every placed course is on it, a player\'s by name, over the world\'s countries', async () => {
  const e = env();
  const put = e.DB.raw.prepare("INSERT INTO courses (id, name, name_lc, holes, lat, lng, data, status, src, created, cc) VALUES (?, ?, ?, 18, ?, ?, '{}', ?, ?, '2026-12-01', ?)");
  put.run('m1', 'Royal Adelaide', 'royal adelaide', -34.9, 138.5, 'ok', 'osm', 'AU');
  put.run('m2', 'Lashio Golf Club', 'lashio golf club', 22.94, 97.75, 'ok', 'user+fix', 'MM');
  put.run('m3', 'Turned Down', 'turned down', 10, 10, 'no', 'user', 'AU');
  const d = await gather(e), placed = d.library.points;
  assert.deepEqual(placed.filter(p => p.length > 2).map(p => p[2]), ['Lashio Golf Club']);
  assert.ok(placed.some(p => p[0] === -34.9 && p.length === 2));
  assert.ok(!placed.some(p => p[0] === 10));
  const page = render(d, options(new URL('https://icant.golf/admin?view=courses')));
  const packed = Buffer.from(page.match(/data-pts="([^"]*)"/)[1], 'base64');
  assert.equal(packed.length, 4 * placed.filter(p => p.length === 2).length);
  assert.match(page, /data-mine="\[\[\d+(\.\d)?,\d+(\.\d)?,&quot;Lashio Golf Club&quot;\]\]"/);
  assert.match(page, /data-zoom="MM"/);
  assert.match(page, /<script src="\/admin\/world\.js"><\/script>/);
  assert.doesNotMatch(render(d, options(new URL('https://icant.golf/admin'))), /world\.js/);
  // Myanmar sits east of Australia's west coast and north of it: right of centre, above the middle.
  const [x, y] = JSON.parse(page.match(/data-mine="([^"]*)"/)[1].replace(/&quot;/g, '"'))[0];
  assert.ok(x > 700 && x < 800 && y > 130 && y < 210, `Lashio at ${x}, ${y}`);
  // The shapes are served to the owner alone, like the rest of the page.
  assert.equal((await call(env(E), '/admin/world.js')).status, 403);
  const { WORLD, MAP_W, MAP_H } = await import('../worker/world.mjs');
  const mm = WORLD.find(c => c[0] === 'MM');
  assert.ok(mm && x >= mm[3][0] && x <= mm[3][2] && y >= mm[3][1] && y <= mm[3][3], 'Lashio falls inside Myanmar\'s box');
  assert.equal(new Set(WORLD.map(c => c[0]).filter(Boolean)).size, WORLD.filter(c => c[0]).length);
  assert.ok(WORLD.every(c => c[3][0] >= 0 && c[3][2] <= MAP_W && c[3][1] >= 0 && c[3][3] <= MAP_H));
});

test('the page shows the library and the activity, with nothing about the caller', async () => {
  const e = env();
  e.DB.raw.prepare("INSERT INTO courses (id, name, name_lc, holes, data, status, src, created, who) VALUES ('n1', 'Pine <b>Valley</b>', 'pine valley', 18, '{}', 'new', 'user', '2026-12-07', 'abcdef0123')").run();
  const d = await gather(e);
  assert.equal(d.library.waiting, 1);
  assert.equal(d.library.live, DEMO_COURSES.filter(c => !c.status || c.status === 'ok').length);
  const page = q => render(d, options(new URL('https://icant.golf/admin' + q)));
  assert.match(page(''), /Needs a look/);
  assert.match(page(''), /Pine &lt;b&gt;Valley&lt;\/b&gt;/);
  assert.match(page('?view=courses'), /#abcd/);
  assert.match(page('?view=courses&tab=approved'), /Nothing here/);
  assert.match(page('?view=downloads'), /once the App Store and Google Play keys are in/);
  assert.match(page('?view=nope&tab=nope&page=-4'), /<h1>Overview<\/h1>/);
  // A scanned correction is listed as scanned, while it waits and once the owner has let it in.
  e.DB.raw.prepare("INSERT INTO fixes (id, course, data, created, how) VALUES ('f1', 'riverside0000000', '{}', '2026-12-12', 'scan')").run();
  e.DB.raw.prepare("UPDATE courses SET src = src || '+fix', card_src = 'scan', card_at = '2026-12-13' WHERE id = 'lakeside00000000'").run();
  const later = await gather(e);
  assert.deepEqual(later.log.filter(r => r.scanned).map(r => [r.course, r.status]).sort(), [['Lakeside', 'live'], ['Riverside', 'waiting']]);
  for (const r of [7, 90, 365]) for (const v of ['overview', 'players', 'downloads']) assert.match(render(await gather(e, r), options(new URL(`https://icant.golf/admin?view=${v}&days=${r}`))), /aria-current="page">\w+</);
});

test('Apple’s summary report: first downloads, downloads again and updates, without in-app purchases', () => {
  const head = ['Provider', 'SKU', 'Title', 'Product Type Identifier', 'Units', 'Apple Identifier', 'Parent Identifier'].join('\t');
  const rows = [['APPLE', 'p', 'Pencil: Golf Scorecard', '1F', '5', '111', ''], ['APPLE', 'p', 'Pencil: Golf Scorecard', '1F', '2', '111', ''], ['APPLE', 'p', 'Pencil: Golf Scorecard', '3F', '1', '111', ''], ['APPLE', 'p', 'Pencil: Golf Scorecard', '7F', '9', '111', ''], ['APPLE', 'x', 'Tip', 'IA1', '1', '999', 'p'], ['APPLE', 'd', 'Dailies', '1', '4', '222', '']];
  assert.deepEqual(readAppleReport([head, ...rows.map(r => r.join('\t'))].join('\n')), [
    { app: '111', name: 'Pencil', installs: 7, redownloads: 1, updates: 9 },
    { app: '222', name: 'Dailies', installs: 4, redownloads: 0, updates: 0 },
  ]);
});

test('Play’s installs overview, in UTF-16 as Google writes it', () => {
  const csv = 'Date,Package Name,Current Device Installs,Installs on active devices,Daily Device Installs,Daily Device Uninstalls,Daily Device Upgrades,Current User Installs,Total User Installs,Daily User Installs,Daily User Uninstalls\n2026-12-01,com.matisseduffield.pencil,10,9,3,1,2,10,12,4,1\n';
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(csv, 'utf16le')]);
  assert.deepEqual(readPlayCsv(bytes), [{ period: '2026-12-01', app: 'com.matisseduffield.pencil', installs: 4, updates: 2, uninstalls: 1, active: 9 }]);
  assert.equal(shortName('com.matisseduffield.ladder'), 'Dailies');
});

test('which reports are asked for: each day of the last 180, and the months before', () => {
  const days = windowDays('2026-12-09');
  assert.equal(days[0], '2026-12-08');
  assert.equal(days.at(-1), '2026-06-12');
  assert.equal(days.length, 180);
  assert.deepEqual(windowMonths('2026-12-09').slice(0, 2), ['2026-10', '2026-09']);
});

test('reading both stores with their keys, each report once', async () => {
  const { refreshStores } = await import('../worker/stores.mjs');
  const { zlibSync } = await import('node:zlib').then(z => ({ zlibSync: z.gzipSync }));
  const pem = async (algo, usages) => {
    const k = await crypto.subtle.generateKey(algo, true, usages);
    return '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(await crypto.subtle.exportKey('pkcs8', k.privateKey)).toString('base64') + '\n-----END PRIVATE KEY-----\n';
  };
  const e = env({
    ASC_ISSUER: 'iss', ASC_KEY_ID: 'kid', ASC_VENDOR: '123', ASC_KEY: await pem({ name: 'ECDSA', namedCurve: 'P-256' }, ['sign']),
    PLAY_BUCKET: 'gs://pubsite_prod_rev_1', PLAY_KEY: JSON.stringify({ client_email: 'sa@x.iam.gserviceaccount.com', private_key: await pem({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, ['sign']) }),
  });
  const asked = [];
  const yesterday = windowDays()[0];
  const tsv = 'Title\tProduct Type Identifier\tUnits\tApple Identifier\tParent Identifier\tCountry Code\nPencil\t1F\t3\t111\t\tAU\n';
  const fetcher = async (u, init = {}) => {
    u = String(u); asked.push(u);
    if (u.startsWith('https://api.appstoreconnect.apple.com/')) {
      assert.match(init.headers.authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
      return new URL(u).searchParams.get('filter[reportDate]') === yesterday ? new Response(zlibSync(tsv)) : new Response('', { status: 404 });
    }
    if (u === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ access_token: 'tok' }));
    if (u.includes('/o?')) return new Response(JSON.stringify({ items: [{ name: 'stats/installs/installs_com.matisseduffield.pencil_202612_overview.csv', updated: 'u1' }, { name: 'stats/installs/installs_com.matisseduffield.pencil_202612_country.csv', updated: 'u1' }] }));
    if (u.includes('country.csv') && u.includes('alt=media')) return new Response('Date,Package Name,Country,Daily User Installs\n' + yesterday + ',com.matisseduffield.pencil,nz,2\n');
    if (u.includes('alt=media')) return new Response('Date,Package Name,Daily User Installs\n' + yesterday + ',com.matisseduffield.pencil,2\n');
    return new Response('', { status: 404 });
  };
  await refreshStores(e, fetcher);
  const rows = e.DB.raw.prepare('SELECT store, name, period, installs FROM store_daily ORDER BY store').all().map(r => ({ ...r }));
  assert.deepEqual(rows, [{ store: 'apple', name: 'Pencil', period: yesterday, installs: 3 }, { store: 'play', name: 'Pencil', period: yesterday, installs: 2 }]);
  assert.equal(asked.filter(u => u.includes('alt=media')).length, 2);
  assert.deepEqual(e.DB.raw.prepare('SELECT store, country, installs FROM store_country ORDER BY store').all().map(r => ({ ...r })), [{ store: 'apple', country: 'AU', installs: 3 }, { store: 'play', country: 'NZ', installs: 2 }]);
  const before = asked.length;
  await refreshStores(e, fetcher);
  assert.equal(asked.filter((u, k) => k >= before && u.includes('alt=media')).length, 0);       // unchanged file, not read again
  assert.equal(asked.filter((u, k) => k >= before && u.includes('reportDate%5D=' + yesterday)).length, 0);
  const d = await gather(e);
  assert.equal(d.stores.total, 5);
  assert.deepEqual(d.stores.apps.map(a => [a.name, a.ios, a.android]), [["Pencil", 3, 2]]);
});

test('Play files without a byte-order mark and with lower-case column names', () => {
  const csv = 'Date,Package name,Daily User Installs,Daily User Uninstalls\n2026-12-02,com.matisseduffield.pencil,3,1\n';
  const le = Buffer.from(csv, 'utf16le');
  assert.deepEqual(readPlayCsv(le).map(r => [r.period, r.installs, r.uninstalls]), [['2026-12-02', 3, 1]]);
  assert.deepEqual(readPlayCsv(Buffer.from(csv)).map(r => r.installs), [3]);
});
