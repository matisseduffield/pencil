// An AI first look at what players send (the owner asked for it on 10 December 2026): every course that waits
// to go live and every correction to a card is shown once to Claude Haiku, which says whether it is junk (a test,
// random letters, nonsense numbers), a real course or card, or that it cannot tell.
// - Junk is turned down at once: a new course is set to 'no', a correction is taken out of `fixes` (a copy is
//   kept in `vetting`, so the owner can put it back from the dashboard).
// - Real goes live, but only when the arithmetic checks find nothing (doubts() in rules.mjs), the name is not
//   rude, a new course has telling words in its name, and no more than AI_A_DAY have gone live by this route today.
// - Unsure waits for the owner, with the model's reason shown next to it.
// Before the model, plain rules that cost nothing turn down what is plainly junk (plainlyJunk() below): a test or
// rude name, a name of random letters, numbers no card has, a card nobody filled in. They run from the first day;
// the model is asked only from AI_FROM (wrangler.toml).
// What goes to Anthropic is the course's name, place and card numbers: nothing about who sent it.
// Every verdict is kept in `vetting`, so nothing is looked at twice; the owner's own choice on the dashboard wins.
import Anthropic from '@anthropic-ai/sdk';
import L from '../src/lib.js';
import { doubts } from './rules.mjs';
import { tellingWords, rudeName } from './agree.mjs';
import { PAIRS } from './letters.mjs';

export const VET_MODEL = 'claude-haiku-5-5';
const A_RUN = 20;          // looked at in one run (two runs a day, and the dashboard's Refresh): a few cents at most
const AI_A_DAY = 10;       // gone live on the model's word in one day, all together
const ASKS_A_DAY = 60;     // questions to the model in one day, however many runs: a flood of spam costs at most this
// Plain rules first, which cost nothing: what they catch is turned down without asking the model.
const TEST_WORDS = /\b(test|testing|asdf|qwerty|sample|example|dummy|fake|xxx+|aaa+|blah)\b/i;
const BLANK_DAYS = 2;      // a card left as the app first shows it is turned down once it is this old
// Numbers that no card has: pars that add up to no real course, a stroke index used twice. A hole that is short or
// long for its par is not one of them: forward tees have such holes, so that waits for a look instead.
export const impossible = data => doubts(data).some(d => /^(par total|index) /.test(d));
// How unlike a name a word is: how surprising each letter is after the one before, on average, going by the names
// of the courses in the library (worker/letters.mjs). Real names are 3 to 5; letters typed at random mostly over 6.
const A = 'abcdefghijklmnopqrstuvwxyz';
export function oddness(word) {
  const at = ch => (ch === '^' ? 26 : A.indexOf(ch)), s = '^' + word + '^';
  let sum = 0;
  for (let i = 0; i + 1 < s.length; i++) sum += parseInt(PAIRS[at(s[i])][at(s[i + 1])], 36);
  return sum / 3 / (s.length - 1);
}
// How many holes are still the par 4 the app starts every hole on, when nothing else was filled in either
// (no stroke index, no tee details); -1 if something was.
const untouched = data => ((data.si && data.si.some(v => v)) || (data.tees || []).some(t => t.m || t.rating || t.slope) ? -1 : data.par.filter(p => p === 4).length);
// `age` is how many days ago the course was sent, `fixes` how many corrections wait for it.
export function plainlyJunk(name, data, { age = 0, fixes = 0 } = {}) {
  if (TEST_WORDS.test(name)) return 'Test name';
  if (rudeName(name)) return 'Rude name';
  if (!tellingWords(name).length) return 'No real name';
  if (impossible(data)) return 'Numbers that cannot be right';
  // One word of letters that do not go together is someone mashing keys (or a robot trying the app): no vowels at
  // all, or pairs of letters no name has. With a card that was hardly touched, less oddness is enough.
  const words = L.searchKey(name).split(' ').filter(Boolean), still = untouched(data);
  if (words.length === 1 && /^[a-z]{5,}$/.test(words[0])) {
    const odd = oddness(words[0]);
    if (!/[aeiouy]/.test(words[0]) || odd >= 6 || (odd >= 5 && still >= data.par.length - 2)) return 'Random letters';
  }
  // Every hole still par 4 and nothing else filled in: nobody entered the card. The player gets BLANK_DAYS to
  // finish it (a change of theirs to a course that waits arrives as a correction before AUTO_FROM).
  if (still === data.par.length && age >= BLANK_DAYS && !fixes) return 'Blank card';
  return null;
}

