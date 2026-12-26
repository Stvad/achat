-- When to wake which device for a reminder (docs/decisions/0011-reminders.md). Which message it's about
-- is not in here, and must never be. Times are milliseconds since 1970.
CREATE TABLE reminders (
  id TEXT NOT NULL,         -- random, made by the app, the same on all of a person's devices
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  app_origin TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  PRIMARY KEY (id, endpoint)
) STRICT;
CREATE INDEX reminders_due ON reminders (due_at);
CREATE INDEX reminders_endpoint ON reminders (endpoint);
