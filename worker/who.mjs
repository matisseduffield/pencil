// Who is asking, for the dashboard's counts (worker/admin.mjs). Pencil has no accounts, and the first week of
// numbers was mostly not players: the stores' test devices open every upload and tap through it, the owner's own
// phones were in there, and so were scripts and crawlers. So every counted request is put in one of four groups:
//   'player'  Pencil itself, on a phone, from an ordinary connection
//   'robot'   Pencil itself, but on a store's test device: a known tester, an emulator, or a connection from a
//             data centre or from Apple's own network (App Review)
//   'owner'   a connection the owner opened the dashboard from in the last 30 days (home wifi, usually)
//   'other'   not Pencil at all: a script, a crawler, a browser
// Only players are in the dashboard's numbers; the rest are counted beside them so it can say what it left out.
// Nothing more is kept about anyone: the group only changes which counter goes up.

// Pencil's pages are served inside the app from these places, and a request from them says so (Origin). The
// app's built-in browser also names itself: "; wv)" on Android, and no "Safari/" at the end on iPhone.
const APP_ORIGINS = [/^https:\/\/appassets\.androidplatform\.net$/, /^app:\/\//];
export function fromApp(request) {
  const origin = request.headers.get('origin') || '', ua = request.headers.get('user-agent') || '';
  if (APP_ORIGINS.some(o => o.test(origin))) return true;
  if (/; wv\)/.test(ua)) return true;
  return /\((iPhone|iPad|iPod|Macintosh);/.test(ua) && /AppleWebKit\//.test(ua) && !/Safari\/|Chrome\/|compatible;/.test(ua);
}

// A test device, by what it says it is:
// - "OnePlus8Pro Build/QKR1.191246.002" with a 2021 browser: one tester that opened Pencil every day of its first
//   week from four countries, and sent most of that week's scans and made-up courses ("ztsymr", "Test Course").
//   It arrives with each Google Play upload.
// - an Android emulator.
const TESTER = /OnePlus8Pro Build\/QKR1\.191246\.002|sdk_gphone|Android SDK built for|Emulator|generic_x86|HeadlessChrome/;
// And by where it is: no phone in someone's hand is in a cloud data centre, and Apple's own network is App Review.
// (VPN services and Cloudflare WARP are not here: a player may well use one.)
const TEST_NETWORKS = new Set([
  16509, 14618, 8987,             // Amazon Web Services
  8075, 8068,                     // Microsoft Azure
  15169, 396982, 19527,           // Google (Play's test devices, Firebase Test Lab)
  714, 6185,                      // Apple (App Review)
  14061, 24940, 16276, 63949, 20473, 31898, 51167, 12876, // DigitalOcean, Hetzner, OVH, Akamai/Linode, Vultr, Oracle, Contabo, Scaleway
  45102, 132203, 37963,           // Alibaba, Tencent
]);
export function testDevice(request) {
  return TESTER.test(request.headers.get('user-agent') || '') || !!(request.cf && TEST_NETWORKS.has(Number(request.cf.asn)));
}

// The owner's connections: a scrambled code for each one the dashboard was opened from (an IPv4 address, or an
// IPv6 home network), in `meta` as 'owner:<code>' with the day it was last seen. Read at most every five minutes.
const OWNER_DAYS = 30, FRESH = 5 * 60e3;
let OWNERS = null;
const today = () => new Date().toISOString().slice(0, 10);
async function ownerCode(salt, ip) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|owner|' + ip));
  return Array.from(new Uint8Array(hash).slice(0, 8), b => b.toString(16).padStart(2, '0')).join('');
}
async function owners(env) {
  if (OWNERS && OWNERS.db === env.DB && Date.now() - OWNERS.at < FRESH) return OWNERS.seen;
  const rows = (await env.DB.prepare("SELECT k, v FROM meta WHERE k LIKE 'owner:%'").all()).results;
  OWNERS = { db: env.DB, at: Date.now(), seen: new Map(rows.map(r => [r.k.slice(6), r.v])) };
  return OWNERS.seen;
}
// Called when the owner (already let in) opens the dashboard: this connection is theirs. One write a day at most.
export async function ownerIsHere(env, salt, ip) {
  const code = await ownerCode(salt, ip), seen = await owners(env);
  if (seen.get(code) === today()) return;
  await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind('owner:' + code, today()).run();
  await env.DB.prepare("DELETE FROM meta WHERE k LIKE 'owner:%' AND v < ?").bind(new Date(Date.now() - OWNER_DAYS * 86400000).toISOString().slice(0, 10)).run();
  OWNERS = null;
}

// The group a request belongs to. `salt` and `ip` are the caller's, as worker.mjs already has them (the IPv6
// address cut to its home network).
export async function groupOf(env, request, salt, ip) {
  try {
    const seen = await owners(env);
    if (seen.size && seen.has(await ownerCode(salt, ip))) return 'owner';
  } catch (e) { /* the counts matter less than the answer */ }
  if (!fromApp(request)) return 'other';
  return testDevice(request) ? 'robot' : 'player';
}
// The counter's name for a kind of request ('search', 'scan', 'add') from a group: a player's is the kind itself.
export const counterOf = (kind, group) => (group === 'player' ? kind : kind + '-' + group);
export const GROUPS = ['player', 'robot', 'owner', 'other'];

// ---- shared with worker.mjs ----

// The random secret mixed into every scrambled address (one row in `meta`, made the first time it is needed).
// Kept in memory once read: it never changes, and every request needs it (one row read less a request).
let SALT = null;
export async function saltOf(env) {
  if (SALT && SALT.db === env.DB) return SALT.v;
  let row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'salt'").first();
  if (!row) {
    const v = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
    await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('salt', ?)").bind(v).run();
    row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'salt'").first();
  }
  SALT = { db: env.DB, v: row.v };
  return row.v;
}
// An IPv6 home or phone has a whole /64 network of addresses, so those are counted as one caller:
// the address is written out in full (the "::" shorthand expanded) and its first four groups kept.
export function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::'), h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : h.concat(Array(Math.max(0, 8 - h.length - t.length)).fill('0'), t);
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '').toLowerCase()).join(':');
}
