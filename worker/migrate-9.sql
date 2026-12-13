-- 13 December 2026: a correction says whether it was scanned or typed, so the dashboard's Scanned list has it.
-- Only adds a column.
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-9.sql --config worker\wrangler.toml
ALTER TABLE fixes ADD COLUMN how TEXT;
