-- For talking with a session while it works (docs/asking-claude.md).
ALTER TABLE claude_runs ADD COLUMN key_hash TEXT;  -- of the key that its session calls us with
ALTER TABLE claude_runs ADD COLUMN answer_id TEXT; -- Claude's first answer, in which the steps show
ALTER TABLE claude_runs ADD COLUMN answer TEXT;    -- what it says without them
ALTER TABLE claude_runs ADD COLUMN steps TEXT NOT NULL DEFAULT '[]'; -- JSON: what the session said it's doing
ALTER TABLE claude_runs ADD COLUMN asked_at INTEGER; -- when the message that asked was written, by its homeserver's clock
ALTER TABLE claude_runs ADD COLUMN active_at INTEGER; -- when anything last happened with it
ALTER TABLE claude_runs ADD COLUMN said_at INTEGER;  -- when words of its session were last posted
ALTER TABLE claude_runs ADD COLUMN heard_at INTEGER; -- when the session last called
ALTER TABLE claude_runs ADD COLUMN written_at INTEGER; -- when somebody who may ask last wrote in its thread, by the homeserver's clock
ALTER TABLE claude_runs ADD COLUMN stop_at INTEGER;  -- somebody told it to stop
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
  written_at INTEGER NOT NULL, -- by the homeserver's clock, as in claude_runs
  settled_at INTEGER,        -- the session has it, or never will, and whoever wrote it knows
  was_lost INTEGER NOT NULL DEFAULT 0 -- 1 if it never will
) STRICT;
