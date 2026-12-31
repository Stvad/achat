# Random tests

> **Status:** current, last checked against the code 2026-12-26.

Files named `*.fuzz.test.ts` check rules against made-up cases, with [fast-check](https://fast-check.dev). When a case breaks a rule, fast-check looks for the smallest one that does. They cover what's intricate and what reads other people's data, where nobody thinks of every example.

| | Cases | Time |
|---|---|---|
| `pnpm test`, and so `pnpm check` | The same few each time, so it can't fail at random | A second or two in all |
| `pnpm fuzz [files]` | New ones | 15 seconds a rule, or `FUZZ_TIME_MS`. Two files at a time |
| Every night on GitHub (`fuzz-nightly.yml`) | New ones | 20 seconds a rule, and two minutes for the ones about tabs, on five machines at once. Each test that fails gets an issue |

## When one fails

The nightly run opens an issue with the test's name in its title and the label `fuzz`. If one is open for that test, it gets a comment instead. So reword a title as you like, but leave the name in its quotes “…” as it is, and close the issue once it's settled. After such a night the workflow also starts a Claude session in the cloud, which reads the open issues and offers a pull request. Its address and token are secrets of the environment `fuzz-triage`, which only `main` can use. Without them nothing is started.

The report names a seed and a path. This runs that one case, and stops there:

```bash
FUZZ_SEED=<seed> FUZZ_PATH="<path>" pnpm vitest run <file> -t "<name of the test>"
```

`-t` matters: a path fits only the rule it came from. Without `FUZZ_PATH` it runs the whole round again, which helps if the single case passes. Then something in the test isn't decided by the case, such as the clock or `Math.random`, and that's what to fix first.

“Property interrupted” means that a round took more than a minute. “Property timeout” means that one case took more than 30 seconds. If it never ended, the random tests after it in the same file were skipped, so begin with that one. It can have come up while another failing case was made smaller: the first number of the path alone runs that other one.

Find out which is wrong, the code or the rule. Never loosen a rule only to make it pass. A bug gets a fix and an ordinary test with a name, because the next change to the generator makes different cases of the same seed.

## Adding one

```ts
fuzz('reads back every link it makes', 200, fc.property(fc.string(), id => {
  expect(readRoute(roomHref(id)).roomId).toBe(id)
}))
```

- `fuzz` is in `src/fuzz.testing.ts`. The number is how many cases the gate tries: enough to notice a mistake, and well under half a second.
- Don't write `return expect(…)` in a rule: fast-check takes what comes back for the answer.
- Say what must hold, not how the code does it. Best is a second way to get the answer: the opposite direction, a plain list beside the clever one, or a rule from a specification.
- Say how long a list or text may get with `maxLength`, and the cases do get that long. (fast-check by itself stops at about 10. `src/fuzz.testing.ts` changes that.)
- Break the code and see the rule fail (`pnpm mutate`, usage in `scripts/mutate.mjs`). Then check that the cases get to the interesting part at all. A simulation can pass because nothing ever happens in it: the one for tabs did, twice.
- What fails inside something the code calls, such as a stand-in for sending, is caught by the code. Collect it with `createCatcher`.
- For what has to be there after achat was closed, `src/chat/storage.testing.ts` has the browser's storage, slow and now and then failing. `recordings.fuzz.test.ts` and `staging.fuzz.test.ts` use it.
- For things that happen at the same time, let the case choose the order in which it's answered (`createAnswers`). `recorder.fuzz.test.ts` is a small example. `worker/claude/overlapping.testing.ts` does it for several calls to the Worker at once, and can have their requests fail.

`src/app/browser.testing.ts` is a browser with several tabs, for `tabs.fuzz.test.tsx`. A tab can freeze, wake, close or crash between any two steps of the real app. Two people take turns on it, and its `localStorage` can be full. It leaves out private mode, a page that is stuck while its worker goes on, and that other tabs see a change to `localStorage` a moment later.

## Left out

- What the engine finds. How the matches are marked (`searchHighlight.ts`) is covered.
- What only passes values on, and the interface, which the browser tests cover.
- The engine. Its own project tests it.
