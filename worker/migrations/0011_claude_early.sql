-- Each ✅ given while the checks still run, for as long as the message that it's on counts.
CREATE TABLE claude_approvals (
  id TEXT PRIMARY KEY,      -- the reaction
  pull INTEGER NOT NULL,
  message_id TEXT NOT NULL, -- what it was put on
  person TEXT NOT NULL,
  at INTEGER NOT NULL,      -- by the homeserver's clock
  about TEXT NOT NULL       -- what was approved: `keyOf` in worker/claude/early.ts
) STRICT;
CREATE INDEX claude_approvals_by_pull ON claude_approvals (pull);
ALTER TABLE claude_proposals ADD COLUMN offer_id TEXT;      -- the message that asks for a ✅ since before the checks passed
ALTER TABLE claude_proposals ADD COLUMN ended_because TEXT; -- it no longer counts, but perhaps the chat hasn't heard yet
