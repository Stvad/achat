-- The page for merging has an address of its own, and passkeys belong to an address. So those made for the one before
-- count no more, and what was approved with them doesn't either: those messages end and say why, and new ones ask.
-- `pnpm merge:device` lets the first one in again.
UPDATE claude_proposals SET ended_because = 'the page for merging is at another address now'
  WHERE state = 'open' AND offer_id IS NOT NULL AND ended_because IS NULL AND number IN (SELECT pull FROM claude_signed);
DELETE FROM merge_passkeys;
DELETE FROM merge_invitations;
-- Messages with a link to the address before are said anew (`askedOf` in worker/claude/early.ts). In ten minutes, when
-- this version is live.
UPDATE claude_proposals SET look_at = unixepoch() * 1000 + 600000, look_tries = 0 WHERE state = 'open';
