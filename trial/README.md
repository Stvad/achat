# Trial: the text of a message whose key came while achat was closed

**Status: a trial for [#24](https://github.com/Stvad/achat/issues/24), 28 December 2026. Nothing in achat loads this folder, and it isn't for `main` as it is.**

- `peek.js` asks the server for key messages from the position that the engine has stored. The server deletes only what's before that, so the engine still gets all of them later. It decrypts in memory and writes nothing to the key store.
- `login.js` renews the login for that, one at a time, and saves the new one before using it. An engine that starts meanwhile waits (`untilLoginIsFree` in `src/engine/soleTab.ts`, the only change outside of the trial).
- `engine.js` is the other way, for comparison: the whole engine in the service worker.
- `worker.js` puts them together, and answers the tests.

After `pnpm build`:

```bash
node scripts/browser-test.mjs --only peek --only peek-breaking --only peek-old --only peek-guards
node trial/measure.mjs chromium --cpu 4
```

`BREAK=<names>` takes guards away (`BREAKS` in `scripts/browser/trialWorker.mjs`). Then these fail, in Chromium with `ROUNDS=0`: `peek-breaking` without `look`, or without `lock,before,after`. `peek-old` without `before,compare` or `before,after`. `peek-guards` without `store`, `sender`, `identity` or `close`. The guards of the login partly cover for each other, so taking one of those alone can go unnoticed. Three checks in `peek.js` have no test: that the message was meant for this device, that the key has the id it should, and the key's own signature.

**Not tried:** a phone, a real push, matrix.org's login server (`scripts/browser/authServer.mjs` stands in for it, by the rules in its source), 300 rooms, a long backlog. The service worker is asked by a test page. WebKit was measured at full speed only.

**It stays at "New message"** when the key comes later than the message, when more than 100 messages between devices wait, for the first key of a new session between two devices, and for a sender whose device the engine hasn't linked to them yet.
