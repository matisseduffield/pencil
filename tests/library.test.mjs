// The course library's own rules: what a card must satisfy, how the map's answer becomes rows, and what
// loading those rows may change in a database that already holds courses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import L from '../src/lib.js';
import { checkCard, fullIndex } from '../worker/rules.mjs';
import { build, toSql, cardOf, labelOf, website, otherNames, nameOf, notGolf } from '../scripts/osm.mjs';
import { memoryDb } from '../scripts/d1.mjs';

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 3, 4, 4, 5];           // 36 + 36
const SI = [7, 11, 15, 3, 1, 9, 17, 5, 13, 8, 16, 2, 6, 12, 18, 4, 10, 14];
const M = [371, 348, 162, 489, 402, 355, 158, 377, 512, 365, 171, 498, 384, 341, 149, 396, 362, 521];   // 3174 + 3187
const entry = extra => ({ id: 'osmw1', url: 'https://club.example/card.pdf', read: '2026-11-30', par: PAR, printed: { par: [36, 36] }, ...extra });

test('a search key ignores case, accents, apostrophes and punctuation', () => {
  assert.equal(L.searchKey("St Michael's Golf Club"), 'st michaels golf club');
  assert.equal(L.searchKey('Ōhope  International'), 'ohope international');
  assert.equal(L.searchKey('Coolangatta & Tweed Heads'), 'coolangatta and tweed heads');
  assert.equal(L.found(L.searchKey('Royal Adelaide Golf Course Seaton'), 'adelaide royal'), true);
  assert.equal(L.found(L.searchKey('Royal Adelaide Golf Course'), 'royal perth'), false);
});

test('a search key spells out letters with no plain twin, and keeps other writing as it is', () => {
  assert.equal(L.searchKey('Rønne Golfklub'), 'ronne golfklub');
  assert.equal(L.searchKey('Golfclub Weißer Hirsch'), 'golfclub weisser hirsch');
  assert.equal(L.searchKey('太平洋クラブ・御殿場コース').split(' ').length, 2);
  assert.equal(L.found(L.searchKey('太平洋クラブ・御殿場コース'), '太平洋クラブ'), true);
  assert.equal(L.found(L.searchKey('Taiheiyo Club Gotemba Course 太平洋クラブ御殿場コース'), '御殿場'), true);
  assert.equal(L.found(L.searchKey('Гольф-клуб «Сколково»'), 'сколково'), true);
});

test('a club card is taken only when it adds up to what the club prints', () => {
  const ok = checkCard(entry({ si: SI, tees: [{ name: 'Blue', colour: 'blue', m: M, rating: 71.2, slope: 128, wr: 76, ws: 135 }], printed: { par: [36, 36], Blue: [3174, 3187] } }));
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.card.tees, [{ name: 'Blue', dot: '#5B8DEF', m: M, rating: 71.2, slope: 128, wr: 76, ws: 135 }]);
  assert.match(checkCard(entry({ printed: { par: [36, 35] } })).problems[0], /pars do not add up to the printed in/);
  assert.match(checkCard(entry({ tees: [{ name: 'Blue', colour: 'blue', m: M }], printed: { par: [72], Blue: [6360] } })).problems[0], /Blue: lengths do not add up to the printed total/);
  assert.match(checkCard(entry({ si: SI.map((v, i) => (i ? v : 11)) })).problems[0], /stroke indexes are not one each/);
  assert.match(checkCard(entry({ url: '' })).problems[0], /no address/);
  assert.equal(checkCard(entry({ par: PAR.slice(0, 17) })).card, null);
});

