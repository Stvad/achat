-- The message about a pull request stays the same one, and is edited each time that it asks anew. A new one is said only if
-- the owner had approved it and that no longer counts (worker/claude/owed.ts).
ALTER TABLE claude_proposals ADD COLUMN asks INTEGER NOT NULL DEFAULT 0; -- how often `offer_id` has begun to ask, so that an approval fits only what it was given for
ALTER TABLE claude_proposals ADD COLUMN owed_because TEXT;     -- why the owner's approval no longer counts, until they've heard that it takes another; finishes "because …"
ALTER TABLE claude_proposals ADD COLUMN owed_about TEXT;       -- what they had approved: `keyOf` in worker/claude/early.ts
ALTER TABLE claude_proposals ADD COLUMN owed_at INTEGER;       -- since when
ALTER TABLE claude_proposals ADD COLUMN owed_told_at INTEGER;  -- when they heard that it can't be approved again yet
-- The version before this one has promised a new message for these.
UPDATE claude_proposals SET result_id = NULL WHERE state = 'open' AND offer_id IS NULL AND reported IS NULL;
