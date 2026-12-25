# Roadmap

> **Status:** current, last checked against the code 2026-12-25.

## 1. A client we can install — in progress

- [x] Sign in with OAuth (matrix.org) or a password (servers without OAuth)
- [x] Encrypted rooms, with history unlocked by the recovery key
- [x] Text, links, images, video, voice messages with speed control, files
- [x] Shows edits and reactions
- [x] Installs as an app, opens offline, notices new versions
- [ ] Confirmed on a real iPhone and a real Android phone
- [ ] Notifications (below)
- [ ] On the iPhone, check that the room header stays visible while the keyboard is open
- [ ] Images on matrix.org load. If they don't, look at `connect-src` first: its signed-in media endpoint may redirect to another host

### Notifications

Matrix servers push by calling a gateway over HTTPS, so this needs a small Worker beside the static files:

1. The app subscribes to Web Push and registers a pusher on the homeserver with `format: event_id_only`. The subscription travels in the pusher's own `data`, so the gateway stores nothing.
2. The homeserver calls the Worker, which forwards the event id through Web Push. It never has message content or keys. It must only forward to known push services, or it becomes an open relay.
3. The service worker shows "New message". Showing the text means decrypting inside the service worker, which can't safely share the encryption store with an open app. Treat that as a separate step.

#### First: the delivery test

iPhone web apps are reported to lose their subscriptions silently, so measure before relying on push. The test is built; it runs once the steps below are done. Anyone who turns on "Notification test", below the room list, gets four notifications a day for two weeks. The server records when each arrives and every time a subscription is lost. It involves no Matrix account or message.

Setting it up, once, from a clean checkout. Deploys fail until step 1 is done:

1. `pnpm exec wrangler d1 create achat`, then put the id it prints in `wrangler.jsonc` and commit.
2. `pnpm exec wrangler d1 migrations apply DB --remote`
3. `pnpm deploy`
4. `pnpm vapid`, then `pnpm exec wrangler secret put VAPID_PRIVATE_KEY < .vapid-private-key`, then delete that file. Replacing the key later ends every subscription.

On each iPhone, install achat to the home screen first. Then use the phones normally: opening the app all the time hides the problem, because that's when a lost subscription gets repaired.

`pnpm push:report` prints a line per device:

- **missed**: the push service accepted it a day or more ago and the phone never reported it. **waiting** is the same, but less than a day old.
- **refused**: the push service didn't take it. A few are errors on their side. All of them, from the start, means our key or signature is wrong.
- **lost**: `missing` and `replaced` were found by the app when it started, `refused` by the push service.
- A phone that is off or offline gets its pushes late, so ask the owner before blaming the platform for one bad delay. A median over a minute is the platform.

**Use native push, by wrapping the same web app in Capacitor, if** on any iPhone in normal use a subscription is lost without its owner doing anything, or more than 3 of the roughly 56 are missed. A messenger that goes quiet without saying so is worse than one with no notifications. If only delays are bad, look at whether they matter before deciding. If the iPhones do well, build the gateway above.

Afterwards, delete the test: `worker/deliveryTest.ts`, its tables and routes, `src/features/pushTest*`, and the report. `worker/webpush.ts` and most of the push code in `public/sw.js` stay for the gateway.

## 2. A client good enough to switch to

In rough order: replies, sending reactions, editing and deleting, voice recording, threads, verifying by comparing emoji, formatted text, search, room and member management. Calls only if someone misses them.

Open question: speed with a large account. The app uses classic sync, which downloads every room before showing any. matrix.org also offers sliding sync, which doesn't. Measure with a real account before deciding. Images also download at full size, only when near the screen; thumbnails are the next step if rooms full of photos feel heavy.

## 3. Changing it from inside

Two loops, because they have different costs:

- **Extensions** change your app or one room. Claude writes a small module against the chat API, your device compiles it, you approve it, and it runs. No deploy. Knowledge Medium already works this way, and its facet runtime is what achat is built on.
- **Core changes** go through a pull request with a preview link, like Just Write.

To settle before building:

- **What Claude sees.** Default nothing. Sharing is per message or per room, visible to everyone in the room, and revocable for the future. Whatever is shared goes to Anthropic's API and leaves the encrypted conversation; the interface has to say so.
- **Where the agent runs.** Someone's own machine keeps keys at home but has to be awake. A sandbox in the cloud is always on but must never hold keys.
- **How far to trust an extension.** One running in the page can read whatever the page can. Approval per device is fine for code you asked for. Code a friend sends into a room needs a sandboxed frame that gets only that room's API.
- **How extensions travel.** As encrypted room state or messages, pinned by content hash, so an approved extension can't change underneath you.