test('a club card keeps the women\'s par, index and ratings, and puts the longest tee first', () => {
  const women = { par: PAR.map((p, i) => (i === 1 ? 5 : p)), si: SI };
  const out = checkCard(entry({ women, tees: [{ name: 'Red', colour: 'red', m: M.map(v => v - 40), wr: 73, ws: 121 }, { name: 'Blue', colour: 'blue', m: M }, { name: 'Gold', colour: 'gold' }], printed: { par: [72], women: [37, 36] } }));
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.card.tees.map(t => t.name), ['Blue', 'Red']);              // a tee with nothing known says nothing
  assert.deepEqual(out.card.women, women);
  assert.equal(out.card.tees[1].rating, null);
  assert.match(checkCard(entry({ women, printed: { par: [72], women: [36, 36] } })).problems[0], /women's pars/);
});

test('stroke indexes are full when every hole has its own', () => {
  assert.equal(fullIndex(SI, 18), true);
  assert.equal(fullIndex([1, 3, 5, 7, 9, 11, 13, 15, 17], 9), true);
  assert.equal(fullIndex([1, 3, 5, 7, 9, 11, 13, 15, 15], 9), false);
  assert.equal(fullIndex(SI.slice(1), 18), false);
});

const hole = (ref, par, extra = {}) => ({ tags: { golf: 'hole', ref: String(ref), par: String(par), ...extra } });
test('the map\'s holes make a card when all are there and agree', () => {
  const all = PAR.map((p, i) => hole(i + 1, p, { handicap: String(SI[i]), dist: String(M[i]) }));
  const card = cardOf(all);
  assert.deepEqual(card.par, PAR);
  assert.deepEqual(card.si, SI);
  assert.deepEqual(card.tees[0].m, M);
  assert.equal(cardOf(all.slice(0, 17)), null);                                  // half-mapped: wait
  assert.deepEqual(cardOf(all.concat(hole(5, 4))).par, PAR);                     // one hole drawn twice, saying the same
  assert.equal(cardOf(all.concat(hole(5, 5))), null);                            // ... saying something else
  assert.equal(cardOf(all.concat(PAR.slice(0, 9).map((p, i) => hole(i + 1, p)))), null);   // two courses, nothing to tell them apart
  assert.deepEqual(cardOf(all.concat({ tags: { golf: 'hole', ref: '5' } })).par, PAR);       // a second drawing with no par is ignored
  assert.equal(cardOf(all.map((h, i) => (i < 2 ? hole(i + 1, PAR[i], { handicap: '4' }) : h))).si, null);   // an index used twice
  assert.deepEqual(cardOf(all.map((h, i) => (i === 2 ? hole(3, 3, { dist: '420' }) : h))).tees[0].m, null);  // a 420 m par 3: the tee is dropped

  assert.equal(cardOf(all.map((h, i) => (i < 17 ? h : hole(18, PAR[17])))).si, null);                     // one hole without an index: none kept
  assert.equal(cardOf(PAR.map((p, i) => hole(i + 1, p, { handicap: String(i + 1) }))).si, null);        // the hole numbers again
  const nine = PAR.slice(0, 9).map((p, i) => hole(i + 1, p));
  assert.deepEqual(cardOf(nine).par, PAR.slice(0, 9));
  assert.equal(cardOf(nine, { 'golf:course': '18_hole' }), null);                                        // half of an eighteen
  const drawn = (h, len) => ({ ...h, len });
  assert.deepEqual(cardOf(all.map(h => drawn(h, ({ 3: 160, 4: 360, 5: 480 })[h.tags.par]))).par, PAR);  // every hole suits its par
  assert.equal(cardOf(all.map((h, i) => drawn(h, i === 2 ? 470 : 300))), null);                          // a 470 m "par 3": pars on the wrong holes
});

test('holes that name their course, websites and other names', () => {
  assert.equal(labelOf({ name: 'Moonah 7' }), 'Moonah');
  assert.equal(labelOf({ name: 'Classic Nine #3' }), 'Classic Nine');
  assert.equal(labelOf({ name: 'Hole 12', ref: '12' }), '');
  assert.equal(labelOf({ 'golf:course:name': 'West Course', name: '4' }), 'West Course');
  assert.equal(website({ website: 'www.example-golf.com.au' }), 'https://www.example-golf.com.au/');
  assert.equal(website({ website: 'https://www.facebook.com/somegolfclub' }), null);
  assert.deepEqual(otherNames({ alt_name: 'The Dunes;Dunes GC', old_name: 'Riverside' }, 'Riverside'), ['The Dunes', 'Dunes GC']);
});

