-- When to wake which device for a reminder (docs/decisions/0011-reminders.md). Which message it's about
-- is not in here, and must never be. Times are milliseconds since 1970.
CREATE TABLE reminder_devices (
  list TEXT NOT NULL,       -- random, made by the app, the same on all of a person's devices
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  app_origin TEXT NOT NULL,
  revision INTEGER NOT NULL, -- the newest that any device of this list has sent
  PRIMARY KEY (list, endpoint)
) STRICT;

CREATE TABLE reminders (
  list TEXT NOT NULL,
  id TEXT NOT NULL,         -- random as well
  endpoint TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  tried_at INTEGER,         -- when the push service last had trouble with it
  PRIMARY KEY (list, id, endpoint)
) STRICT;
CREATE INDEX reminders_due ON reminders (due_at);
