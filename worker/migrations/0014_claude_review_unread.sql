-- Since when GitHub hasn't said what an automatic review found in a pull request, though asked again and again.
-- Null if it did the last time. After a while the owner is asked without that, and hears so.
ALTER TABLE claude_proposals ADD COLUMN review_unread_at INTEGER;
