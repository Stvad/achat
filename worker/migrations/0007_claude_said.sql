-- What sessions said in their threads, for the session after them (docs/asking-claude.md).
CREATE TABLE claude_said (
  run_id TEXT NOT NULL,
  said_id TEXT NOT NULL, -- the session's own, so that saying it again after a failure keeps it once
  text TEXT NOT NULL,
  said_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, said_id)
) STRICT;
