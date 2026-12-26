-- The notification test is over, and with it the names and push addresses it kept. For a moment the
-- version before this one still runs: only the test's own requests fail then, and nothing waits for them.
DROP TABLE push_test_losses;
DROP TABLE push_test_pings;
DROP TABLE push_test_devices;
