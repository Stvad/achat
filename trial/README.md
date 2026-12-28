# Trial: the text of a message whose key came while achat was closed

**Status: a trial for [#24](https://github.com/Stvad/achat/issues/24), 28 December 2026. Nothing in achat loads this folder, and it isn't for `main` as it is.**

- `peek.js` asks the server for key messages from the position that the engine has stored. The server deletes only what's before that, so the engine still gets all of them later. It decrypts in memory and writes nothing to the key store.
- `login.js` renews the login for that, one at a time, and saves the new one before using it. An engine that starts meanwhile waits (`untilLoginIsFree` in `src/engine/soleTab.ts`, the only change outside of the trial).
- `engine.js` is the other way, for comparison: the whole engine in the service worker.
- `worker.js` puts them together, and answers the tests.

After `pnpm build`:

```bash
node scripts/browser-test.mjs --only peek --only peek-breaking --only peek-old
BREAK=look ROUNDS=0 node scripts/browser-test.mjs chromium --only peek-breaking   # without a guard it has to fail
node trial/measure.mjs chromium --cpu 4
```

`scripts/browser/authServer.mjs` stands in for matrix.org's login server, by the rules read in its source. It wasn't tried with the real one.
