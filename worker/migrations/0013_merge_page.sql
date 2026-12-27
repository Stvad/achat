-- The page for merging has an address of its own, and passkeys belong to an address. So those made for the one before
-- count no more, and what was approved with them doesn't either. `pnpm merge:device` lets the first one in again.
DELETE FROM merge_passkeys;
DELETE FROM merge_invitations;
-- Messages with a link to the address before are said anew (`askedOf` in worker/claude/early.ts). In ten minutes, when
-- this version is live.
UPDATE claude_proposals SET look_at = unixepoch() * 1000 + 600000, look_tries = 0 WHERE state = 'open';
