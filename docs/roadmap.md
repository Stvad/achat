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

Before relying on it, run the two-week delivery test: a few pushes a day to several phones, logging what arrives and how late. iPhone web apps are reported to lose subscriptions silently. If that shows up here, wrap the same web app in Capacitor and use native push.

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