// A small map: one plain course, one venue with two named courses, the same course drawn twice under two
// names, and a course whose holes disagree with its own total par.
const box = (lat, lng) => ({ minlat: lat - 0.005, maxlat: lat + 0.005, minlon: lng - 0.005, maxlon: lng + 0.005 });
const way = (id, name, lat, lng, tags = {}) => ({ type: 'way', id, bounds: box(lat, lng), tags: { leisure: 'golf_course', name, ...tags } });
const holes = (lat, lng, extra = () => ({})) => PAR.map((p, i) => ({ type: 'way', id: 9000 + i, center: { lat, lon: lng }, tags: { golf: 'hole', ref: String(i + 1), par: String(p), ...extra(i) } }));
const MAP = { elements: [
  way(1, 'Riverside Golf Club', -34.9, 138.5, { website: 'https://riverside.example/', alt_name: 'The River', 'addr:suburb': 'Seaton', 'golf:par': '72' }),
  ...holes(-34.9, 138.5, i => ({ handicap: String(SI[i]) })),
  way(2, 'Twin Lakes Golf Club', -35.5, 138.9),
  ...holes(-35.5, 138.9, i => ({ name: 'North ' + (i + 1) })),
  ...holes(-35.5, 138.9, i => ({ name: 'South ' + (i + 1), par: '4' })),
  way(3, 'Camperdown Golf Course', -38.2, 143.1),
  { type: 'relation', id: 4, bounds: box(-38.2, 143.1), tags: { leisure: 'golf_course', name: 'Camperdown Golf Club' } },
  way(5, 'Hilltop Golf Club', -36.0, 140.0, { 'golf:par': '70' }),
  ...holes(-36.0, 140.0),
  way(6, 'Putt Putt Palace Mini Golf', -34.0, 138.0),
] };

test('the map becomes rows: cards, named courses at one venue, twins folded, a failed check held back', () => {
  const { rows, after, report } = build(MAP, 'AU', [], '2026-11-30');
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepEqual(Object.keys(by).sort(), ['osmr4', 'osmw1', 'osmw2', 'osmw2cnorth', 'osmw2csouth', 'osmw5']);
  assert.deepEqual([by.osmw1.card.par, by.osmw1.card.si, by.osmw1.website, by.osmw1.aka, by.osmw1.place, by.osmw1.card_src], [PAR, SI, 'https://riverside.example/', 'The River', 'Seaton', 'osm']);
  assert.equal(by.osmw2.card, null);
  assert.equal(by.osmw2cnorth.name, 'Twin Lakes Golf Club (North)');
  assert.deepEqual(by.osmw2csouth.card.par, PAR.map(() => 4));
  assert.equal(by.osmw5.card, null);                                             // holes add to 72, the course says 70
  assert.equal(report.parTagDisagrees.length, 1);
  assert.deepEqual(after, [{ clear: 'osmw2', name: 'Twin Lakes Golf Club' }, { clear: 'osmw5', name: 'Hilltop Golf Club' }, { hide: 'osmw3' }]);
});

