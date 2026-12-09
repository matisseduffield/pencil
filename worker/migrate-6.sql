-- 9 December 2026: a search index for course names, so a search reads a few dozen rows instead of the whole
-- library (a search by name used to read every course: about 20,600 rows a time against D1's 5 million a day).
-- Only adds; nothing is changed or removed. The index keeps itself up to date (triggers below).
--   npx.cmd --yes wrangler@4 d1 execute pencil --remote --yes --file worker\migrate-6.sql --config worker\wrangler.toml
-- Note: a database with this index exports only with dump_options.compatibility = 'sqlite3_cli_only' (D1 docs),
-- or after `DROP TABLE course_find;` (put it back by running this file again).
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
INSERT INTO course_find (course_find) VALUES ('rebuild');
