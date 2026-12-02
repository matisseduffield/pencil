-- 2 December 2026: the library decides corrections and new courses itself (worker/agree.mjs). Run once on a
-- database made before then, after a backup:
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-3.sql --config worker\wrangler.toml
ALTER TABLE courses ADD COLUMN who TEXT;
ALTER TABLE courses ADD COLUMN proof INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixes ADD COLUMN who TEXT;
ALTER TABLE fixes ADD COLUMN proof INTEGER NOT NULL DEFAULT 0;