test('closed courses and practice areas stay out; a course named only "Old Course" takes its venue\'s or owner\'s name', () => {
  const big = { type: 'way', id: 60, bounds: { minlat: -37.02, maxlat: -36.98, minlon: 141.98, maxlon: 142.02 }, tags: { leisure: 'golf_course', name: 'Seaside Golf Club' } };
  const MAP2 = { elements: [big,
    way(61, 'Jubilee Course', -37.0, 142.0),                                        // inside Seaside's outline
    way(62, 'Old Course', -38.0, 143.0, { operator: 'Links Trust' }),             // on its own, but its owner is known
    way(63, 'Par 3 Course', -39.0, 144.0),                                        // on its own, nothing to say where
    way(64, 'Hilltop Golf Club', -40.0, 145.0),                                   // "top golf" inside a word is a name
    way(65, 'Lakes Golf Course (closed)', -41.0, 146.0),
    way(66, 'Brook Golf Club', -42.0, 147.0, { disused: 'yes' }),
    way(67, 'Seaton Pitch and Put', -43.0, 148.0),
    way(68, 'Topgolf Leeds', -44.0, 149.0)] };
  const { rows, report } = build(MAP2, 'GB', [], '2026-12-08');
  const names = Object.fromEntries(rows.map(r => [r.id, r.name]));
  assert.deepEqual(names, { osmw60: 'Seaside Golf Club', osmw61: 'Seaside Golf Club (Jubilee Course)', osmw62: 'Links (Old Course)', osmw64: 'Hilltop Golf Club' });
  assert.equal(rows.find(r => r.id === 'osmw61').aka, 'Jubilee Course');
  assert.equal(report.turnedAway.length, 1);
});

const CLUB = [
  { id: 'osmw1', url: 'https://riverside.example/card', read: '2026-11-30', par: PAR, tees: [{ name: 'Blue', colour: 'blue', m: M, rating: 71.2, slope: 128 }], printed: { par: [36, 36], Blue: [3174, 3187] } },
  { id: 'osmw1cshort', at: 'osmw1', name: 'Riverside Golf Club (Short)', url: 'https://riverside.example/short', read: '2026-11-30', par: PAR.map(() => 3), printed: { par: [27, 27] } },
  { id: 'osmw5', name: 'Hilltop Country Club', website: 'https://hilltop.example/' },
  { id: 'osmw2', url: 'https://twin.example/', read: '2026-11-30', par: PAR, printed: { par: [36, 35] } },
];
test('clubs\' own cards go over the top, and one that does not add up is turned away', () => {
  const { rows, report } = build(MAP, 'AU', CLUB, '2026-11-30');
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepEqual([by.osmw1.card_src, by.osmw1.card_url, by.osmw1.card_at], ['club', 'https://riverside.example/card', '2026-11-30']);
  assert.deepEqual(by.osmw1.card.si, SI);                                        // the club gave no index: the map's is kept, the pars agree
  assert.equal(by.osmw1.card.tees[0].slope, 128);
  assert.deepEqual([by.osmw1cshort.lat, by.osmw1cshort.website, by.osmw1cshort.aka, by.osmw1cshort.card.si], [by.osmw1.lat, 'https://riverside.example/', 'Riverside Golf Club', null]);
  assert.deepEqual([by.osmw5.name, by.osmw5.aka, by.osmw5.website, by.osmw5.card], ['Hilltop Country Club', 'Hilltop Golf Club', 'https://hilltop.example/', null]);
  assert.equal(by.osmw2.card, null);
  assert.equal(report.turnedAway.length, 1);
  assert.deepEqual([report.fromClubs, report.indexFromMap], [2, 1]);
});

test('a club\'s entry can name a drawing the map leaves nameless, or place a course the map lacks', () => {
  const map = { elements: [...MAP.elements, { type: 'way', id: 7, bounds: box(-35.46, 138.31), tags: { leisure: 'golf_course' } }, ...holes(-35.46, 138.31)] };
  assert.equal(build(map, 'AU', [], '2026-11-30').rows.some(r => r.id === 'osmw7'), false);
  const { rows, report } = build(map, 'AU', [
    { id: 'osmw7', name: 'Seaside Links', website: 'https://seaside.example/' },
    { id: 'au-inland', name: 'Inland Golf Club', lat: -34.2, lng: 140.5, place: 'Inland' },
    { id: 'au-nowhere', name: 'Nowhere Golf Club' },
    { id: 'osmw1', name: 'Riverbank Golf Club', was: false, website: null },
  ], '2026-11-30');
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepEqual([by.osmw7.name, by.osmw7.website, by.osmw7.card.par, by.osmw7.card_src, by.osmw7.src], ['Seaside Links', 'https://seaside.example/', PAR, 'osm', 'osm']);
  assert.deepEqual([by['au-inland'].name, by['au-inland'].lat, by['au-inland'].place, by['au-inland'].card, by['au-inland'].src], ['Inland Golf Club', -34.2, 'Inland', null, 'seed']);
  assert.equal(by['au-nowhere'], undefined);
  assert.deepEqual([by.osmw1.name, by.osmw1.aka, by.osmw1.website], ['Riverbank Golf Club', 'The River', null]);      // the map had the name wrong, and the website is not the club's
  assert.deepEqual(report.turnedAway, ['au-nowhere: no such course']);
  assert.match(toSql({ rows, after: [] }, '2026-11-30').join('\n'), /'au-inland', 'Inland Golf Club'/);
});

