-- 1 if it was said by somebody else than who asked or the owner, or as an answer to another person. Its session hears it,
-- but it closes no question and starts nothing.
ALTER TABLE claude_follow_ups ADD COLUMN is_aside INTEGER NOT NULL DEFAULT 0;
-- For those by somebody else: 1 if they could ask for something themselves when they wrote it, so that it can change what is built.
ALTER TABLE claude_follow_ups ADD COLUMN may_steer INTEGER NOT NULL DEFAULT 0;
