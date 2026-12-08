// Downloads OpenGolfAPI's US course list and course details (ODbL 1.0, built on OpenStreetMap), slowly and
// within its free daily allowance: one list per state, then details 100 courses at a time. Run by
// .github/workflows/course-fetch.yml, which saves the answer; scripts/oga.mjs turns it into cards.
//   node scripts/oga-fetch.mjs .cache/oga-US.json
import fs from 'node:fs';

const BASES = ['https://api.opengolfapi.org/api/v1', 'https://api.opengolfapi.org/v1'];
const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const out = process.argv[2] || '.cache/oga-US.json';
const wait = ms => new Promise(r => setTimeout(r, ms));
let base = null, asked = 0;

async function get(p) {
  for (let attempt = 0; attempt < 4; attempt++) {
    for (const b of base ? [base] : BASES) {
      asked++;
      const r = await fetch(b + p, { headers: { 'user-agent': 'pencil-course-import/1.0 (icant.golf)', accept: 'application/json' } }).catch(e => ({ ok: false, status: String(e) }));
      await wait(1200);
      if (r.ok) { base = b; return r.json(); }
      if (r.status === 404 && !base) continue;
      if (r.status === 404) return null;
      console.error(p, r.status);
    }
    await wait(15000 * (attempt + 1));
  }
  throw new Error('no answer for ' + p);
}

const list = x => (Array.isArray(x) ? x : x && (x.courses || x.data || x.results || x.items)) || [];
const ids = new Map();
for (const st of STATES) {
  for (let offset = 0; ; ) {
    const page = await get(`/courses/state/${st}?limit=500&offset=${offset}`);
    const got = list(page);
    for (const c of got) ids.set(String(c.id), c);
    offset += got.length;
    const total = page && page.total;
    if (!got.length || (total != null ? offset >= total : got.length < 500)) break;
  }
  console.error(st, ids.size, 'asked', asked);
}
const details = {};
const all = [...ids.keys()];
for (let i = 0; i < all.length; i += 100) {
  const page = await get('/courses/bulk?ids=' + all.slice(i, i + 100).join(','));
  for (const c of list(page)) details[String(c.id)] = c;
  if (i % 2000 === 0) console.error('details', Object.keys(details).length, 'asked', asked);
}
// A few courses' separate tee and hole answers, to see whether they hold more than the details do.
const samples = {};
for (const id of all.filter((_, i) => i % Math.ceil(all.length / 5) === 0)) {
  samples[id] = { tees: await get(`/courses/${id}/tees`), holes: await get(`/courses/${id}/holes`), one: await get(`/courses/${id}`) };
}
fs.mkdirSync(out.replace(/[^/]+$/, '') || '.', { recursive: true });
fs.writeFileSync(out, JSON.stringify({ base, fetched: new Date().toISOString(), lists: [...ids.values()], details, samples }));
console.error('done', ids.size, 'courses', Object.keys(details).length, 'details', asked, 'requests');
