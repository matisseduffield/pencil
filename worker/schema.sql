-- Pencil's course library. One Cloudflare D1 database, binding DB.
-- Nothing about a person is kept here: no accounts, no rounds, no scores, no names of players.
-- A database made before 30 November 2026 needs worker/migrate-2.sql run once before this file, one made before
-- 2 December 2026 worker/migrate-3.sql, one made before 3 December 2026 worker/migrate-4.sql, and one made before 9 December 2026 worker/migrate-5.sql.

-- A golf course. `data` is JSON: { name, par[], si[]|null, tees[{ name, dot, m[]|null, rating, slope }] }.
-- status: 'ok' is shown to everyone; 'new' was added by a player and waits to be confirmed (worker/agree.mjs:
-- a clean scan with its name printed, or the same course from two senders; so nobody can publish a rude name
-- alone); 'no' is hidden (turned down, a second copy of one confirmed, or a venue whose courses are listed
-- one by one instead).
-- who, proof: on a 'new' course only, the scrambled code of its sender (senderOf() in worker.mjs) and 1 if it
-- came from a clean scan whose printed name is its name. Cleared when it goes live.
-- src: where the course itself came from. 'user' typed in, 'scan' read from a card photo, 'osm' from
-- OpenStreetMap, 'seed' loaded by the owner.
-- find: the name as it is searched (searchKey in src/lib.js), with the course's other names and its town.
-- cc, place, website, aka: country code, town or suburb, the club's own website, other names (' | ' between).
-- card_src: where the pars, indexes and tees came from, which is not always where the course did.
--   'osm' the map, 'club' the club's own website (card_url is the page, card_at the day it was read),
--   'user' typed by a player, 'scan' a player's photo of the card. card_at is the day the card was put in.
-- osm: on a player's course, the unnamed drawing on the map it was matched to (a `spots` id), whose position
-- it took (worker/place.mjs). A later import leaves that drawing alone even if the map names it.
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
  created TEXT NOT NULL,
  find TEXT NOT NULL DEFAULT '',
  cc TEXT,
  place TEXT,
  website TEXT,
  aka TEXT,
  card_src TEXT,
  card_url TEXT,
  card_at TEXT,
  who TEXT,
  proof INTEGER NOT NULL DEFAULT 0,
  osm TEXT
);
CREATE INDEX IF NOT EXISTS courses_where ON courses (status, lat, lng);
CREATE INDEX IF NOT EXISTS courses_name ON courses (status, name_lc);

-- The search index for `find` (worker/migrate-6.sql): substrings of three letters or more, kept up to date by the
-- triggers, so a search by name reads a few dozen rows instead of every course.
CREATE VIRTUAL TABLE IF NOT EXISTS course_find USING fts5(find, content='courses', content_rowid='rowid', tokenize='trigram', columnsize=0);
CREATE TRIGGER IF NOT EXISTS course_find_add AFTER INSERT ON courses BEGIN
  INSERT INTO course_find (rowid, find) VALUES (new.rowid, new.find);
END;
CREATE TRIGGER IF NOT EXISTS course_find_drop AFTER DELETE ON courses BEGIN
  INSERT INTO course_find (course_find, rowid, find) VALUES ('delete', old.rowid, old.find);
END;
CREATE TRIGGER IF NOT EXISTS course_find_change AFTER UPDATE OF find ON courses BEGIN
  INSERT INTO course_find (course_find, rowid, find) VALUES ('delete', old.rowid, old.find);
  INSERT INTO course_find (rowid, find) VALUES (new.rowid, new.find);
END;

-- Every card a course has had. Whenever a course's card, name or status changes, or a course is removed,
-- what it was goes here first, so any change can be looked at and put back
-- (scripts/courses.mjs history | undo). The database does this itself, whoever makes the change.
CREATE TABLE IF NOT EXISTS history (
  n INTEGER PRIMARY KEY,
  course TEXT NOT NULL,
  at TEXT NOT NULL,
  name TEXT NOT NULL,
  holes INTEGER NOT NULL,
  data TEXT NOT NULL,
  status TEXT NOT NULL,
  src TEXT NOT NULL,
  card_src TEXT,
  card_url TEXT,
  card_at TEXT
);
CREATE INDEX IF NOT EXISTS history_course ON history (course, n);
CREATE TRIGGER IF NOT EXISTS courses_changed AFTER UPDATE ON courses
WHEN old.data IS NOT new.data OR old.status IS NOT new.status
BEGIN
  INSERT INTO history (course, at, name, holes, data, status, src, card_src, card_url, card_at)
  VALUES (old.id, datetime('now'), old.name, old.holes, old.data, old.status, old.src, old.card_src, old.card_url, old.card_at);
