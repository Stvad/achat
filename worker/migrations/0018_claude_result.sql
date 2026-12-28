-- The message with a request's result, if it asked the owner only once the checks had passed (worker/claude/results.ts), so
-- that it can say later that the change is merged, and on which device that was approved.
ALTER TABLE claude_proposals ADD COLUMN result_id TEXT;
