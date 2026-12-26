# 3. Development practices taken from Knowledge Medium

2026-12-25. Accepted.

## Taken

| Practice | Here |
|---|---|
| One gate whose last line is `check: PASS` or `check: FAIL (…)` | `scripts/check.mjs`, run by CI too |
| The architecture as a lint error, not a paragraph | `eslint.config.js` |
| Comment rules, with the mechanical half linted | `eslint-rules/comment-hygiene.js`, `AGENTS.md` |
| 7-day cooldown on new dependency versions; install scripts listed by name | `pnpm-workspace.yaml` |
| Reinstall dependencies at session start, since worktrees get reused | `.claude/settings.json` |
| A dev server on an exact port, so a session can't read another worktree's app | `vite.config.ts`, `.claude/launch.json` |
| Headless real browsers, never the user's own | `scripts/browser-test.mjs` |
| Prove a guard works by removing it | `AGENTS.md` |
| Random tests, also every night (2026-12-25) | `docs/fuzzing.md` |
| A script that breaks code on purpose, and coverage (2026-12-25) | `scripts/mutate.mjs`, `pnpm test:coverage` |
| Dated status lines on design docs | `docs/` |
| Never merge or publish without being told | `AGENTS.md` |

## Changed

- **Tests drive WebKit as well as Chromium.** WebKit is the closest thing to an iPhone that runs in CI.
- **The browser test is part of the gate.** Encryption between two real clients is the thing most worth checking, and it takes under a minute.

- **Random tests are smaller.** One helper, no list of suites, and a script for the report that reads vitest's own JSON. Long runs repeat rounds instead of cutting a case off in the middle, which needed guards there. The mutation script is a tenth of the size: no lock, no journal, one run at a time.

## Left out for now

| Practice | Add it when |
|---|---|
| Issue tracker in the repo (beads), and the hooks that guard publishing | Several sessions need to hand work to each other |
| Scan for private data before commits | The repo becomes public |
| Preview per pull request | There's a GitHub remote and a Cloudflare token for it |
| Queue for simultaneous gates | Gates start slowing each other down |
| Benchmarks | Something is slow and it isn't clear why |
| A cloud routine that looks into what the nightly run finds | It finds things more often than someone reads the issue |
