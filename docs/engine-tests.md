# Tests with the real engine, without a browser

> **Status:** current, 2027-01-01. Why: [#808](https://github.com/Stvad/achat/issues/808).

**Which kind of test?** Take the first that would have caught the fault:
1. **Stand-ins** (`pnpm test`): a function, or a screen with a made-up chat.
2. **The real engine** (`pnpm test:engine`): when it matters what the engine or the server really does.
3. **A browser** (`pnpm test:browser`): when it matters what's where on the screen, what has the focus, or what a browser does by itself.

## With the real engine

`pnpm test:engine [name]` runs `engine-tests/`: achat's chat layer (`src/chat`), what runs extensions, and its worker with the engine, both unchanged, against a real homeserver, with Bob's app on the other side. Most take one to three seconds.

- Requests reach the homeserver through a file, not over the network (`homeserver.ts`), and any other server is refused at once.
- Eight files run at once, and a process goes on with the next one. What files share runs only once in a process, so a `beforeEach` for all of them belongs into `watched.ts`. Vitest takes spies off in between. Anything else that a file changes for all, such as a global, it has to put back itself.
- There are two homeservers, and each process keeps to one (`homeserver.ts`). They don't wait for the disk.
- The engine is compiled once in each process, and each device makes its own from that (`world.ts`).
- A file takes as long as its tests one after the other, so one over about 20 seconds holds up its machine: put them in two. One that's short but waits long goes into the list in `spread.ts`, so that it begins early.
- `people()` gives Alice, Bob and their room, as in the browser scenarios. `newRoom()` makes another.
- `open()` starts achat on a device of hers. `stop()` closes it as a person does, `cutOff()` as when the system ends it in the middle of anything. Then `open()` again is a restart: what's stored stays.
- `phone.network.setOnline(false)` takes the connection away, also from requests under way. `phone.network.between` sees each request that goes out, and can hold it back, change it or answer it.
- `another()` is one more device of hers, `deviceOf(user)` one of anybody's, such as Bob's, and `phone.databases` what a device has stored.
- `comparing.ts` has what it takes to compare emoji, also with the other app, and `accounts.ts` people whose account has no keys yet.
- `phone.putClockOn(ms)` is as if so much time had passed, for achat's page: timers don't go off sooner, and the engine keeps its own time. `skip(ms)` lets the page's timers that wait for no longer than that go off now. The worker's go on as they are.
- `extend(achat)` (`extending.ts`) runs extensions beside the chat, as the app does.
- `together()` (`together.ts`) is for what goes from Alice to Bob, and what gets in its way. `sendingFiles()` (`sendingFiles.ts`) adds files.
- `network.ts` is for what the connection does: `hold` keeps requests of one kind waiting, `refusal` is a server's no, and `deafen` holds back everything that comes by itself. `fromElsewhere.ts` has people and invitations look as if they came from another server: there's only one, so nothing between servers is real.
- Before Bob writes something encrypted to a new device, wait with `untilBobKnowsIt`: the server has to have its keys, too. For Alice's other app it's `untilHerOtherAppKnowsIt`.
- The first notification of a new message comes some 6 seconds late without `unlock()`: the engine has no key for what Bob wrote before, and first tries to read that.
- Wait with `soon` for whatever comes by itself, and with `untilItHears()` before somebody adds a device that achat has to learn of.
- What the engine tells depends on what's open: `chat.messages(room)` opens a room, as its screen does.
- A new or changed one has to hold up in a crowd. In its pull request, GitHub runs its file again and again on three machines, ten at a time, for about a minute each. Here that's `pnpm test:engine:again origin/main`, for what's committed. When one fails now and then, find out why: the list of what happened is in the log.
- A test that fails lists what happened in it, by seconds: each request, also one that's held back, what each sync brought, and what achat asked the engine about messages and was told.

`world.ts` makes the page's part and the worker one script each, as they are, and gives each a small world with what a browser would: storage, locks, timers, network, uploads (`uploading.ts`). `world.test.ts` checks that this is as strict as a browser where tests rely on it.

**Where the time goes** (measured on GitHub on 2027-01-01, where a machine has four processors): nearly all of it is computing, about two thirds in the tests and one third in the homeservers. Before that day, all had one homeserver and mostly waited for it, a quarter of its time for the disk. What brought nothing: other settings for V8's compilers and memory, a newer Python for Synapse, a larger cache for its database, its presence or statistics off, and Alice's and Bob's other apps asking for news less often.

**What it can't show**
- How Safari's or Chromium's storage behaves. This one (`fake-indexeddb`) is in memory, and never fails or hangs by itself.
- The service worker, and what's on the screen.
- That the search index is on disk, and deleted with everything else: here it's only in memory.
- What a browser draws or plays: photos and films go out without a size, a small picture or a length.
- What a browser delivers in the background, or the service worker once achat is closed.
- What a page may not see or load (CORS, the content security policy), and that a browser tells a page when it's hidden or closed.
