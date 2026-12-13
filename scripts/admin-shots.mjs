// Pictures of the owner's dashboard (worker/admin.mjs) with made-up numbers, for checking it by eye.
//   node scripts/admin-shots.mjs [out folder]    (uses Playwright's Chromium)
// Nothing here touches the network or the real library.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import worker from '../worker/worker.mjs';
import { memoryDb, seed, DEMO_COURSES } from './d1.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] || path.join(here, '../design/admin'));
const env = { DB: memoryDb(), ADMIN_OPEN: 'local', SORTED_FROM: '2000-01-01', ASC_ISSUER: 'x', ASC_KEY_ID: 'x', ASC_KEY: 'x', ASC_VENDOR: 'x', PLAY_KEY: '{}', PLAY_BUCKET: 'x' };
seed(env.DB, DEMO_COURSES);
const db = env.DB.raw, day = k => new Date(Date.now() + k * 86400000).toISOString().slice(0, 10);
// Made-up history: phones a day, a few courses and corrections, and downloads for four apps.
let r = 7;
const rand = () => ((r = (r * 16807) % 2147483647) / 2147483647);
for (let k = -400; k < 0; k++) {
  const weekend = [0, 6].includes(new Date(day(k)).getUTCDay());
  const phones = Math.max(0, Math.round(3 + Math.max(0, 300 + k) * 0.14 + rand() * 7 + (weekend ? 14 : new Date(day(k)).getUTCDay() === 3 ? 5 : 0)));
  if (k < -300) continue;
  db.prepare('INSERT INTO daily VALUES (?, ?, ?, ?)').run(day(k), 'search', phones, phones * 4);
  db.prepare('INSERT INTO daily VALUES (?, ?, ?, ?)').run(day(k), 'scan', Math.round(rand() * 4), Math.round(rand() * 6));
  if (rand() < 0.3) db.prepare('INSERT INTO daily VALUES (?, ?, ?, ?)').run(day(k), 'add', 1, 1 + Math.round(rand() * 2));
  // And who was left out (worker/who.mjs): a store's test devices in bursts around an upload, the owner most days, a few scripts.
  const upload = (k + 400) % 9 < 2, robots = Math.round((upload ? 14 : 2) + rand() * (upload ? 12 : 4));
  db.prepare('INSERT INTO daily VALUES (?, ?, ?, ?)').run(day(k), 'search-robot', robots, robots * 4);
  if (rand() < 0.8) db.prepare('INSERT INTO daily VALUES (?, ?, ?, ?)').run(day(k), 'search-owner', 1 + Math.round(rand()), 6);
  if (rand() < 0.5) db.prepare('INSERT INTO daily VALUES (?, ?, ?, ?)').run(day(k), 'search-other', 1 + Math.round(rand() * 3), 5);
  for (const [store, name, app, base] of [['apple', 'Pencil', '1', 6], ['play', 'Pencil', 'com.matisseduffield.pencil', 4], ['apple', 'Dailies', '2', 9], ['play', 'Dailies', 'com.matisseduffield.ladder', 7], ['apple', 'Muster', '3', 3], ['play', 'Muster', 'com.matisseduffield.muster', 2], ['apple', 'Nudge', '4', 1]]) {
    if (k > -3) continue;                        // the stores run a couple of days behind
    const v = Math.round(base * (0.5 + rand() * 1.2) * (1 + (k + 182) / 400) + (k > -12 ? base * 0.6 : 0));
    db.prepare('INSERT INTO store_daily (store, app, name, period, installs, uninstalls, active) VALUES (?, ?, ?, ?, ?, ?, ?)').run(store, app, name, day(k), v, store === 'play' ? Math.round(v * 0.2 * rand()) : 0, store === 'play' ? 40 + base * 9 : null);
    for (const [cc, w] of [['AU', 0.62], ['NZ', 0.14], ['GB', 0.08], ['US', 0.07], ['IE', 0.03], ['ZA', 0.03]]) {
      const c = Math.round(v * w * (0.6 + rand() * 0.8));
      if (c) db.prepare('INSERT INTO store_country (store, app, name, country, period, installs) VALUES (?, ?, ?, ?, ?, ?)').run(store, app, name, cc, day(k), c);
    }
  }
}
for (const [store, name, app, n] of [['apple', 'Nudge', '4', 210], ['apple', 'Muster', '3', 64]]) db.prepare('INSERT INTO store_daily (store, app, name, period, installs) VALUES (?, ?, ?, ?, ?)').run(store, app, name, '2026-09', n);
// The real library's positions, if a copy is given (lat, lng, cc, status, src, holes, card_src): open data.
if (process.env.COURSES_FIXTURE) {
  const put = db.prepare("INSERT INTO courses (id, name, name_lc, holes, lat, lng, data, status, src, created, cc, card_src) VALUES (?, 'x', 'x', ?, ?, ?, '{}', ?, ?, '2026-11-29', ?, ?)");
  JSON.parse(fs.readFileSync(process.env.COURSES_FIXTURE, 'utf8')).forEach((c, i) => put.run('fx' + i, c[5], c[0], c[1], c[3], c[4], c[2], c[6]));
  // A few made-up player courses among them, to show how they look.
  for (const [lat, lng] of [[-34.93, 138.6], [-37.81, 144.96], [-33.87, 151.2], [-27.47, 153.02], [-31.95, 115.86], [-36.85, 174.76], [-42.88, 147.32], [-35.02, 138.52], [-34.75, 138.66]]) {
    put.run('pl' + lat, 18, lat + (rand() - 0.5) * 0.4, lng + (rand() - 0.5) * 0.4, 'ok', 'osm+user', 'AU', 'user');
  }
}
db.prepare("INSERT INTO limits VALUES ('search:aa', ?, 3), ('search:bb', ?, 2), ('search:cc', ?, 6)").run(day(0), day(0), day(0));
db.prepare("INSERT INTO store_seen VALUES ('apple:ok', ?), ('play:ok', ?)").run(new Date(Date.now() - 3 * 3600e3).toISOString(), new Date(Date.now() - 3 * 3600e3).toISOString());
const C = (id, name, status, src, created, place, who) => db.prepare("INSERT INTO courses (id, name, name_lc, holes, data, status, src, created, place, cc, who, card_src, card_at) VALUES (?, ?, ?, 18, '{}', ?, ?, ?, ?, 'AU', ?, ?, ?)").run(id, name, name.toLowerCase(), status, src, created, place, who, src, created);
C('pv00000000000001', 'Pine Valley', 'new', 'user', day(-1), 'Bendigo', 'a91c7e22b0');
C('ws00000000000002', 'Woodlands Golf Club', 'ok', 'scan', day(-2), 'Mordialloc', null);
C('cc00000000000003', 'Coral Coast Links', 'new', 'scan', day(-4), 'Bargara', '4f02bb13aa');
C('tt00000000000004', 'Test Course', 'no', 'user', day(-6), null, null);
db.prepare("INSERT INTO fixes (id, course, data, created, who, proof) VALUES ('f1', 'riverside0000000', '{}', ?, '7d31aa0c11', 1), ('f2', 'lakeside00000000', '{}', ?, 'c0ffee1234', 0)").run(day(0), day(-3));
db.prepare("UPDATE courses SET src = 'osm+user', card_src = 'scan', card_at = ? WHERE id = 'highfield0000000'").run(day(-2));
// What the AI first look said (worker/vet.mjs).
db.prepare("INSERT INTO vetting (kind, id, verdict, reason, at, acted, data) VALUES ('course', 'pv00000000000001', 'unsure', 'Real name, but every hole par 4', ?, NULL, NULL), ('fix', 'f2', 'real', 'Believable change to one hole', ?, NULL, NULL)").run(day(0), day(0));
C('ms00000000000009', 'msrybm', 'no', 'user', day(-2), null, null);
db.prepare("INSERT INTO vetting (kind, id, verdict, reason, at, acted, data) VALUES ('course', 'ms00000000000009', 'junk', 'Random letters, default pars', ?, 'rejected', NULL)").run(day(0));
db.prepare("INSERT INTO history (course, at, name, holes, data, status, src) VALUES ('ws00000000000002', ?, 'Woodlands Golf Club', 18, '{}', 'new', 'scan')").run(day(-2) + ' 06:41:10');

