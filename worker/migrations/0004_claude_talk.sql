-- For talking with a session while it works (docs/asking-claude.md).
ALTER TABLE claude_runs ADD COLUMN key_hash TEXT;  -- of the key that its session calls us with
ALTER TABLE claude_runs ADD COLUMN answer_id TEXT; -- Claude's first answer, in which the steps show
ALTER TABLE claude_runs ADD COLUMN answer TEXT;    -- what it says without them
ALTER TABLE claude_runs ADD COLUMN steps TEXT NOT NULL DEFAULT '[]'; -- JSON: what the session said it's doing
ALTER TABLE claude_runs ADD COLUMN heard_at INTEGER; -- when the session last called
ALTER TABLE claude_runs ADD COLUMN stop_at INTEGER;  -- somebody told it to stop, and it doesn't know yet
ALTER TABLE claude_runs ADD COLUMN ended_at INTEGER; -- it no longer waits for anything
CREATE UNIQUE INDEX claude_runs_key ON claude_runs (key_hash);
-- What was written in the thread for a session that was there.
CREATE TABLE claude_follow_ups (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- in order, because a session says up to which one it has them
  run_id TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  sender TEXT NOT NULL,
  text TEXT NOT NULL,
  refers_to TEXT NOT NULL,   -- JSON: the texts of the messages it answers
  created_at INTEGER NOT NULL,
  taken_at INTEGER,          -- the session has it
  lost_at INTEGER            -- the session went away without it
) STRICT;
