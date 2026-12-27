-- What the owner approved with a passkey while the checks still run, for as long as the message that asks
-- for it counts. `claude_approvals` was for ✅ and isn't used any more. It stays for now, because the version
-- before this one reads it until this one is live.
CREATE TABLE claude_signed (
  pull INTEGER PRIMARY KEY,
  message_id TEXT NOT NULL, -- the message that asks
  passkey TEXT NOT NULL,    -- it counts only while that is in merge_passkeys
  about TEXT NOT NULL,      -- what was approved: `keyOf` in worker/claude/early.ts
  after_id TEXT NOT NULL    -- the last thing in the room by then: what's written after it may be an objection
) STRICT;
