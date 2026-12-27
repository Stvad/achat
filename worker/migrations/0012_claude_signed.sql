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
-- Open pull requests whose messages ask for a ✅ are looked at anew, and then the messages say what counts now
-- (`askedOf` in worker/claude/early.ts). In ten minutes, when this version is live.
UPDATE claude_proposals SET look_at = unixepoch() * 1000 + 600000, look_tries = 0 WHERE state = 'open';
