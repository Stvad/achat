-- The ✅s that a deploy was started for (docs/asking-claude.md). Whoever knows the id of one can have
-- it looked at again, which must not start another.
CREATE TABLE claude_deploys (
  approval TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL
) STRICT;
