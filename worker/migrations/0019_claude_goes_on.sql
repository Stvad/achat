-- 1 if the session ended a turn with these words while something that it had started still ran. Then they aren't what came of the
-- request (`open` in worker/claude/runs.ts).
ALTER TABLE claude_said ADD COLUMN goes_on INTEGER NOT NULL DEFAULT 0;
