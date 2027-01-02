# The rounds of all browser tests

> **Status:** current, 2026-12-31. Why: [#808](https://github.com/Stvad/achat/issues/808).

A scheduled Claude session in the cloud runs all browser tests every two hours, if `main` has something new: as they are, and in one of the two browsers, in turns, once more with the server's answers held back, in another way each time (`LATE=<number>`). That takes about 50 minutes on its own machine, so no change and no deploy waits for it. It's for faults that may be live for some hours, and to find tests that aren't steady before they hold up somebody's change. GitHub did this before, but starts what's due by the clock late or not at all, and has too few machines ([decision 16](decisions/0016-fast-requests.md)).

What fails is tried three more times on the same commit. Each scenario that failed gets an issue with the label `browser round`, or a comment if one is open for it: whether it failed each time again or only now and then, the command that repeats it, what came onto `main` since the last round in which it didn't fail (with answers held back, in the four hours before), and what happened before it failed, by seconds. That's the end of its log, because nobody but the owner can open the session that the issue links to. So leave the name in the quotes “…” of its title as it is, and close it once it's settled. If the round itself went wrong, or so much failed that no single change can be at fault, one issue says that.

What fails only with answers held back gets an issue of its own, “… with answers held back”. There are many of those at first, and the session "rock-solid tests" works through them (#808). For anything else that's new, the session of the round looks for the cause and offers a pull request.

## Doing a round

On the newest `main`, with Node 26, from the repository:

```bash
node scripts/whole-round.mjs /tmp/round
```

This installs what's needed, builds achat and goes on by itself. The command waits nine minutes at most and ends with `round: STILL RUNNING` and how far it is. The same again waits for more, until the last line is `round: PASS`, `round: FAIL`, or `round: BROKE OFF` if something ended it. Each round needs a folder of its own, outside of the repository. Except after `PASS` it names the command that writes the issues, which uses only `gh api`, because `gh` can do nothing else in a cloud session. Don't write issues for a round on your own computer: the logs in them have the names of its folders.

In a cloud session, the command also writes down how the round went, when it's over: on which commit, when, and what failed, also if all passed. That's in the text of [#1088](https://github.com/Stvad/achat/issues/1088), which has the last 24. If GitHub refuses that, the command says so, and the same again tries once more.

**If the rounds stop,** the next deploy notices (`scripts/rounds.mjs`): it opens an issue if something has been on `main` for more than six hours and no round since got through. One in which tests failed counts as well, because those have issues of their own. It doesn't count how long ago the last round was, because there's none while `main` stays as it is. If nothing is merged any more, nobody notices until the next merge.

On GitHub's machines, with two of them: `gh workflow run browser-round.yml`. From `main` it writes the same issues, but they name what came in the four hours before, and it isn't written down in #1088. The run is green also when tests failed, because the issues say so already, and red only if the round itself went wrong.

## What a change leaves to the round

A scenario says itself that a look in each round is enough, so about every two hours and up to three hours after a change, in one line in its own file with the reason: `export const everyFewHours = 'widths only'`. One without that line runs for every change, and so does a new one. It fits what does no harm within some hours: a fault that shows and loses nothing, or whose harm a fast test finds. If a step of it could give something away or lose something, that step first needs a fast test, or stays in a scenario that always runs.

Such a scenario still runs for a change that touches what it's about (`scripts/browser/selection.mjs`), and the log of each part says which ones and why:

- **its own file, and what that uses,** if at most five scenarios use it. So a helper of a few counts, and `fixture.mjs`, which all use, doesn't.
- **a file of achat's that at most five are linked to.** One is linked to a file if it runs something in it that at most three of the usual scenarios run, down to single branches. That's recorded, not written by hand (`scripts/browser/touched.json`). Now and then the browser says only that a function ran, in `sw.js` nearly always. Then every scenario counts that ran it, and none of the usual ones is taken to have noticed. The index of a folder counts for all that the folder does.
- **`key-fetching-login` runs for the four files that keep the login,** though many more go through these. So would any other whose name begins like that.
- **All run for what reaches every part of achat without saying which:** the engine (`engine/lock.json`), the packages (`pnpm-lock.yaml`), how achat is built (`vite.config.ts`) and the rules for its page (`public/_headers`). Also if nobody said since when, or the record is older than three weeks. One that isn't in the record runs until it is.

A change to anything else starts only those that always run. [Decision 16](decisions/0016-fast-requests.md#only-what-few-have-to-do-with) has what that saves and what it costs.

"Changed" means since the commit that a check compares with, which it names at the end of its title. A deploy counts on a check only if that commit is live by then (`scripts/already-checked.mjs`): what's only on `main` may have failed.

**What slips through until the next round:** whatever a change does to code that more than five scenarios are linked to, such as `public/sw.js`, `src/engine/worker.ts`, `engineChat.ts` or `Timeline.tsx`, unless one that always runs notices. How a stylesheet makes things look. A helper in `fixture.mjs` that only the others use, and that no longer works. A file that's newer than the record, or that isn't in it, such as the search worker. What only WebKit does, because only Chromium can be recorded. So name the scenarios that your change is about yourself, before you push: `pnpm quick reading search`.

**To record anew,** about once a week, or when many scenarios say that nobody recorded them: `gh workflow run browser-touched.yml`, about a quarter of an hour, then `node scripts/browser-touched.mjs <its number>`, and a pull request with what that wrote. If nobody does, files that are newer start nothing, and after three weeks all run again.

## What always runs

These stay, because the record of what a scenario is about can miss something, and a fault here would lock somebody out, lose keys or leave something behind:

| Scenario | What only this one would notice |
|---|---|
| `core` | That the parts fit together in a real page: signing in, unlocking with the recovery key, sending and reading, files, starting again |
| `away` | That no message is missing after being away for longer than one answer of the server tells of, with a browser's own storage, and that one tab at a time has the login |
| `erasing` | That signing out, or having it erased, leaves nothing in the browser's own storage |
| `verify` | That a new device gets its keys by comparing emoji, from achat and from another app, through all the screens. In Chromium also that two people can verify each other, and that there's no place to write once the identity of one of them has changed |
| `recovery-new` | That somebody new can make a recovery key, which then opens everything on another device, and that it's in no request, log or storage |
| `key-fetching` | That the way to the server's own page for signing in is open under the rules of the live address, and that achat goes on from there. That a login that runs out, as on matrix.org, is renewed in a real browser, by achat and by its service worker, and that both still work after it. That the keys can be deleted while the service worker asks the server |
| `signed-out` | That being signed out by the server loses neither messages nor keys, that the microphone goes off then, and that what's only in the page can be saved |
| `late-opening` | That signing out erases everything in WebKit, also when something opens the login at the last moment |
| `large-extensions` | That nothing of an extension that came as a file runs in a real page before somebody turns it on, and that all of its code is shown before that, however long it is |
| `half-deployed` | That achat opens although its script was missing at first. It runs hardly any of achat's code, so the record can't say when it's needed |
| `reminder-push` | That a reminder gets from achat through the Worker into a notification. The record knows nothing of the Worker |
| `two-sets` | That two sets of WebKit's processes see what the other has kept. The record is only of Chromium |

**About keys,** these stay in a browser, because they're about what the fast tests don't have: the real screens together with the real engine, a browser's own storage, and the service worker.
- `core`, `verify` and `recovery-new` are the three ways to get one's keys: the recovery key, comparing emoji, and making a recovery key in the first place.
- `keys-kept` sees that no key is lost when achat is closed before it's stored, with a browser's own storage.
- `key-fetching` and `key-fetching-login` are about the service worker, which reads keys and renews the login while achat is closed: with a browser's own locks and storage, when the worker is ended in the middle, and beside an achat that sleeps. What a renewal that comes late does to the login is tried without a browser, with the real engine (`renewals.test.ts`) and in any order (`scripts/login-orders.fuzz.test.mjs`).

All else about keys is tried with the real engine and without a browser (`recovery*.test.ts`, `comparing-*.test.ts`, `changedIdentity.test.ts` and `keysKept.test.ts` in `engine-tests/`), and for every change. Fourteen browser scenarios went for that ([#1080](https://github.com/Stvad/achat/pull/1080)). Where one had been written for a fault, that was put back, and a fast test noticed. Two of those had been the engine's own, so there the tests ran with the engine from before the repair. Three had been written for a whole feature, and got other faults.

So does each new one until somebody has looked where it belongs. `stored-login` is apart from all this: it's for a new engine.

## When it found something

Each issue has to be settled, also if the next round is good: that one holds answers back in another way, and may just not have hit it.

1. **Is it known?** Look through the other open issues for the scenario's name.
2. **It failed each time again:** a change broke it, or, with `LATE`, the fault is older and nobody had held answers back in this way. The issue names what came onto `main` since the last round in which it didn't fail, or in the four hours before if none is known, so start with the commit before the last of those. If nothing came since, no change broke it: go on as in 3. If it fails there, too, go on as in 3. Otherwise try the scenario on the merges between, and tell the session or person whose change it was. If it does harm to somebody, such as with keys, messages or signing in, taking the change back comes first.
3. **It failed only now and then:** the test or achat relies on something being quick. The list of what happened shows it, mostly: something came at another moment than the test or achat took for granted. Bring it back with the number it names.
   - If a person with a slow connection would see something wrong, achat is at fault. Repair achat, with a fast test that fails without the repair.
   - If only the test took something for granted, have it wait for what it goes by. Never loosen what it checks, wait for a time, or just try again.
4. **A fault of achat that has to wait** gets an issue, and the scenario `export const failsLate = '<its address>'`, if it only fails with answers held back. Each round names what's left out for that. Take it out with the repair.
5. A repair is a pull request like any other. In it, run the scenario twenty times in both browsers, half of them with `LATE`: `LATE=1 node scripts/browser-test.mjs --only <scenario> --times 10`, and the same without.