const VERDICT = {
  type: 'object', additionalProperties: false, required: ['verdict', 'reason'],
  properties: { verdict: { type: 'string', enum: ['junk', 'real', 'unsure'] }, reason: { type: 'string' } },
};
const PROMPT = `You check what players of a golf scoring app send to its shared course library. Say whether this submission is:
- "junk": a test or nonsense (random letters, "test", a joke or rude name, pars that make no sense for a real course, a correction that only scrambles numbers),
- "real": very likely a real golf course with a believable card (for a correction: a believable change to that course's card),
- "unsure": anything in between. Prefer "unsure" to guessing.
A card where every hole is par 4 is what the app sends when nobody changed the defaults: treat it as a strong sign of a test unless the name and place are clearly a real course.
Give a reason of at most 10 plain words. Reply only in the JSON asked for.`;

const today = () => new Date().toISOString().slice(0, 10);
const card = c => [`holes ${c.par.length}, par ${c.par.join(' ')} (total ${c.par.reduce((a, b) => a + b, 0)})`,
  c.si && c.si.some(v => v) ? `stroke index ${c.si.map(v => v ?? '-').join(' ')}` : 'no stroke index',
  (c.tees || []).filter(t => t.m || t.rating || t.slope || t.name).map(t => `tee ${t.name || '(no name)'}${t.rating ? ' rating ' + t.rating : ''}${t.slope ? ' slope ' + t.slope : ''}${t.m ? ' length ' + t.m.reduce((a, b) => a + (b || 0), 0) + ' m' : ''}`).join('; ') || 'no tee details'].join('\n');

async function ask(client, text) {
  const res = await client.messages.create({
    model: VET_MODEL, max_tokens: 300, thinking: { type: 'disabled' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema: VERDICT } },
    messages: [{ role: 'user', content: PROMPT + '\n\n' + text }],
  });
  if (res.stop_reason !== 'end_turn') return null;
  try {
    const out = JSON.parse(res.content.find(b => b.type === 'text').text);
    return ['junk', 'real', 'unsure'].includes(out.verdict) ? { verdict: out.verdict, reason: String(out.reason || '').slice(0, 120) } : null;
  } catch (e) { return null; }
}

async function keep(env, kind, id, v, acted, data = null) {
  await env.DB.prepare(`INSERT INTO vetting (kind, id, verdict, reason, at, acted, data) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (kind, id) DO UPDATE SET verdict = excluded.verdict, reason = excluded.reason, at = excluded.at, acted = excluded.acted, data = excluded.data`)
    .bind(kind, id, v.verdict, v.reason, today(), acted, data).run();
}
async function liveToday(env) {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM vetting WHERE acted = 'approved' AND at = ? AND verdict = 'real'").bind(today()).first()).n || 0;
}

