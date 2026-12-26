# Roadmap

> **Status:** current, last checked against the code 2026-12-26.

## 1. A client we can install — in progress

- [x] Sign in with OAuth (matrix.org) or a password (servers without OAuth)
- [x] Encrypted rooms, with history unlocked by the recovery key
- [x] Set up recovery, get a new recovery key, or start over ([decision 13](decisions/0013-recovery-keys.md))
- [ ] Starting over tried with a test account on matrix.org, whose approval page our test server doesn't have
- [ ] Saving the recovery key tried on real phones: the password manager on Android, and the file on an iPhone
- [x] Text, links, images, video, voice messages with speed control, files
- [x] Shows edits and reactions
- [x] Installs as an app, opens offline, notices new versions
- [ ] Confirmed on a real iPhone and a real Android phone
- [x] Notifications about new messages (below)
- [ ] Confirmed that they arrive on real phones
- [x] Takes what other apps share, on Android ([how](architecture.md#sharing-into-achat))
- [ ] Confirmed on a real Android phone, with a link, a place from Google Maps, and photos
- [ ] On the iPhone, check that the room header stays visible while the keyboard is open
- [ ] Images on matrix.org load. If they don't, look at `connect-src` first: its signed-in media endpoint may redirect to another host

### Notifications

The app asks once, after signing in; later it's a switch below the room list. A notification names the room and says "New message". How it works and who learns what is in [architecture.md](architecture.md#notifications).

Tested against a real Synapse, a fake push service, and Chromium. Not tested: matrix.org calling the gateway, the real push services, and real phones, including whether an iPhone hides a notification that the app takes down at once because it's already open.

It doesn't show the message or its sender. The homeserver can't read them either, so the service worker would have to decrypt, and it can't safely open the encryption store while the app has it open. That's a separate step, and so is following each room's own notification settings in encrypted rooms: there the server can't tell a mention from any other message.

#### The delivery test

iPhone web apps are reported to lose their subscriptions silently, so measure before relying on push. It shares one subscription with message notifications, and either can be turned off without the other. Anyone who turns on "Notification test", below the room list, gets four notifications a day for two weeks. The server records when each arrives and every time a subscription is lost. It involves no Matrix account or message.

Set up on 2026-12-26: the D1 database `achat`, its migrations, and the Worker secret `VAPID_PRIVATE_KEY` (made with `pnpm vapid`). Replacing that key ends every subscription.

On each iPhone, install achat to the home screen first. Then use the phones normally: opening the app all the time hides the problem, because that's when a lost subscription gets repaired.

`pnpm push:report` prints a line per device:

- **missed**: the push service accepted it a day or more ago and the phone never reported it. **waiting** is the same, but less than a day old.
- **refused**: the push service didn't take it. A few are errors on their side. All of them, from the start, means our key or signature is wrong.
- **lost**: `missing` and `replaced` were found by the app when it started, `refused` by the push service.
- A phone that is off or offline gets its pushes late, so ask the owner before blaming the platform for one bad delay. A median over a minute is the platform.

**Use native push, by wrapping the same web app in Capacitor, if** on any iPhone in normal use a subscription is lost without its owner doing anything, or more than 3 of the roughly 56 are missed. A messenger that goes quiet without saying so is worse than one with no notifications. If only delays are bad, look at whether they matter before deciding.

Afterwards, delete the test: `worker/deliveryTest.ts`, its tables and routes, `src/features/pushTest*`, and the report. The rest of the push code is for message notifications and stays.

## 2. A client good enough to switch to

The engine already does nearly all of this, so it's mostly interface. Done: editing and deleting, who is in a room, messages that keep trying when the server is busy or the phone is offline, replies, reactions, mentions, formatted text, opening at the first unread message, read receipts and typing notices.

- **Talking:** done, but not tried on real phones. Left out: mentioning everyone, skin tones for emoji, and a view for threads, whose messages show in the room, marked.
- **Voice and media:** done, but not tried on real phones ([decision 6](decisions/0006-voice-and-media.md) says what to check). Left out: several photos as one message, and playing a video before all of it has arrived.
- **Locations:** done, but not tried on real phones ([decision 10](decisions/0010-locations.md)). Left out: sharing live from achat, and pictures of maps.
- **Rooms and people:** done, except changing roles, banning, managing spaces, and choosing a picture for yourself.
- **Trust:** verifying a person or a device by comparing emoji, seeing your devices.
- **Voice transcription:** version 1 works on the device, in English ([decision 5](decisions/0005-voice-transcription.md)). The model's own demo runs on an iPhone; achat with it hasn't been tried on a phone.

Calls only if someone misses them.

Before inviting friends: offer the source code in the app, which the engine's license requires (`engine/README.md`).

Own homeserver: staying on matrix.org for now (decided 2026-12-26). Decide again before inviting friends, because accounts can't move between servers and a server's name can never change.

The engine uses sliding sync, so the newest rooms show before the rest have loaded. Not yet measured with a large account on matrix.org. Pictures load when near the screen, as thumbnails where the sender gave one.

## 3. Changing it from inside

Two loops, because they have different costs:

- **Extensions** change your app or one room. Claude writes a small module against the chat API, your device compiles it, you approve it, and it runs. No deploy. Knowledge Medium already works this way, and its facet runtime is what achat is built on.
- **Core changes** go through a pull request with a preview link, like Just Write.

To settle before building:

- **What Claude sees.** Default nothing. Sharing is per message or per room, visible to everyone in the room, and revocable for the future. Whatever is shared goes to Anthropic's API and leaves the encrypted conversation; the interface has to say so.
- **Where the agent runs.** Someone's own machine keeps keys at home but has to be awake. A sandbox in the cloud is always on but must never hold keys.
- **How far to trust an extension.** One running in the page can read whatever the page can. Approval per device is fine for code you asked for. Code a friend sends into a room needs a sandboxed frame that gets only that room's API.
- **How extensions travel.** As encrypted room state or messages, pinned by content hash, so an approved extension can't change underneath you.
