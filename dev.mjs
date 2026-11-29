// Pencil on this computer: rebuilds web/ from src/ on every page load and serves it, with the real
// server code answering /api/ from a throwaway database.
//   node dev.mjs [port]      then http://localhost:5198
// Add ?demo to the address once to fill the app with made-up rounds (it replaces what is saved).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './scripts/build.mjs';
import worker from './worker/worker.mjs';
import { memoryDb, seed, DEMO_COURSES } from './scripts/d1.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2]) || 5198;
// The real server code over a throwaway database with a few made-up courses. Card scanning answers "off"
// here unless ANTHROPIC_API_KEY is set in this terminal.
const env = { DB: memoryDb(), ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY };
// With no key in this terminal, a stand-in "reads" every photo as the same made-up card, with two slips in
// it for the checks to catch, so the scan screens can be tried without spending anything.
if (!env.ANTHROPIC_API_KEY) {
  const blue = [371, 348, 162, 489, 402, 355, 158, 377, 512, 365, 171, 498, 384, 341, 149, 396, 362, 521];
  const card = {
    is_scorecard: true, name: 'Pinecrest Golf Club', holes: 18, units: 'metres', unsure: ['White 6'],
    par: [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5], par_totals: [36, 36],
    stroke_index: [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 12, 4, 10, 14],
    tees: [['Blue', 'blue', 1, 71.2, 128], ['White', 'white', 0.935, 69.4, 123], ['Red', 'red', 0.82, 66.8, 116]].map(t => ({
      name: t[0], colour: t[1], lengths: blue.map(v => Math.round(v * t[2])), totals: [0, 0], rating: t[3], slope: t[4] })),
  };
  env.CLAUDE = { messages: { create: async () => { await new Promise(r => setTimeout(r, 1500)); return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(card) }], usage: { input_tokens: 0, output_tokens: 0 } }; } } };
}
seed(env.DB, DEMO_COURSES);

// /frame?...&then=scan#/scan: once the scan screen is up, hand it a blank picture, so a screenshot shows the check screen.
const SCAN_THEN = `<script>(async () => {
  const f = document.getElementById('f'), sleep = ms => new Promise(r => setTimeout(r, ms));
  const wait = async test => { for (let i = 0; i < 100 && !test(); i++) { await fetch('/api/courses?q=waiting'); await sleep(80); } };
  await wait(() => f.contentDocument && f.contentDocument.querySelector('.v-Scan input[type=file]'));
  const w = f.contentWindow, d = f.contentDocument, cv = d.createElement('canvas'); cv.width = 800; cv.height = 500;
  const g = cv.getContext('2d'); g.fillStyle = '#d8d4c8'; g.fillRect(0, 0, 800, 500);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png')), dt = new w.DataTransfer(), input = d.querySelector('.v-Scan input[type=file]');
  dt.items.add(new w.File([blob], 'card.png', { type: 'image/png' }));
  input.files = dt.files; input.dispatchEvent(new w.Event('input', { bubbles: true }));
  await wait(() => w.location.hash === '#/scan/check');
})()</script>`;

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname.startsWith('/api/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const out = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
    return;
  }
  // Used by scripts/boards.mjs: /snapall walks the app's screens and posts each one's markup to /snap.
  if (url.pathname === '/snap' && req.method === 'POST') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    fs.mkdirSync(path.join(here, 'design/snap'), { recursive: true });
    fs.writeFileSync(path.join(here, 'design/snap', path.basename(url.searchParams.get('name')) + '.json'), Buffer.concat(chunks));
    res.writeHead(204); res.end();
    return;
  }
  if (url.pathname === '/snapall') {
    res.writeHead(200, { 'content-type': TYPES.html });
    res.end('<!doctype html><title>working</title><body style="margin:0;background:#000"><script src="/snapall.js"></script>');
    return;
  }
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  try {
    // A phone-sized window on a wider page, for screenshots: /frame?demo=all#/rounds
    if (file === '/frame') {
      res.writeHead(200, { 'content-type': TYPES.html });
      // fw and fh give another phone size, for example /frame?fw=360&fh=640&demo=all#/round
      const fw = Number(url.searchParams.get('fw')) || 390, fh = Number(url.searchParams.get('fh')) || 844;
      res.end(`<!doctype html><body style="margin:0;background:#000"><iframe id="f" width="${fw}" height="${fh}" style="border:0;display:block"></iframe><script>document.getElementById('f').src='/'+location.search+location.hash</script>${url.searchParams.get('then') === 'scan' ? SCAN_THEN : ''}`);
      return;
    }
    if (file === '/index.html') build();
    const full = file === '/demo.js' || file === '/snapall.js' ? path.join(here, 'scripts', file.slice(1)) : path.join(here, 'web', path.normalize(file));
    if (!full.startsWith(here)) throw new Error('outside');
    let body = fs.readFileSync(full);
    // ?app pretends to be the phone app around the page: it records what the page asks of it in pencilApp.sent.
    if (file === '/index.html' && url.searchParams.has('app')) {
      body = Buffer.from(body.toString().replace('<script src="lib.js', `<script>window.pencilApp = { sent: [], postMessage(m) { const msg = JSON.parse(m); this.sent.push(msg); if (msg.type === 'hello') setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify({ type: 'info', version: '9.9.9', location: false }) }), 0); } };document.documentElement.style.setProperty('--sat', '32px');document.documentElement.style.setProperty('--sab', '24px');</script>
<script src="lib.js`));
    }
    if (file === '/index.html' && url.searchParams.has('demo')) {
      body = Buffer.from(body.toString().replace('</body>', '<script src="demo.js"></script>\n</body>'));
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(full).slice(1)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 500, { 'content-type': 'text/plain' });
    res.end(e.code === 'ENOENT' ? 'Not found' : String(e.stack || e));
  }
}).listen(port, () => console.log(`Pencil at http://localhost:${port}`));
