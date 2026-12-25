# 4. Which engine: matrix-js-sdk or Sable's Rust core

2026-12-26. **Open.** Recommendation: stay on matrix-js-sdk for now.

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
- From JavaScript, Sable's core can send, encrypt and read back an event type it doesn't know. Its live timeline leaves such messages out, even with hidden events on, so a plugin's own message type would need a Rust change to appear in a conversation. Unknown room state does appear.
- With matrix-js-sdk everything but the cryptography is JavaScript, so plugins could reach all of it.

## Why stay

The slowness that prompted this is mostly fixed, and the JavaScript engine is the one that can be changed at runtime, which is the point of the project. One person writes nearly all of Sable's core, so adopting it means being ready to own it.

## What would change this

- The first load on matrix.org still being painful, with nobody willing to wait it out once per device.
- Needing threads, search and accurate unread counts, and finding that building them costs more than owning a Rust fork.

`src/chat/api.ts` stays the only thing the interface depends on, so the engine underneath can still be replaced.
