-- 1 for what somebody else than whoever asked or the owner wrote, or what was said to another person: the session hears it, but it
-- closes no question and starts nothing. Whose it is stands at the beginning of the text, so that no version hands it over without.
ALTER TABLE claude_follow_ups ADD COLUMN is_aside INTEGER NOT NULL DEFAULT 0;
