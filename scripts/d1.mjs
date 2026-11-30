// A stand-in for Cloudflare D1 on this computer: the same prepare/bind/first/all/run calls over an
// in-memory SQLite database. Used by the tests and by dev.mjs. Nothing here touches the network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import L from '../src/lib.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function memoryDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.join(here, '../worker/schema.sql'), 'utf8'));
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: db.prepare(sql).run(...args) }),
  });
  return { prepare: sql => statement(sql), raw: db };
}

// Put approved courses straight into a database made by memoryDb().
export function seed(DB, courses) {
  const put = DB.raw.prepare("INSERT INTO courses (id, name, name_lc, find, holes, lat, lng, data, status, src, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed', '2026-11-29')");
  for (const c of courses) {
    put.run(c.id, c.name, c.name.toLowerCase(), L.searchKey(c.name + ' ' + (c.aka || '')), c.par.length, c.lat ?? null, c.lng ?? null,
      JSON.stringify({ name: c.name, par: c.par, si: c.si ?? null, tees: c.tees ?? [{ name: '', dot: '#EAEAEA', m: null, rating: null, slope: null }] }), c.status ?? 'ok');
  }
}

// A handful of made-up courses around Adelaide for looking at the app.
export const DEMO_COURSES = [
  { id: 'riverside0000000', name: 'Riverside', par: [4,4,3,5,4,4,3,4,5,4,3,5,4,4,3,4,4,5], si: [7,11,15,3,1,9,17,5,13,8,16,2,6,12,18,4,10,14], lat: -34.905, lng: 138.585,
    tees: [['Back', '#5B8DEF', 1, 71.2, 128], ['Middle', '#EAEAEA', 0.935, 69.4, 123], ['Front', '#E5604D', 0.82, 66.8, 116]].map(t => ({
      name: t[0], dot: t[1], rating: t[3], slope: t[4],
      m: [371,348,162,489,402,355,158,377,512,365,171,498,384,341,149,396,362,521].map(v => Math.round(v * t[2])) })) },
  { id: 'lakeside00000000', name: 'Lakeside', par: [5,4,4,3,4,5,4,3,4,4,4,3,5,4,4,3,5,4], lat: -34.87, lng: 138.52 },
  { id: 'highfield0000000', name: 'Highfield', par: [4,3,4,5,4,4,3,4,4,4,4,3,5,4,4,3,4,5], lat: -34.96, lng: 138.61 },
  { id: 'oldquarry0000000', name: 'Old Quarry', par: [4,3,4,4,5,3,4,4,4], lat: -34.99, lng: 138.65 },
  { id: 'bayview000000000', name: 'Bayview', par: [4,5,3,4,4,4,3,5,4,4,4,3,5,4,4,3,4,5], lat: -35.02, lng: 138.51 },
  { id: 'kingsmead0000000', name: 'Kingsmead', par: [4,4,3,4,4,3,4,5,4,4,3,4,4,4,3,4,5,4], lat: -34.80, lng: 138.68 },
  { id: 'westgate00000000', name: 'Westgate', par: [4,4,5,3,4,4,3,4,5,4,5,3,4,4,4,3,4,5], lat: -34.75, lng: 138.49 },
];