END;
CREATE TRIGGER IF NOT EXISTS courses_removed AFTER DELETE ON courses
BEGIN
  INSERT INTO history (course, at, name, holes, data, status, src, card_src, card_url, card_at)
  VALUES (old.id, datetime('now'), old.name, old.holes, old.data, old.status, old.src, old.card_src, old.card_url, old.card_at);
END;

-- A correction someone sent for a course that already has a card: the same JSON as `courses.data`. From
-- AUTO_FROM it carries its sender's scrambled code (`who`) and whether it came from a clean scan of the course's
-- own card (`proof`), and the library decides it (worker/agree.mjs); it is deleted once it has nothing left to
-- change, or after 90 days. The owner can still act by hand (scripts/courses.mjs fixes | accept | drop).
CREATE TABLE IF NOT EXISTS fixes (
  id TEXT PRIMARY KEY,
  course TEXT NOT NULL,
  data TEXT NOT NULL,
  created TEXT NOT NULL,
  who TEXT,
  proof INTEGER NOT NULL DEFAULT 0,
  how TEXT                               -- 'scan' when it was read off a photo, so the dashboard can say so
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

-- Golf courses drawn on OpenStreetMap with no name: only where they are, and their pars if the map has every
-- hole. Not shown to anyone. A course a player adds is matched to one to get its position (worker/place.mjs).
-- Filled for each country by scripts/osm-import.mjs; map data © OpenStreetMap contributors, ODbL.
CREATE TABLE IF NOT EXISTS spots (
  id TEXT PRIMARY KEY,
  cc TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  par TEXT
);
CREATE INDEX IF NOT EXISTS spots_where ON spots (lat, lng);

-- The world's cities and towns of about a thousand people or more: a name, a country and a position. Not shown
-- to anyone. A course a player adds that no drawing fits takes the place of one (worker/town.mjs). `key` is the
-- name as L.searchKey() makes it. Filled by scripts/towns.mjs; names and positions from GeoNames, CC BY 4.0.
CREATE TABLE IF NOT EXISTS towns (
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  cc TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS towns_key ON towns (key);
CREATE INDEX IF NOT EXISTS towns_where ON towns (lat, lng);

-- For the owner's dashboard (icant.golf/admin, worker/admin.mjs). Counts only: nothing here is about a person.
-- How many phones made each kind of request on a day, and how many requests: the nightly run adds up a finished
-- day's `limits` rows (whose scrambled codes are then deleted as before) into one row a kind.
CREATE TABLE IF NOT EXISTS daily (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  callers INTEGER NOT NULL,
  requests INTEGER NOT NULL,
  PRIMARY KEY (day, kind)
);
-- Downloads from the App Store ('apple') and Google Play ('play'), one row an app a day (worker/stores.mjs).
-- period is a day (YYYY-MM-DD), or for Apple's older months a whole month (YYYY-MM).
CREATE TABLE IF NOT EXISTS store_daily (
  store TEXT NOT NULL,
  app TEXT NOT NULL,
  name TEXT NOT NULL,
  period TEXT NOT NULL,
  installs INTEGER NOT NULL DEFAULT 0,
  redownloads INTEGER NOT NULL DEFAULT 0,
  updates INTEGER NOT NULL DEFAULT 0,
  uninstalls INTEGER NOT NULL DEFAULT 0,
  active INTEGER,
  PRIMARY KEY (store, app, period)
);
-- First downloads by country, from the same reports (Apple: one row an app, country and day or month; Play: a day).
CREATE TABLE IF NOT EXISTS store_country (
  store TEXT NOT NULL,
  app TEXT NOT NULL,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  period TEXT NOT NULL,
  installs INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (store, app, country, period)
);
-- Which store reports have been read (and when each store last worked, or why it did not).
CREATE TABLE IF NOT EXISTS store_seen (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- Error reports from the app and the server (worker: "Error reports"). One row per distinct error.
CREATE TABLE IF NOT EXISTS oops (
  key TEXT PRIMARY KEY,        -- first 20 hex of SHA-256 of side, platform, version, message, top stack line
  side TEXT NOT NULL,          -- app | server
  platform TEXT NOT NULL,      -- ios | android | web | server
  version TEXT NOT NULL,
  place TEXT NOT NULL,         -- the page, with any group link blanked
  message TEXT NOT NULL,
  stack TEXT NOT NULL,
  count INTEGER NOT NULL,
  first_at INTEGER NOT NULL,   -- ms since 1970
  last_at INTEGER NOT NULL
) WITHOUT ROWID;

-- The AI first look at what players send (worker/vet.mjs): one verdict a submission ('junk', 'real', 'unsure', or
-- 'owner' for the owner's own call), what was done about it, and a copy of a correction that was taken out.
CREATE TABLE IF NOT EXISTS vetting (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  verdict TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  acted TEXT,
  data TEXT,
  PRIMARY KEY (kind, id)
);
