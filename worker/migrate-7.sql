-- 9 December 2026: error reports from the app and this Worker (worker/oops.mjs). Only adds a table.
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
