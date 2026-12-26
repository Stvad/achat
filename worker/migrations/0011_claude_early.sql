-- Approvals given while the checks still run. Each is for exactly what was approved, and is gone once
-- it was merged or no longer counts.
CREATE TABLE claude_approvals (
  id TEXT PRIMARY KEY,     -- the reaction
  message_id TEXT NOT NULL, -- what it was put on
  person TEXT NOT NULL,
  at INTEGER NOT NULL,     -- by the homeserver's clock
  pull INTEGER NOT NULL,   -- from here on: `Approved` in merge/door.ts
  sha TEXT NOT NULL,
  changes TEXT NOT NULL,
  words TEXT NOT NULL
) STRICT;
CREATE INDEX claude_approvals_by_pull ON claude_approvals (pull);
ALTER TABLE claude_proposals ADD COLUMN offer_id TEXT; -- the message that asked for a ✅ early, for as long as it counts
ALTER TABLE claude_proposals ADD COLUMN offers INTEGER NOT NULL DEFAULT 0; -- how many there were