// More made-up player courses, so the lists have pages.
const NAMES = ['Bayside Links', 'Kooralbyn Valley', 'Red Gum Park', 'Shoal Bay', 'Wattle Creek', 'Mount Lofty', 'Saltwater Dunes', 'Blackwood Hills', 'Port Willunga', 'Echo Point', 'Riverbend North', 'Granite Island', 'Ironbark', 'Silverwater', 'Tea Tree Gully', 'Two Wells', 'Kangaroo Flat', 'Seacliff', 'Barossa Vines', 'Coorong Links'];
NAMES.forEach((name, i) => {
  const st = i % 5 === 0 ? 'new' : i % 7 === 3 ? 'no' : 'ok';
  db.prepare("INSERT INTO courses (id, name, name_lc, holes, data, status, src, created, place, cc, who, card_src, card_at) VALUES (?, ?, ?, 18, '{}', ?, ?, ?, ?, 'AU', ?, ?, ?)")
    .run('dm' + String(i).padStart(14, '0'), name, name.toLowerCase(), st, i % 3 ? 'user' : 'scan', day(-8 - i * 2), ['Adelaide', 'Gold Coast', 'Hobart', 'Perth', 'Geelong'][i % 5], st === 'new' ? 'ab' + i + 'cd9911' : null, i % 3 ? 'user' : 'scan', day(-8 - i * 2));
});

