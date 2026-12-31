# Tests with the real engine, without a browser

> **Status:** current, 2026-12-31. Why: [#808](https://github.com/Stvad/achat/issues/808).

**Which kind of test?** Take the first that would have caught the fault:
1. **Stand-ins** (`pnpm test`): a function, or a screen with a made-up chat.
2. **The real engine** (`pnpm test:engine`): when it matters what the engine or the server really does.
3. **A browser** (`pnpm test:browser`): when it matters what's where on the screen, what has the focus, or what a browser does by itself.

## With the real engine

`pnpm test:engine [name]` runs `engine-tests/`: achat's chat layer (`src/chat`), what runs extensions, and its worker with the engine, both unchanged, against a real homeserver, with Bob's app on the other side. Most take one to three seconds.

- `people()` gives Alice, Bob and their room, as in the browser scenarios. `newRoom()` makes another.
- `open()` starts achat on a device of hers. `stop()` closes it as a person does, `cutOff()` as when the system ends it in the middle of anything. Then `open()` again is a restart: what's stored stays.
- `another()` is one more device of hers, `deviceOf(user)` one of anybody's, such as Bob's, and `phone.databases` what a device has stored.
- `comparing.ts` has what it takes to compare emoji, also with the other app, and `accounts.ts` people whose account has no keys yet.
- `phone.network.setOnline(false)` takes the connection away, also from requests under way. `phone.network.between` sees each request, and can hold it back, change it or refuse it. `network.ts` does the usual: `holdBack` for some requests, and `deafen` for what comes by itself.
- `extend(achat)` (`extending.ts`) runs extensions beside the chat, as the app does.
- Wait with `soon` for whatever comes by itself, and with `untilItHears()` before somebody adds a device that achat has to learn of.
- What the engine tells depends on what's open: `chat.messages(room)` opens a room, as its screen does.
- A test that fails lists what happened in it, by seconds: each request, and what each sync brought.

`world.ts` makes the page's part and the worker one script each, as they are, and gives each a small world with what a browser would: storage, locks, timers, network. `world.test.ts` checks that this is as strict as a browser where tests rely on it.

**What it can't show**
- How Safari's or Chromium's storage behaves. This one (`fake-indexeddb`) is in memory, and never fails or hangs by itself.
- The service worker, and what's on the screen.
- Searching in encrypted rooms, whose index has a worker of its own.
- Sending files: the engine's uploads need `XMLHttpRequest`, which isn't there yet.
- What a page may not see or load (CORS, the content security policy), and that a browser tells a page when it's hidden or closed.
