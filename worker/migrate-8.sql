-- 10 December 2026: the AI first look at what players send (worker/vet.mjs). Only adds a table.
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-8.sql --config worker\wrangler.toml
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
