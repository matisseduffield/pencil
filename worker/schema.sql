-- Pencil's course library. One Cloudflare D1 database, binding DB.
-- Nothing about a person is kept here: no accounts, no rounds, no scores, no names of players.

-- A golf course. `data` is JSON: { name, par[], si[]|null, tees[{ name, dot, m[]|null, rating, slope }] }.
-- status: 'ok' is shown to everyone; 'new' was typed in by someone and waits for the owner to approve it
-- (so nobody can publish a rude name); 'no' was turned down.
-- src: 'user' typed in, 'scan' read from a card photo, 'osm' from OpenStreetMap, 'seed' loaded by the owner.
CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_lc TEXT NOT NULL,
  holes INTEGER NOT NULL,
  lat REAL,
  lng REAL,
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  src TEXT NOT NULL DEFAULT 'user',
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS courses_where ON courses (status, lat, lng);
CREATE INDEX IF NOT EXISTS courses_name ON courses (status, name_lc);

-- A correction someone sent for a course that already has a card, or a change to a course still waiting to
-- be approved: the same JSON as `courses.data`. It changes nothing until the owner accepts it
-- (scripts/courses.mjs fixes | accept | drop).
CREATE TABLE IF NOT EXISTS fixes (
  id TEXT PRIMARY KEY,
  course TEXT NOT NULL,
  data TEXT NOT NULL,
  created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS fixes_course ON fixes (course);

-- Counting requests so one phone cannot flood the library or run up the card-scanning bill.
-- `key` is the kind of request and a scrambled form of the caller's IP address for that day
-- (see fingerprint() in worker.mjs); 'scan:all' counts every scan. Rows older than two days are deleted nightly.
CREATE TABLE IF NOT EXISTS limits (
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (key, day)
);

-- One row: the random secret mixed into those scrambled addresses, made the first time it is needed.
CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
