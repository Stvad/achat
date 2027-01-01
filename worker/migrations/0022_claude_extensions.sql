-- An extension that came as a file (shared/codeFile.ts) is kept beside the pictures, and sessions ask for it by its number, too. With the
-- hash of its code, which says that it's one, and by which a session knows that it got the right one. Null for a picture.
ALTER TABLE claude_pictures ADD COLUMN hash TEXT;