test('a course drawn with no name becomes a place a player\'s course can be matched to, not a course', () => {
  const map = { elements: [...MAP.elements,
    { type: 'way', id: 7, bounds: box(-35.46, 138.31), tags: { leisure: 'golf_course' } }, ...holes(-35.46, 138.31),
    { type: 'node', id: 8, lat: -35.461, lon: 138.311, tags: { leisure: 'golf_course' } },          // the same place drawn again
    { type: 'node', id: 9, lat: -35.7, lon: 138.9, tags: { leisure: 'golf_course' } }] };
  const built = build(map, 'AU', [], '2026-12-03');
  assert.equal(built.rows.some(r => /osm[wn][789]$/.test(r.id)), false);
  assert.deepEqual(built.spots.map(o => [o.id, o.par && o.par.length]), [['osmw7', 18], ['osmn9', null]]);
  assert.deepEqual(built.spots[0].par, PAR);
  // A nameless outline inside a named course's outline is part of that course.
  assert.equal(build({ elements: [...MAP.elements, { type: 'node', id: 10, lat: MAP.elements[0].bounds.minlat, lon: MAP.elements[0].bounds.minlon, tags: { leisure: 'golf_course' } }] }, 'AU', [], '2026-12-03').spots.length, 0);
  // Loading replaces the country's places, and a drawing a player's course has taken never becomes a course itself.
  const DB = memoryDb();
  DB.raw.exec("INSERT INTO spots (id, cc, lat, lng) VALUES ('osmw99', 'AU', -30, 140), ('nz1', 'NZ', -41, 174)");
  DB.raw.exec("INSERT INTO courses (id, name, name_lc, find, holes, data, status, src, created, osm) VALUES ('mine000000000000', 'Seaside Par 3', 'seaside par 3', 'seaside par 3', 18, '{}', 'ok', 'user', '2026-12-03', 'osmw7')");
  const named = build(map, 'AU', [{ id: 'osmw7', name: 'Seaside Links' }], '2026-12-04');
  load(DB, named, '2026-12-04');
  assert.equal(one(DB, 'osmw7'), undefined);
  assert.deepEqual(DB.raw.prepare('SELECT id FROM spots ORDER BY id').all().map(r => r.id), ['nz1', 'osmn9']);
  assert.equal(JSON.parse(DB.raw.prepare("SELECT par FROM spots WHERE id = 'osmn9'").get().par), null);
});

