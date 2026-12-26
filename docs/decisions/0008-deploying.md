# 8. What merges by itself, and how it goes live

2026-12-26. **Accepted** by the owner: approval gates the merge, and whatever is on `main` goes live. Built, not set up yet: [what it needs](../asking-claude.md#setting-it-up). Replaces a second repository that would have checked approvals before each deploy, which [decision 9](0009-public-repository.md) made unnecessary.

## Who may put something on `main`

GitHub lets only two in: the lead's key on the owner's Mac, and an app whose key only our Worker holds. The Worker knows who asked in the group chat, so it decides:

- **The owner's request merges by itself** once its checks pass.
- **It waits for an admin's ✅** if it changes the engine, sign-in or recovery, trust warnings, the service worker, the Worker, security settings, outside packages, the instructions Claude works by, the tools that check and build, a test that was there and lost lines, or any part there's no rule for (`worker/claude/touched.ts`).
- **It also waits** if the request brings in somebody else's words, such as "@Claude do that" under a friend's message, or if it's a second pull request for one request. Otherwise a text nobody checked could steer a change nobody looked at.
- **A friend's request always waits** for an admin.
- **A ✅ can't merge** a change to the checks themselves. Such a change can make them pass, so somebody has to read it and merge it from the Mac.

## How `main` goes live

`.github/workflows/deploy.yml`, on GitHub's machines:

1. `build` runs all checks again, because two changes that pass alone can fail together. It has no key.
2. `upload` has the Cloudflare key and runs nothing that comes with a change: it installs Wrangler without letting packages run anything, applies new database migrations, uploads, and looks whether the new version and the speech model are there.

- **The key** belongs to an environment that GitHub opens only for `main`. A pull request, a stranger's included, runs without any key, and so does a workflow on another branch.
- **Never backwards.** A session may start workflows, and repeating an old run would bring an old version back. So a repeated run does nothing, and neither does one whose commit is no longer the newest.
- **By hand is the same two steps**, `pnpm release` and `scripts/upload.mjs`. A test fails if one way gets a step the other lacks.
- **A migration must not break the version before it**, because it's applied first, and that version runs for another moment.

## What this trusts

- **What merges by itself, nobody has read.** The rules above look at which files change. They keep out mistakes in the places where those cost most, not malice: code in any part of the app can read what the app can, messages included. So this trusts that a session isn't led astray by something it reads, such as a package or a web page.
- **matrix.org.** The room isn't encrypted, so it could forge a request or a ✅, and that would go live.
- **The Worker.** Whoever takes it over can merge anything.

To be stricter, take the owner's exception out of `reasonsToWait` (`worker/claude/results.ts`): then everything waits for a ✅.
