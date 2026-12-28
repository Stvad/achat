-- The pictures of a request's change that were posted in its thread (worker/claude/screenshots.ts), so that each is posted
-- again only when it has changed.
CREATE TABLE claude_shown (
  run_id TEXT NOT NULL,
  name TEXT NOT NULL,
  blob TEXT NOT NULL,   -- Git's name for what was posted last, after a ? if that isn't certain
  nth INTEGER NOT NULL, -- how many of that name were posted
  PRIMARY KEY (run_id, name)
) STRICT;
-- When its session last had us look for pictures.
ALTER TABLE claude_runs ADD COLUMN looked_at INTEGER;
