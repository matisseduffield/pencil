// Builds the privacy and terms pages of icant.golf from the policy files, and the site's headers.
//   node scripts/site.mjs
// The policies are written in APPS/play-store/pencil/ (privacy-policy.md, terms.md) in the house format:
// "# Title", a date line, "## Heading", paragraphs, "- " lists, **bold** and [links](url). Anything from a
// "## Unconfirmed" heading to the end of a file is notes for us and is never published.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const policies = path.join(root, '../play-store/pencil');
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function inline(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
      if (!/^(https:\/\/|mailto:|\/|#)/.test(url)) throw new Error('Link not allowed: ' + url);
      return `<a href="${url}">${label}</a>`;
    });
}

export function page(md, file) {
  const cut = md.search(/^## Unconfirmed\s*$/m);
  const lines = (cut >= 0 ? md.slice(0, cut) : md).replace(/\r/g, '').split('\n');
  let title = '', date = '', body = '', list = false, para = [];
  const heads = [];
  const flush = () => { if (para.length) { body += `<p>${inline(para.join(' '))}</p>\n`; para = []; } if (list) { body += '</ul>\n'; list = false; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^### /.test(line) || /^\|/.test(line) || /^\s+- /.test(line)) throw new Error(`${file}: only #, ##, paragraphs and flat lists are allowed: "${line.slice(0, 50)}"`);
    if (line.startsWith('# ')) { title = line.slice(2).trim(); continue; }
    if (!date && title && /^Effective \d/.test(line)) { date = line; continue; }
    if (line.startsWith('## ')) {
      flush();
      const h = line.slice(3).trim();
      heads.push(h);
      body += `<h2 id="${slug(h)}">${inline(h)}</h2>\n`;
    } else if (line.startsWith('- ')) {
      if (para.length) { body += `<p>${inline(para.join(' '))}</p>\n`; para = []; }
      if (!list) { body += '<ul>\n'; list = true; }
      body += `<li>${inline(line.slice(2))}</li>\n`;
    } else if (!line.trim()) flush();
    else { if (list) { body += '</ul>\n'; list = false; } para.push(line.trim()); }
  }
  flush();
  if (!title || !date) throw new Error(file + ': needs a "# Title" and an "Effective ..." line');
  const contents = heads.map(h => `<li><a href="#${slug(h)}">${esc(h)}</a></li>`).join('\n');
  return shell(title + ' · Pencil', `<h1>${esc(title)}</h1>\n<p class="date">${esc(date)}</p>\n<ul class="contents">\n${contents}\n</ul>\n${body}`);
}

function shell(title, inner) {
  return `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#171719">
<title>${esc(title)}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/styles.css?v=2">
</head>
<body>
<main class="wrap doc">
<a class="home" href="/"><img src="/icon.svg" alt="" width="32" height="32">Pencil</a>
${inner}
<footer>
  <span>Pencil is made by Telo One in Adelaide.</span>
  <nav aria-label="More">
    <a href="/privacy/">Privacy</a>
    <a href="/terms/">Terms</a>
    <a href="mailto:support@teloone.au">support@teloone.au</a>
  </nav>
</footer>
</main>
</body>
</html>
`;
}

// No scripts anywhere on the site, so the policy allows none.
const HEADERS = `/*
  Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Strict-Transport-Security: max-age=15552000
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: geolocation=(), camera=(), microphone=(), interest-cohort=()

/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/img/*
  Cache-Control: public, max-age=86400
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = p => path.join(root, 'site', p);
  for (const [md, dir] of [['privacy-policy.md', 'privacy'], ['terms.md', 'terms']]) {
    const src = path.join(policies, md);
    if (!fs.existsSync(src)) { console.log('missing', md, '(page not built)'); continue; }
    fs.mkdirSync(out(dir), { recursive: true });
    fs.writeFileSync(out(dir + '/index.html'), page(fs.readFileSync(src, 'utf8'), md));
    console.log('built', dir);
  }
  fs.writeFileSync(out('404.html'), shell('Not found · Pencil', '<h1>Nothing here</h1>\n<p>That page doesn’t exist. <a href="/">Back to Pencil</a>.</p>'));
  fs.writeFileSync(out('_headers'), HEADERS);
}
