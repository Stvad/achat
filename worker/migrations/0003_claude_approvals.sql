-- The ✅ that a request was merged on. The deploy job checks it again by itself (deploy/deploy.mjs).
ALTER TABLE claude_runs ADD COLUMN approved_by TEXT;
