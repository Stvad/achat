# Tests with the real engine, without a browser

> **Status:** current, 2026-12-31. Why: [#808](https://github.com/Stvad/achat/issues/808).

`pnpm test:engine [name]` runs `engine-tests/`: achat's chat layer (`src/chat`) and its worker with the engine, both unchanged, against a real homeserver, with Bob's app on the other side. A start takes a fraction of a second, so most tests take one to three.

`people()` gives Alice, Bob and their room, as in the browser scenarios, and `open()` starts achat on a device of hers. Closing it with `stop()` and opening it again is a restart: what's stored stays. `setOnline(false)` takes the connection away, and `phone.network.between` sees each request and can hold it back, change it or refuse it. Wait with `soon` for whatever comes by itself.

How it works (`world.ts`): the page's part and the worker are each made into one script, as they are. Each script gets a small world of its own with what a browser would give it: storage, locks, timers, network. The storage and the locks belong to the device.

**What it can't show**
- How Safari's or Chromium's storage behaves. The one here is `fake-indexeddb`, in memory, and it never fails or hangs by itself.
- What the service worker does, and what's on the screen.
- Searching in encrypted rooms, whose index has a worker of its own.
- A worker that a phone froze or ended in the middle of a step: here its timers and requests end, but a step that has begun goes on to its end.

**Which kind of test?** The first of these that can fail for the fault:
1. A function or a screen with stand-ins (`pnpm test`).
2. The chat layer with the real engine: when it matters what the engine or the server really does.
3. A browser: when it matters what's where on the screen, what has the focus, or what a browser does by itself.
