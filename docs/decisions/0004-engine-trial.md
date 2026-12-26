# 4. Which engine: matrix-js-sdk or Sable's Rust core

2026-12-26. **Accepted:** move to Sable's core, with our own interface (option 2). Built on the branch `rust-engine`, and live since 2026-12-26. `main` keeps the matrix-js-sdk version until the new one has proven itself on real phones.

## What was tried

Sable's Rust core (`sable-next`, 25 December 2026) built from source for the browser and driven from a bare page, against achat on matrix-js-sdk. Both used the same account on a local Synapse, with 80ms added to every request: 301 rooms, half of them encrypted, and an encrypted notes room whose 200 messages use 40 keys.

| | achat before | achat now | Sable's core |
|---|---|---|---|
| Sign in until rooms show | 2.3s | 2.3s | 1.6s (first 20 rooms) |
| Unlock with the recovery key | 0.9s | 0.9s | 4.4–5.4s |
| Then open the notes room | 5–11s | 0.3–0.5s | 0.1–0.6s |
| Reopen the app until rooms show | 1.4s | 0.9–1.4s | 0.4–0.6s |
| Engine download, compressed | 1.5 MB | 1.5 MB | 6.3 MB |

"Now" fetches a room's keys from the backup in one request (`fetchRoomKeys`). Times are from Chromium and WebKit on a Mac, one or two runs each. achat's include drawing the interface; Sable's don't.

Not measured: matrix.org, where preparing the first sync is probably most of the wait and Sable's kind of sync avoids it; phones; memory.

## Changing it

- Adding a method to the Rust core took about ten lines and a two-minute rebuild.
- From JavaScript, Sable's core can send, encrypt and read event types it doesn't know. With `hidden_events` on, it also delivers them live and decrypted, but in a separate `aggregations` list, so the interface has to place them in the conversation by time. The first test looked only at the main list and wrongly concluded that they were dropped.
- With matrix-js-sdk everything but the cryptography is JavaScript, so plugins could reach all of it.

## The options

1. **Stay on matrix-js-sdk.** Still actively maintained, but Element pays for it and is moving Element Web to the Rust SDK. No date, and nothing said about what follows for the JavaScript one.
2. **Sable's core, our interface.** Threads, search, unread counts, drafts and more already exist. One person writes nearly all of it, so expect to own a fork. AGPL: whoever gets the app can ask for its source.
3. **The official Rust SDK with Element's own bindings,** as in their Aurora experiment. A company behind it and less code to own, but it calls itself highly experimental, and we'd build much of what Sable's core adds.

## Why move, and why now

It is where the ecosystem is going, and there's little to migrate yet: one user, and a small interface. Moving means signing in again on every device.

What it costs: a bigger download, slower unlocking, and a Rust toolchain for changes to the engine.

## How the layers would work

The SDK and Sable's code are compiled into one file, and TypeScript reaches only what that file exposes. Two engines can't run side by side on one account's keys. So when something is too rigid, in this order:

1. Build it in TypeScript from the general calls: raw events, room state, account data, sending any event type.
2. If a general call is missing, add one in a crate of our own, compiled in beside Sable's.
3. Change Sable's code in our fork only when neither works, and send general fixes back.

`src/chat/api.ts` stays the only thing the interface depends on, so the engine underneath can still be replaced.
