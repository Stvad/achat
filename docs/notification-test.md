# The notification test

> **Status:** running since 2026-12-26. Read the results around 2027-01-08 ([issue 23](https://github.com/Stvad/achat/issues/23)).

iPhone web apps are reported to lose their subscriptions silently, so measure before relying on push. It shares one subscription with message notifications, and either can be turned off without the other. Anyone who turns on "Notification test", in Settings, gets four notifications a day for two weeks. The server records when each arrives and every time a subscription is lost. It involves no Matrix account or message.

Set up on 2026-12-26: the D1 database `achat`, its migrations, and the Worker secret `VAPID_PRIVATE_KEY` (made with `pnpm vapid`). Replacing that key ends every subscription.

On each iPhone, install achat to the home screen first. Then use the phones normally: opening the app all the time hides the problem, because that's when a lost subscription gets repaired.

`pnpm push:report` prints a line per device:

- **missed**: the push service accepted it a day or more ago and the phone never reported it. **waiting** is the same, but less than a day old.
- **refused**: the push service didn't take it. A few are errors on their side. All of them, from the start, means our key or signature is wrong.
- **lost**: `missing` and `replaced` were found by the app when it started, `refused` by the push service.
- A phone that is off or offline gets its pushes late, so ask the owner before blaming the platform for one bad delay. A median over a minute is the platform.

**Use native push, by wrapping the same web app in Capacitor, if** on any iPhone in normal use a subscription is lost without its owner doing anything, or more than 3 of the roughly 56 are missed. A messenger that goes quiet without saying so is worse than one with no notifications. If only delays are bad, look at whether they matter before deciding.

Afterwards, delete the test: `worker/deliveryTest.ts`, its tables and routes, `src/features/pushTest*`, and the report. The rest of the push code is for message notifications and stays.