// Puts a correction's card in place for everyone (as `node scripts/courses.mjs accept` does) and clears the
// course's other waiting corrections, which the new card answers.
export async function acceptFix(env, fixId) {
  const f = await env.DB.prepare('SELECT f.id, f.course, f.data, f.how, c.aka, c.place FROM fixes f JOIN courses c ON c.id = f.course WHERE f.id = ?').bind(fixId).first();
  if (!f) return false;
  const next = JSON.parse(f.data);
  await env.DB.prepare("UPDATE courses SET data = ?, name = ?, name_lc = ?, find = ?, holes = ?, src = src || '+fix', card_src = ?, card_url = NULL, card_at = ? WHERE id = ?")
    .bind(f.data, next.name, next.name.toLowerCase(), L.searchKey([next.name, f.aka, f.place].filter(Boolean).join(' ')), next.par.length, f.how === 'scan' ? 'scan' : 'user', today(), f.course).run();
  await env.DB.prepare('DELETE FROM fixes WHERE course = ?').bind(f.course).run();
  return true;
}
// Takes a correction out, keeping a copy so that it can be put back.
export async function dropFix(env, fixId, v) {
  const f = await env.DB.prepare('SELECT * FROM fixes WHERE id = ?').bind(fixId).first();
  if (!f) return false;
  await keep(env, 'fix', fixId, v, 'rejected', JSON.stringify(f));
  await env.DB.prepare('DELETE FROM fixes WHERE id = ?').bind(fixId).run();
  return true;
}

export async function vetQueue(env, { client = null, limit = A_RUN } = {}) {
  client = client || env.CLAUDE || (env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }) : null);
  if (!client) env = { ...env, AI_FROM: '' };
  const news = (await env.DB.prepare("SELECT id, name, place, cc, data, lat, created, (SELECT COUNT(*) FROM fixes f WHERE f.course = c.id) AS fixes FROM courses c WHERE status = 'new' AND NOT EXISTS (SELECT 1 FROM vetting v WHERE v.kind = 'course' AND v.id = c.id) ORDER BY created LIMIT ?").bind(limit).all()).results;
  let looked = 0;
  const out = { looked: 0, junk: 0, real: 0, unsure: 0, live: 0, ruled: 0 };
  let asked = (await env.DB.prepare("SELECT COUNT(*) AS n FROM vetting WHERE at = ? AND verdict IN ('junk', 'real', 'unsure') AND reason NOT LIKE 'Rule: %'").bind(today()).first()).n || 0;
  // The model is asked only from AI_FROM (wrangler.toml, a date: the privacy policy gives notice first). Before
  // that, and with no date set, only the free rules above run and the rest waits for the owner.
  const modelOn = !!env.AI_FROM && today() >= env.AI_FROM;
  const askOnce = async text => { if (!modelOn || asked >= ASKS_A_DAY) return null; asked++; return ask(client, text).catch(() => null); };
  for (const c of news) {
    if (looked++ >= limit) break;
    const data = JSON.parse(c.data);
    const age = Math.round((Date.parse(today()) - Date.parse(c.created)) / 86400000);
    const rule = plainlyJunk(c.name, data, { age, fixes: c.fixes });
    if (rule) {
      await env.DB.prepare("UPDATE courses SET status = 'no', who = NULL WHERE id = ? AND status = 'new'").bind(c.id).run();
      await keep(env, 'course', c.id, { verdict: 'junk', reason: 'Rule: ' + rule }, 'rejected');
      out.ruled++; looked--;
      continue;
    }
    // A card nobody has filled in yet is left for its player to finish before the model judges it.
    if (untouched(data) === data.par.length && age < BLANK_DAYS) { looked--; continue; }
    const v = await askOnce(`A NEW COURSE, not yet in the library.\nName: ${c.name}\nPlace: ${[c.place, c.cc].filter(Boolean).join(', ') || 'unknown (not matched to a golf course on the map)'}\n${card(data)}`);
    if (!v) continue;
    out[v.verdict]++;
    if (v.verdict === 'junk') {
      await env.DB.prepare("UPDATE courses SET status = 'no', who = NULL WHERE id = ? AND status = 'new'").bind(c.id).run();
      await keep(env, 'course', c.id, v, 'rejected');
    } else if (v.verdict === 'real' && !doubts(data).length && !rudeName(c.name) && tellingWords(c.name).length && (await liveToday(env)) < AI_A_DAY) {
      await env.DB.prepare("UPDATE courses SET status = 'ok', who = NULL WHERE id = ? AND status = 'new'").bind(c.id).run();
      await keep(env, 'course', c.id, v, 'approved');
      out.live++;
    } else {
      await keep(env, 'course', c.id, v, null);
    }
  }
  // Corrections after the new courses, so that one for a course just turned down goes with it.
  const fixes = (await env.DB.prepare("SELECT f.id, f.course, f.data, c.data AS now, c.place, c.cc, c.status FROM fixes f LEFT JOIN courses c ON c.id = f.course WHERE NOT EXISTS (SELECT 1 FROM vetting v WHERE v.kind = 'fix' AND v.id = f.id) ORDER BY f.created LIMIT ?").bind(limit).all()).results;
  for (const f of fixes) {
    if (looked++ >= limit) break;
    const next = JSON.parse(f.data), now = f.now ? JSON.parse(f.now) : null;
    // A correction to a course that was turned down or is gone has nothing left to correct.
    const rule = !now || f.status === 'no' ? 'Course turned down' : impossible(next) ? 'Numbers that cannot be right' : rudeName(next.name) ? 'Rude name' : null;
    if (rule) { await dropFix(env, f.id, { verdict: 'junk', reason: 'Rule: ' + rule }); out.ruled++; looked--; continue; }
    const v = await askOnce(`A CORRECTION to a course ${f.status === 'ok' ? 'in' : 'waiting for'} the library.\nCourse: ${now.name}\nPlace: ${[f.place, f.cc].filter(Boolean).join(', ') || 'unknown'}\nThe library's card now:\n${now.par.length ? card(now) : '(none yet)'}\nThe card sent:\n${next.name !== now.name ? 'name changed to ' + next.name + '\n' : ''}${card(next)}`);
    if (!v) continue;
    out[v.verdict]++;
    if (v.verdict === 'junk') await dropFix(env, f.id, v);
    else if (v.verdict === 'real' && f.status === 'ok' && !doubts(next).length && !rudeName(next.name) && (await liveToday(env)) < AI_A_DAY) {
      await keep(env, 'fix', f.id, v, 'approved', JSON.stringify({ course: f.course }));
      await acceptFix(env, f.id);
      out.live++;
    } else await keep(env, 'fix', f.id, v, null, JSON.stringify({ course: f.course }));
  }
  out.looked = Math.min(looked, limit);
  return out;
}