const TYPES = { woff2: 'font/woff2', svg: 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = req.method === 'POST' ? Buffer.concat(chunks) : undefined;
    const o = await worker.fetch(new Request('http://' + req.headers.host + url.pathname + url.search, { method: req.method, headers: { origin: req.headers.origin || '', 'content-type': req.headers['content-type'] || '' }, body, redirect: 'manual' }), env);
    res.writeHead(o.status, Object.fromEntries(o.headers)); res.end(Buffer.from(await o.arrayBuffer())); return;
  }
  const f = path.join(here, '../site', path.normalize(url.pathname));
  if (!f.startsWith(path.join(here, '../site')) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
}).listen(Number(process.env.SERVE) || 0);
const port = server.address().port;
// SERVE=5300 keeps the made-up dashboard running at http://localhost:5300/admin instead of taking pictures.
if (process.env.SERVE) { console.log('http://localhost:' + port + '/admin'); await new Promise(() => {}); }
// Playwright from this folder if it is installed here, otherwise the one installed for everyone.
const req = createRequire(import.meta.url);
let pw;
try { pw = req('playwright'); } catch (e) { pw = req(path.join(execSync('npm root -g').toString().trim(), 'playwright')); }
const { chromium } = pw;
const browser = await chromium.launch();
fs.mkdirSync(out, { recursive: true });
const VIEWS = [['overview', ''], ['players', '?view=players'], ['courses', '?view=courses'], ['downloads', '?view=downloads']];
// Every page, on a computer and on a phone, in the dark and in the light.
const SIZES = [['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }], ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }]];
for (const [view, q] of VIEWS) for (const [size, opts] of SIZES) for (const scheme of ['dark', 'light']) {
  const name = size + '-' + scheme;
  const page = await browser.newPage({ ...opts, colorScheme: scheme });
  await page.goto(`http://localhost:${port}/admin${q}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1600);                      // the charts draw themselves in
  // The library map fills in when it comes into view: bring it there, wait, and go back to the top.
  if (await page.$('.world')) { await page.evaluate(() => document.querySelector('.world').scrollIntoView({ block: 'center' })); await page.waitForTimeout(1500); await page.evaluate(() => scrollTo(0, 0)); }
  // A whole-page picture: the dock sits at the bottom of the page rather than of the window.
  // (and with the arriving animations switched off, so squares still waiting below the fold are in the picture)
  await page.addStyleTag({ content: 'html.pin { position: relative; } html.pin .dock { position: absolute; } *, *::before, *::after { animation: none !important; }' });
  await page.evaluate(() => document.documentElement.classList.add('pin'));
  await page.screenshot({ path: path.join(out, view + '-' + name + '.png'), fullPage: true });
  await page.evaluate(() => document.documentElement.classList.toggle('pin', false));
  if (view === 'overview' && name === 'desktop-dark') {
    // The dock as the pointer passes over it.
    const box = await (await page.$$('.dock .di'))[1].boundingBox();
    await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2);
    await page.waitForTimeout(700);
    const b = await (await page.$('.dock-bar')).boundingBox();
    await page.screenshot({ path: path.join(out, 'dock-hover.png'), clip: { x: b.x - 70, y: b.y - 80, width: b.width + 140, height: b.height + 100 } });
  }
  await page.close();
}
await browser.close();
server.close();
console.log('saved to', out);
