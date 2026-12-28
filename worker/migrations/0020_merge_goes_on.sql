-- What a passkey signed is noted in the same step as that its signature is used, so that it's done also if the page is
-- closed or the Worker stopped (merge/orders.ts). An approval to merge has `approved`. Rows go after a day.
ALTER TABLE merge_used ADD COLUMN approved TEXT;     -- what may be merged, as JSON: `Approved` in merge/door.ts
ALTER TABLE merge_used ADD COLUMN passkey TEXT;      -- whose signature that is; it counts only while that is in merge_passkeys
ALTER TABLE merge_used ADD COLUMN at INTEGER;        -- when it came
ALTER TABLE merge_used ADD COLUMN taken_at INTEGER;  -- when somebody began to work on it; after a minute, somebody else may
ALTER TABLE merge_used ADD COLUMN after_id TEXT;     -- the last thing in the room when it was given, if that's known
ALTER TABLE merge_used ADD COLUMN asked_in TEXT;     -- which message had asked for it by then: `askedIn` in worker/claude/early.ts
ALTER TABLE merge_used ADD COLUMN ended_at INTEGER;  -- it's merged, or waits for its checks (claude_signed), or `words` say why not
ALTER TABLE merge_used ADD COLUMN words TEXT;        -- what the owner has to hear of
ALTER TABLE merge_used ADD COLUMN heard_at INTEGER;  -- the page has shown them those words, or the chat has
