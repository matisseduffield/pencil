// Builds the privacy, terms and not-found pages of icant.golf, and the site's headers.
//   node scripts/site.mjs
// The policies are written in APPS/play-store/pencil/ (privacy-policy.md, terms.md, delete-account.md) in the house format:
// "# Title", a date line, "## Heading", paragraphs, "- " lists, **bold** and [links](url). Anything from a
// "## Unconfirmed" heading to the end of a file is notes for us and is never published.
// This script only lays the words out. It never changes them, with one exception: a "**Name**" line followed
// by a list of "Label: text" lines is set as a small table, where the label's colon is not shown.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const policies = path.join(root, '../play-store/pencil');
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// The stylesheet's address carries a number so a changed sheet is fetched afresh. The home page (site/index.html,
// written by hand) has a sheet of its own, site/home.css, numbered the same way.
const SHEET = '/styles.css?v=7';

function inline(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
      if (!/^(https:\/\/|mailto:|\/|#)/.test(url)) throw new Error('Link not allowed: ' + url);
      return `<a href="${url}">${label}</a>`;
    });
}

// "What: the name you type" in a list under a bold name: one line of that name's table.
const LABEL = /^([A-Z][A-Za-z’' ]{1,40}): (.+)$/;

export function page(md, file, here) {
  const cut = md.search(/^## Unconfirmed\s*$/m);
  const lines = (cut >= 0 ? md.slice(0, cut) : md).replace(/\r/g, '').split('\n');
  let title = '', date = '', para = [], list = null;
  const blocks = [];
  const endPara = () => { if (para.length) { blocks.push({ t: 'p', text: para.join(' ') }); para = []; } };
  const endList = () => { if (list) { blocks.push({ t: 'ul', items: list }); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^### /.test(line) || /^\|/.test(line) || /^\s+- /.test(line)) throw new Error(`${file}: only #, ##, paragraphs and flat lists are allowed: "${line.slice(0, 50)}"`);
    if (line.startsWith('# ')) { title = line.slice(2).trim(); continue; }
    if (!date && title && /^Effective \d/.test(line)) { date = line; continue; }
    if (line.startsWith('## ')) { endPara(); endList(); blocks.push({ t: 'h2', text: line.slice(3).trim() }); }
    else if (line.startsWith('- ')) { endPara(); (list = list || []).push(line.slice(2)); }
    else if (!line.trim()) { endPara(); endList(); }
    else { endList(); para.push(line.trim()); }
  }
  endPara(); endList();
  if (!title || !date) throw new Error(file + ': needs a "# Title" and an "Effective ..." line');

  // What comes before the first heading introduces the page; each heading after it opens a numbered section.
  const heads = [];
  let lead = '', body = '', open = false;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], next = blocks[i + 1];
    if (b.t === 'h2') {
      if (open) body += '</section>\n';
      heads.push(b.text);
      body += `<section id="${slug(b.text)}">\n<h2>${inline(b.text)}</h2>\n`;
      open = true;
      continue;
    }
    const name = b.t === 'p' && /^\*\*([^*]+)\*\*$/.exec(b.text);
    let html;
    if (name && next && next.t === 'ul' && next.items.every(x => LABEL.test(x))) {
      const rows = next.items.map(x => { const m = LABEL.exec(x); return `<div class="row"><dt>${inline(m[1])}</dt><dd>${inline(m[2])}</dd></div>`; });
      html = `<div class="item">\n<h3>${inline(name[1])}</h3>\n<dl>\n${rows.join('\n')}\n</dl>\n</div>\n`;
      i++;
    } else if (b.t === 'p') html = `<p${open ? '' : ' class="lead"'}>${inline(b.text)}</p>\n`;
    else html = `<ul>\n${b.items.map(x => `<li>${inline(x)}</li>`).join('\n')}\n</ul>\n`;
    if (open) body += html; else lead += html;
  }
  if (open) body += '</section>\n';

  const contents = `<ol>\n${heads.map(h => `<li><a href="#${slug(h)}">${esc(h)}</a></li>`).join('\n')}\n</ol>`;
  const nav = [['privacy', 'Privacy'], ['terms', 'Terms']].map(([dir, label]) => `<a href="/${dir}/"${dir === here ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `${head(title + ' · Pencil')}
<body>
<header class="wrap top">
  <a class="home" href="/"><img src="/icon.svg" alt="" width="32" height="32">Pencil</a>
  <nav aria-label="Policies">${nav}</nav>
</header>
<main class="wrap doc" id="top">
<h1>${esc(title)}</h1>
<div class="intro">
${dates(date)}
<div class="leads">
${lead}</div>
</div>
${STRIP}
<details class="toc" id="contents">
<summary>Contents</summary>
${contents}
</details>
<div class="cols">
<nav class="side" aria-label="Contents">
${contents}
</nav>
<div class="text">
${body}</div>
</div>
<a class="jump" href="#contents">Contents</a>
${FOOTER}
</main>
</body>
</html>
`;
}

// "Effective 29 November 2026. Last updated 30 November 2026." set as two dated lines beside the introduction.
function dates(line) {
  const parts = line.split('. ').map(s => /^(Effective|Last updated) (\d.+?)\.?$/.exec(s.trim()));
  if (parts.some(m => !m)) return `<p class="date">${esc(line)}</p>`;
  return `<dl class="dates">\n${parts.map(m => `<div><dt>${m[1]}</dt><dd>${esc(m[2])}</dd></div>`).join('\n')}\n</dl>`;
}

// The strip of eighteen holes from the home page, between the top of a page and its sections.
const STRIP = `<ol class="strip" aria-hidden="true">
  <li class="p"></li><li class="g"></li><li class="p"></li><li class="p"></li><li class="b"></li><li class="g"></li>
  <li class="p"></li><li class="p"></li><li class="d"></li><li class="g"></li><li class="p"></li><li class="p"></li>
  <li class="g"></li><li class="p"></li><li class="b"></li><li class="p"></li><li class="g"></li><li class="p"></li>
</ol>`;

const head = title => `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0E1412">
<title>${esc(title)}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/hanken-grotesk-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/source-serif-4-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${SHEET}">
</head>`;

const FOOTER = `<footer>
  <span>Pencil is made by Telo One in Adelaide.</span>
  <nav aria-label="More">
    <a href="/privacy/">Privacy</a>
    <a href="/terms/">Terms</a>
    <a href="mailto:support@teloone.au">support@teloone.au</a>
  </nav>
</footer>`;

// The page for an address that leads nowhere, set like the top of the app's scoring screen: a big number
// with three lines beside it.
const NOT_FOUND = `${head('Not found · Pencil')}
<body class="full">
<header class="wrap top">
  <a class="home" href="/"><img src="/icon.svg" alt="" width="32" height="32">Pencil</a>
</header>
<main class="wrap lost">
  <div class="hole">
    <p class="num" aria-hidden="true">404</p>
    <div class="lines">
      <h1>Out of bounds</h1>
      <p>That page doesn’t exist.</p>
      <a class="next" href="/">Back to Pencil</a>
    </div>
  </div>
</main>
<div class="wrap">
${FOOTER}
</div>
</body>
</html>
`;

// No scripts anywhere on the site, so the policy allows none. Styles come from the stylesheet only: a style
// written on an element itself would be refused.
// "no-transform" tells Cloudflare to serve each page exactly as it is. Without it Cloudflare adds its own
// analytics script to every page (the policy above refuses to run it, but it should not be there at all).
// It also stops Cloudflare compressing what it serves, so it is kept off the stylesheets, where nothing is added
// anyway. If Web Analytics is ever switched off for icant.golf in Cloudflare, "no-transform" can go and the
// pages will be compressed again.
const HEADERS = `/*
  Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Strict-Transport-Security: max-age=15552000
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: geolocation=(), camera=(), microphone=(), interest-cohort=()
  Cache-Control: public, max-age=0, must-revalidate, no-transform

/styles.css
  ! Cache-Control
  Cache-Control: public, max-age=0, must-revalidate
/home.css
  ! Cache-Control
  Cache-Control: public, max-age=0, must-revalidate
/fonts/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
/img/*
  ! Cache-Control
  Cache-Control: public, max-age=86400
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = p => path.join(root, 'site', p);
  for (const [md, dir] of [['privacy-policy.md', 'privacy'], ['terms.md', 'terms'], ['delete-account.md', 'delete-account']]) {
    const src = path.join(policies, md);
    if (!fs.existsSync(src)) { console.log('missing', md, '(page not built)'); continue; }
    fs.mkdirSync(out(dir), { recursive: true });
    const html = page(fs.readFileSync(src, 'utf8'), md, dir);
    fs.writeFileSync(out(dir + '/index.html'), html);
    console.log('built', dir, (html.match(/<section /g) || []).length, 'sections,', (html.match(/class="item"/g) || []).length, 'tables');
  }
  fs.writeFileSync(out('404.html'), NOT_FOUND);
  fs.writeFileSync(out('_headers'), HEADERS);
}