// Loading into a database: the old library first, then what the new files say.
function load(DB, built, today) {
  DB.raw.exec(toSql(built, today).join('\n'));
}
const one = (DB, id) => DB.raw.prepare('SELECT * FROM courses WHERE id = ?').get(id);
test('loading is safe to repeat, keeps what players typed, and keeps every card it replaces', () => {
  const DB = memoryDb();
  load(DB, build(MAP, 'AU', [], '2026-11-29'), '2026-11-29');
  assert.equal(one(DB, 'osmw1').find, 'riverside golf club the river seaton');
  // a player types the card for the course with none, and a twin from an older load is still there
  const typed = JSON.stringify({ name: 'Hilltop Golf Club', par: PAR, si: null, tees: [] });
  DB.raw.prepare("UPDATE courses SET data = ?, holes = 18, src = 'osm+user', card_src = 'user', card_at = '2026-12-02' WHERE id = 'osmw5'").run(typed);
  DB.raw.exec("INSERT INTO courses (id, name, name_lc, find, holes, data, status, src, created) VALUES ('osmw3', 'Camperdown Golf Course', 'camperdown golf course', 'camperdown golf course', 0, '{}', 'ok', 'osm', '2026-11-29')");
  const before = DB.raw.prepare('SELECT COUNT(*) AS n FROM history').get().n;

  load(DB, build(MAP, 'AU', CLUB, '2026-11-30'), '2026-11-30');
  assert.equal(one(DB, 'osmw1').card_src, 'club');
  assert.equal(JSON.parse(one(DB, 'osmw1').data).tees[0].rating, 71.2);
  assert.equal(one(DB, 'osmw1').created, '2026-11-29');
  // the player's card stays, under the club's new name
  assert.deepEqual([one(DB, 'osmw5').card_src, one(DB, 'osmw5').holes, one(DB, 'osmw5').name, JSON.parse(one(DB, 'osmw5').data).name], ['user', 18, 'Hilltop Country Club', 'Hilltop Country Club']);
  assert.equal(one(DB, 'osmw3').status, 'no');
  // what was replaced is in the history: the map's card for Riverside, Hilltop under its old name, the twin as it was
  const kept = DB.raw.prepare('SELECT course, card_src, name FROM history WHERE n > ? ORDER BY n').all(before).map(r => [r.course, r.card_src, r.name].join(' '));
  assert.deepEqual(kept.sort(), ['osmw1 osm Riverside Golf Club', 'osmw3  Camperdown Golf Course', 'osmw5 user Hilltop Golf Club']);

  // the same load again changes nothing, and a later map card does not replace the club's
  const count = () => DB.raw.prepare('SELECT COUNT(*) AS n FROM history').get().n, was = count();
  load(DB, build(MAP, 'AU', CLUB, '2026-12-05'), '2026-12-05');
  assert.equal(count(), was);
  assert.equal(one(DB, 'osmw1').card_at, '2026-11-30');
  // a club card read later replaces a player's card
  const later = [{ id: 'osmw5', url: 'https://hilltop.example/card', read: '2026-12-10', par: PAR.map((p, i) => (i ? p : 5)), printed: { par: [37, 36] } }];
  load(DB, build(MAP, 'AU', later, '2026-12-10'), '2026-12-10');
  assert.deepEqual([one(DB, 'osmw5').card_src, JSON.parse(one(DB, 'osmw5').data).par[0]], ['club', 5]);
});