// The owner's own call from the dashboard: approve, reject, or put back what the model turned down.
export async function ownerDecides(env, kind, id, act) {
  const mine = { verdict: 'owner', reason: '' };
  if (kind === 'course') {
    if (act === 'approve') await env.DB.prepare("UPDATE courses SET status = 'ok', who = NULL WHERE id = ? AND status != 'ok'").bind(id).run();
    else if (act === 'reject') await env.DB.prepare("UPDATE courses SET status = 'no', who = NULL WHERE id = ? AND status = 'new'").bind(id).run();
    else if (act === 'restore') await env.DB.prepare("UPDATE courses SET status = 'new' WHERE id = ? AND status = 'no'").bind(id).run();
    else return false;
    await keep(env, 'course', id, mine, act === 'restore' ? 'restored' : act === 'approve' ? 'approved' : 'rejected');
    return true;
  }
  if (kind === 'fix') {
    if (act === 'approve') { if (!(await acceptFix(env, id))) return false; await keep(env, 'fix', id, mine, 'approved'); return true; }
    if (act === 'reject') return dropFix(env, id, mine);
    if (act === 'restore') {
      const row = await env.DB.prepare("SELECT data FROM vetting WHERE kind = 'fix' AND id = ? AND acted = 'rejected'").bind(id).first();
      if (!row) return false;
      const f = JSON.parse(row.data);
      await env.DB.prepare('INSERT OR IGNORE INTO fixes (id, course, data, created, who, proof, how) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(f.id, f.course, f.data, f.created, f.who ?? null, f.proof || 0, f.how ?? null).run();
      await keep(env, 'fix', id, mine, 'restored');
      return true;
    }
  }
  return false;
}
