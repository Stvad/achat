-- The two-week delivery test (docs/roadmap.md, Notifications). Times are milliseconds since 1970.
CREATE TABLE push_test_devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  app_origin TEXT NOT NULL,
  ends_at INTEGER NOT NULL,
  stopped_at INTEGER, -- turned off by its owner
  dead_at INTEGER     -- the subscription is gone; cleared when the device subscribes again
) STRICT;

CREATE TABLE push_test_pings (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES push_test_devices (id),
  sent_at INTEGER NOT NULL,
  status INTEGER,     -- the push service's answer; 0 if it didn't give one
  received_at INTEGER -- on the server's clock
) STRICT;

CREATE TABLE push_test_losses (
  device_id TEXT NOT NULL REFERENCES push_test_devices (id),
  at INTEGER NOT NULL,
  -- missing: the app started and found no subscription. replaced: it found a different one.
  -- refused: the push service said it no longer exists.
  kind TEXT NOT NULL CHECK (kind IN ('missing', 'replaced', 'refused'))
) STRICT;
