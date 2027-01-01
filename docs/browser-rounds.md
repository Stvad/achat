# The rounds of all browser tests

> **Status:** current, 2026-12-31. Why: [#808](https://github.com/Stvad/achat/issues/808).

`browser-round.yml` runs all browser tests whenever something was put on `main`: as they are, and in one of the two browsers, mostly in turns, once more with the server's answers held back, in another way each time (`LATE=<number>`). That takes about an hour and twenty minutes on one machine; with two, [deploys would wait](decisions/0016-fast-requests.md). One round runs at a time. When the next one's turn comes and `main` has moved on, it ends at once, green, and leaves its changes to the round of the newest commit. So each commit has been through a round some three hours later at the latest, and with nothing new there's none. It doesn't go by the clock, because GitHub starts such runs late or not at all. It's for faults that may be live for some hours, and to find tests that aren't steady before they hold up somebody's change.

What fails is tried three more times on the same commit. Each scenario that failed gets an issue with the label `browser round`, or a comment if one is open for it: whether it failed each time again or only now and then, and the command that repeats it. So leave the name in the quotes “…” of its title as it is, and close it once it's settled. The page of the run has the same, and the log of its part ends with what happened, by seconds. The run is green also when tests failed, because the issue says so already. It's red only if the round itself went wrong, and an issue says that too. The next push brings another. To start one by hand: `gh workflow run browser-round.yml`. It waits for its turn too, and starts no session for what it finds.

A round that wrote a new issue also starts a Claude session in the cloud, which reads the open ones and offers a pull request. It's the one that looks into the nightly random tests ([fuzzing.md](fuzzing.md#when-one-fails)). What fails again while its issue is open starts none.

What fails only with answers held back gets an issue of its own, “… with answers held back”, and **for now it starts no session**: at first there will be many of those, and the session "rock-solid tests" works through them (#808). That ends once a whole day has passed without a new one. Then take out `mayWait` in `scripts/browser-round.mjs`.

## What a change leaves to the round

A scenario says itself that a look in each round is enough, in one line in its own file with the reason: `export const everyFewHours = 'widths only'`. One without that line runs for every change, and so does a new one. It fits what does no harm within some hours: a fault that shows and loses nothing, or whose harm a fast test finds. If a step of it could give something away or lose something, that step first needs a fast test, or stays in a scenario that always runs.

Such a scenario still runs for a change that may touch what it's about (`scripts/browser/selection.mjs`), and the log of each part says which ones and why:

- **its own file, and what that uses,**
- **a file of achat's in which it runs something that at most three of the usual scenarios run,** down to single branches. That's recorded, not written by hand (`scripts/browser/touched.json`). The index of a folder counts for all that the folder does. A file of which no scenario called anything needs none of them, unless it does something by itself or has a constant for others. That goes by the file as it was recorded: what a change adds to it at the top, and runs at once, isn't noticed.
- **In any doubt all run:** for what all tests are made of, such as `fixture.mjs`, for any stylesheet, the packages and the engine, for a file that's newer than the record or of which it isn't sure, and if nobody said since when, or the record is older than three weeks.

"Changed" means since the commit that a check compares with, which it names at the end of its title. A deploy counts on a check only if that commit is live by then (`scripts/already-checked.mjs`): what's only on `main` may have failed.

**What slips through until the next round:** a change to code that many scenarios run, with an effect that only one of those left out would notice, such as a few pixels. What only WebKit does, because only Chromium can be recorded: a file that's only for Safari looks as if nothing ran it. Code that a scenario runs only since it was changed, until it's recorded again: treating each changed one as unknown would cost more than half of the time that this saves, because most are changed within days. And what runs in the last moment before achat itself loads the page again.

**To record anew,** about once a week, or when many scenarios say that nobody recorded them: `gh workflow run browser-touched.yml`, about a quarter of an hour, then `node scripts/browser-touched.mjs <its number>`, and a pull request with what that wrote. If nobody does, nothing goes unchecked. All run again after three weeks, and checks take longer.

## When it found something

Each issue has to be settled, also if the next round is good: that one holds answers back in another way, and may just not have hit it.

1. **Is it known?** Look through the other open issues for the scenario's name.
2. **It failed each time again:** a change broke it, or, with `LATE`, the fault is older and nobody had held answers back in this way. So try the same command on the commit of the round before first. If it fails there, too, go on as in 3. Otherwise `git log <round before>..<this one>` names the few merges it can be. Try the scenario on the commits between, and tell the session or person whose change it was. If it does harm to somebody, such as with keys, messages or signing in, taking the change back comes first.
3. **It failed only now and then:** the test or achat relies on something being quick. The list of what happened shows it, mostly: something came at another moment than the test or achat took for granted. Bring it back with the number it names.
   - If a person with a slow connection would see something wrong, achat is at fault. Repair achat, with a fast test that fails without the repair.
   - If only the test took something for granted, have it wait for what it goes by. Never loosen what it checks, wait for a time, or just try again.
4. **A fault of achat that has to wait** gets an issue, and the scenario `export const failsLate = '<its address>'`, if it only fails with answers held back. The page of each round names what's left out for that. Take it out with the repair.
5. A repair is a pull request like any other. In it, run the scenario twenty times in both browsers, half of them with `LATE`: `LATE=1 node scripts/browser-test.mjs --only <scenario> --times 10`, and the same without.
