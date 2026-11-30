-- Run once on a course library made before 30 November 2026, then run schema.sql (which adds the history
-- table and the two triggers that fill it). It only adds: no course is changed or removed.
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-2.sql --config worker\wrangler.toml
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\schema.sql --config worker\wrangler.toml
ALTER TABLE courses ADD COLUMN find TEXT NOT NULL DEFAULT '';
ALTER TABLE courses ADD COLUMN cc TEXT;
ALTER TABLE courses ADD COLUMN place TEXT;
ALTER TABLE courses ADD COLUMN website TEXT;
ALTER TABLE courses ADD COLUMN aka TEXT;
ALTER TABLE courses ADD COLUMN card_src TEXT;
ALTER TABLE courses ADD COLUMN card_url TEXT;
ALTER TABLE courses ADD COLUMN card_at TEXT;
-- Until the next import writes the proper search text, the name in small letters stands in for it.
UPDATE courses SET find = name_lc WHERE find = '';
-- Where each card already in the library came from.
UPDATE courses SET card_src = CASE WHEN src LIKE '%+%' OR src IN ('user', 'seed') THEN 'user' WHEN src = 'scan' THEN 'scan' ELSE 'osm' END, card_at = created
  WHERE holes > 0 AND card_src IS NULL;
