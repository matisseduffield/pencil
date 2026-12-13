-- 13 December 2026: the world's towns, so a course a player adds that no drawing on the map fits can take the
-- place of a town (worker/town.mjs). Only adds a table; scripts/towns.mjs fills it.
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-10.sql --config worker\wrangler.toml
CREATE TABLE IF NOT EXISTS towns (
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  cc TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS towns_key ON towns (key);
CREATE INDEX IF NOT EXISTS towns_where ON towns (lat, lng);
