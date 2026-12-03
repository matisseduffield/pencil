-- 3 December 2026: a course a player adds takes its position from an unnamed course on the map (worker/place.mjs).
-- Run once on a database made before then, after a backup:
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-4.sql --config worker\wrangler.toml
ALTER TABLE courses ADD COLUMN osm TEXT;
CREATE TABLE IF NOT EXISTS spots (
  id TEXT PRIMARY KEY,
  cc TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  par TEXT
);
CREATE INDEX IF NOT EXISTS spots_where ON spots (lat, lng);
