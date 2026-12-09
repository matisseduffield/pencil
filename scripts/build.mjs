// Puts the app together: src/ -> web/. The two phone shells bundle web/ as it is.
//   node scripts/build.mjs
// index.html gets every view from src/views/ as a <template>, and their scoped rules in one <style>.
// app.js is engine.js followed by the files in src/app/ in name order.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = p => path.join(root, 'src', p), web = p => path.join(root, 'web', p);

export function build() {
  let css = '', views = '';
  for (const f of fs.readdirSync(src('views')).filter(f => f.endsWith('.html')).sort()) {
    let body = fs.readFileSync(src('views/' + f), 'utf8');
    body = body.replace(/<style>([\s\S]*?)<\/style>\s*/g, (m, rules) => { css += rules.trim() + '\n'; return ''; });
    views += `<template id="v-${f.replace('.html', '')}">\n${body.trim()}\n</template>\n\n`;
  }
  const js = [fs.readFileSync(src('engine.js'), 'utf8')]
    .concat(fs.readdirSync(src('app')).filter(f => f.endsWith('.js')).sort().map(f => fs.readFileSync(src('app/' + f), 'utf8')))
    .join('\n');
  const lib = fs.readFileSync(src('lib.js'), 'utf8'), sheet = fs.readFileSync(src('app.css'), 'utf8');
  const v = crypto.createHash('sha1').update(views + css + js + lib + sheet).digest('hex').slice(0, 8);
  const page = fs.readFileSync(src('index.html'), 'utf8')
    .replace('/*VIEW-CSS*/', () => css.trim())
    .replace('<!--VIEWS-->', () => views.trim())
    .replaceAll('__V__', v);
  fs.mkdirSync(web(''), { recursive: true });
  fs.writeFileSync(web('index.html'), page);
  fs.writeFileSync(web('app.js'), js);
  fs.writeFileSync(web('lib.js'), lib);
  fs.copyFileSync(src('oops.js'), web('oops.js'));
  fs.writeFileSync(web('app.css'), sheet);
  fs.mkdirSync(web('fonts'), { recursive: true });
  for (const f of fs.readdirSync(src('fonts'))) fs.copyFileSync(src('fonts/' + f), web('fonts/' + f));
  return v;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log('built', build());
