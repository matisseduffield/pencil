// Makes worker/letters.mjs: how often each letter follows each other letter in the names of the courses in the
// library (worker/seed/*.sql), so that a name of random letters can be told from a real one (worker/vet.mjs).
//   node scripts/letters.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import L from '../src/lib.js';

const here = path.dirname(fileURLToPath(import.meta.url)), seeds = path.join(here, '../worker/seed');
const A = 'abcdefghijklmnopqrstuvwxyz', DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const at = ch => (ch === '^' ? 26 : A.indexOf(ch));
// Each different word counts once ("golf" is in most names). 26 is the start or the end of a word.
const words = new Set();
for (const f of fs.readdirSync(seeds).sort()) {
  for (const m of fs.readFileSync(path.join(seeds, f), 'utf8').matchAll(/^INSERT INTO incoming VALUES \('[^']*', '((?:[^']|'')*)', /gm)) {
    for (const w of L.searchKey(m[1].replace(/''/g, "'")).split(' ')) if (/^[a-z]+$/.test(w)) words.add(w);
  }
}
const n = Array.from({ length: 27 }, () => Array(27).fill(0.5));
for (const w of words) { const s = '^' + w + '^'; for (let i = 0; i + 1 < s.length; i++) n[at(s[i])][at(s[i + 1])]++; }
// One character a pair: how surprising the second letter is after the first, in thirds of a bit (0 to 35).
const table = n.map(row => { const t = row.reduce((a, b) => a + b, 0); return row.map(v => DIGITS[Math.min(35, Math.round(-Math.log2(v / t) * 3))]).join(''); });
fs.writeFileSync(path.join(here, '../worker/letters.mjs'), `// Made by scripts/letters.mjs from the ${words.size} different words in the library's course names: do not edit.
// A row for each first letter (a to z, then the start of a word), a character for each next letter (a to z, then
// the end of a word): how surprising that pair is, in thirds of a bit, as a digit of base 36.
export const PAIRS = [
${table.map(r => `  '${r}',`).join('\n')}
];
`);
console.log(words.size + ' words');
