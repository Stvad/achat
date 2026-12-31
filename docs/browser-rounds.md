# The browser tests every few hours

> **Status:** current, 2026-12-31. Why: [#808](https://github.com/Stvad/achat/issues/808).

`browser-round.yml` runs all browser tests every three hours, if `main` has changed since the last good round: once as they are, and once with the server's answers held back, in another way each time (`LATE=<number>`). It's for faults that may be live for some hours, and to find tests that aren't steady before they hold up somebody's change.

What fails is tried three more times on the same commit. The page of the run says for each: it failed each time again, or only now and then, and the command that repeats it. The log of its part ends with what happened, by seconds. The round only reads, so it writes no issue and tells nobody by itself.

## When it found something

Each round that found something has to be settled, also if the next one is good: that one holds answers back in another way, and may just not have hit it.

1. **Is it known?** Look through the open issues for the scenario's name.
2. **It failed each time again:** a change broke it, or, with `LATE`, the fault is older and nobody had held answers back in this way. So try the same command on the commit of the last good round first. If it fails there, too, go on as in 3. Otherwise `git log <last good round>..<this one>` names the few merges it can be. Try the scenario on the commits between, and tell the session or person whose change it was. If it does harm to somebody, such as with keys, messages or signing in, taking the change back comes first.
3. **It failed only now and then:** the test or achat relies on something being quick. The list of what happened shows it, mostly: something came at another moment than the test or achat took for granted. Bring it back with the number it names.
   - If a person with a slow connection would see something wrong, achat is at fault. Repair achat, with a fast test that fails without the repair.
   - If only the test took something for granted, have it wait for what it goes by. Never loosen what it checks, wait for a time, or just try again.
4. **A fault of achat that has to wait** gets an issue, and the scenario `export const failsLate = '<its address>'`, if it only fails with answers held back. The page of each round names what's left out for that. Take it out with the repair.
5. A repair is a pull request like any other. In it, run the scenario twenty times in both browsers, half of them with `LATE`: `LATE=1 node scripts/browser-test.mjs --only <scenario> --times 10`, and the same without.
