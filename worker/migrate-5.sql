-- 9 December 2026: tables for the owner's dashboard (worker/admin.mjs). Only adds; nothing is changed or removed.
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-5.sql --config worker\wrangler.toml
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