test('the upgrade file brings an old library up to the new shape without changing a course', () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE courses (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_lc TEXT NOT NULL, holes INTEGER NOT NULL, lat REAL, lng REAL, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', src TEXT NOT NULL DEFAULT 'user', created TEXT NOT NULL);
    INSERT INTO courses VALUES ('osmw1', 'Riverside Golf Club', 'riverside golf club', 18, -34.9, 138.5, '{"name":"Riverside Golf Club","par":[4]}', 'ok', 'osm', '2026-11-29');
    INSERT INTO courses VALUES ('osmw2', 'Twin Lakes', 'twin lakes', 0, -35, 138, '{}', 'ok', 'osm', '2026-11-29');
    INSERT INTO courses VALUES ('osmw5', 'Hilltop', 'hilltop', 18, -36, 140, '{}', 'ok', 'osm+user', '2026-11-29');`);
  db.exec(fs.readFileSync(new URL('../worker/migrate-2.sql', import.meta.url), 'utf8'));
  db.exec(fs.readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
  const rows = db.prepare('SELECT id, find, card_src, card_at, data FROM courses ORDER BY id').all();
  assert.deepEqual(rows.map(r => [r.id, r.find, r.card_src, r.card_at]), [['osmw1', 'riverside golf club', 'osm', '2026-11-29'], ['osmw2', 'twin lakes', null, null], ['osmw5', 'hilltop', 'user', '2026-11-29']]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history').get().n, 0);
  db.exec("UPDATE courses SET status = 'no' WHERE id = 'osmw2'");
  assert.equal(db.prepare('SELECT status FROM history').get().status, 'ok');
});

test('where cards are in yards, a length on the map counts only when its unit is written', () => {
  const at = (id, lat, extra) => [way(id, 'Plain Golf Club ' + id, lat, 150.0), ...holes(lat, 150.0, i => ({ dist: extra(i) })).map((h, i) => ({ ...h, id: id * 100 + i }))];
  const map = { elements: [...at(70, -30.0, i => String(M[i])), ...at(71, -31.0, i => M[i] + ' m')] };
  const us = Object.fromEntries(build(map, 'US', [], '2026-12-09').rows.map(r => [r.id, r]));
  assert.equal(us.osmw70.card.tees[0].m, null);                 // "350": yards or metres? left out
  assert.deepEqual(us.osmw71.card.tees[0].m, M);                 // "350 m"
  const au = Object.fromEntries(build(map, 'AU', [], '2026-12-09').rows.map(r => [r.id, r]));
  assert.deepEqual(au.osmw70.card.tees[0].m, M);                 // metres where cards are in metres
});

test('a club entry can take away a card the club\'s own figures show is wrong', () => {
  const { rows, after } = build(MAP, 'AU', [{ id: 'osmw1', nocard: true }], '2026-12-09');
  assert.equal(rows.find(r => r.id === 'osmw1').card, null);
  assert.ok(after.some(a => a.clear === 'osmw1'));
});

test('other countries: a name in other writing gives way to its Latin one, and games that borrow golf\'s name stay out', () => {
  assert.equal(nameOf({ name: '太平洋クラブ御殿場コース', 'name:en': 'Taiheiyo Club Gotemba Course' }), 'Taiheiyo Club Gotemba Course');
  assert.equal(nameOf({ name: '東京ゴルフ倶楽部' }), '東京ゴルフ倶楽部');
  assert.equal(nameOf({ name: 'Golf de Chantilly', 'name:en': 'Chantilly Golf Club' }), 'Golf de Chantilly');
  assert.deepEqual(otherNames({ name: '남서울 컨트리클럽', 'name:en': 'Namseoul Country Club' }, 'Namseoul Country Club'), ['남서울 컨트리클럽']);
  assert.equal(notGolf({ leisure: 'golf_course', sport: 'disc_golf' }), true);
  assert.equal(notGolf({ leisure: 'golf_course', sport: 'golf;footgolf' }), false);
  const far = (id, name, lat, extra) => ({ type: 'way', id, bounds: { minlat: lat - 0.004, maxlat: lat + 0.004, minlon: 10 - 0.004, maxlon: 10 + 0.004 }, tags: { leisure: 'golf_course', name, ...extra } });
  const { rows, report } = build({ elements: [
    far(1, 'Golfclub Altötting', 48.0), far(2, 'Fußballgolf Altötting', 48.1), far(3, 'Minigolf am See', 48.2), far(4, 'Swingolf Hof', 48.3),
    far(5, '美唄パークゴルフ場', 43.3), far(6, '札幌ゴルフ倶楽部', 43.0, { 'name:en': 'Sapporo Golf Club' }), far(7, '○○ゴルフ練習場', 43.1),
    far(8, '파주 파크골프장', 37.7), far(9, 'Hyde Park Golf Club', 51.5), far(10, 'Golf de Lyon (fermé)', 45.7), far(11, 'Golf du Lac', 45.8, { sport: 'disc_golf' }),
  ] }, 'DE', [], '2026-12-13');
  assert.deepEqual(rows.map(r => r.name), ['Golfclub Altötting', 'Sapporo Golf Club', 'Hyde Park Golf Club']);
  assert.equal(rows[1].aka, '札幌ゴルフ倶楽部');
  assert.equal(report.left.length, 8);
});
