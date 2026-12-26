-- For requests that merge without anyone's ✅, and to say when a change is live (docs/asking-claude.md).
ALTER TABLE claude_runs ADD COLUMN look_because TEXT; -- why it waits for a ✅ whatever it changes; finishes "because …"
ALTER TABLE claude_runs ADD COLUMN merged_sha TEXT;
ALTER TABLE claude_runs ADD COLUMN merged_at INTEGER;
ALTER TABLE claude_runs ADD COLUMN live_at INTEGER;
ALTER TABLE claude_runs ADD COLUMN deploy_failed_at INTEGER; -- said that it isn't live, though it should be
