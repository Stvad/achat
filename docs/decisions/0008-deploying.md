# 8. What merges by itself, and how it goes live

2026-12-26. **Accepted** by the owner: approval gates the merge, and whatever is on `main` goes live. Built and set up: [what it needs](../asking-claude.md#setting-it-up). Replaces a second repository that would have checked approvals before each deploy, which [decision 9](0009-public-repository.md) made unnecessary.

## Who may put something on `main`

GitHub lets only two in: the lead's key on the owner's Mac, and an app whose key only our Worker holds. The Worker knows who asked in the group chat, so it decides:

- **To begin with, everything waits for an admin's ✅.** The owner chose that on 2026-12-26 for the first ten or so requests.
- **Later, the owner's request can merge by itself** once its checks pass: `pnpm claude:setup --people` turns that on. It still waits if it changes the engine, sign-in or recovery, trust warnings, the service worker, the Worker, security settings, outside packages, documents that Claude or people work by, the checks, or the tools that test and build. Also if a test that was there lost lines, if a line anywhere is about trust, keys, stored data or other addresses, and for any part there's no rule for (`worker/claude/touched.ts`).
- **It also waits** if the request brings in somebody else's words, such as "@Claude do that" under a friend's message, a link or a mention, which can say more than apps show, or a picture, which can have somebody's words in it. So does everything else for a day after, because every session can write to every branch. Otherwise a text nobody checked could steer a change nobody looked at. A second pull request for one request waits too.
- **A friend's request always waits** for an admin.
- **So does a pull request that didn't start in the chat**, whatever the setting above says. The owner chose on 2026-12-26 to approve those in the chat too: their cloud sessions act with the owner's GitHub account, so GitHub's own Merge button has to stay locked.
- **Only the owner's own ✅ merges a change to the checks themselves**, and the message says that passing says less then, because such a change can make them pass. The owner chose that on 2026-12-26, to need their computer less often. It's for the scripts that test, the lint rules, and the settings of types and tests, (`CHECKS` in `touched.ts`). A new file in `scripts/` isn't among them until it's named there. With it, a forged ✅ could also weaken the checks.
- **No ✅ merges** a change to a workflow, to a script that deploys, handles keys or sets up a session's machine, to Wrangler's settings, or to the packages. Those run beside a key or decide what does. Nor to `vite.config.ts`, which builds what goes live: the settings of the tests are in a file of their own. Nor a hidden file, or one in a place that `worker/claude/touched.ts` doesn't know, because programs obey files that they find.
- **Nor to the server part** (the owner chose that on 2026-12-26): `worker/`, `shared/` and `merge/` run beside the key that merges, so a forged ✅ on a change there could have let in anything after it. Nor to what's in `public/`, apart from icons: the service worker and the headers could put something else in the place of the page with the button.
- **For all of those there's [a button](0015-merging-with-a-passkey.md)** that only the owner's fingerprint, face or code presses, or the Mac. For a workflow only the Mac, so far.

What a change does is read from a merge into today's `main`, not from comparing branches: a branch can have a history that makes a comparison leave something out. Our app makes that merge on a branch of its own, `claude-preview/…`, and removes it at once. GitHub prepares one too, but goes on showing an old one after `main` has moved. And it's merged as one commit, so that no session's own history becomes part of `main`.

A message that can be approved is never made out of one that can't, by editing it. There may be a ✅ on it already, from somebody who saw something else, and anyone in the room can have Claude look at an old ✅ again. So a new result is a new message, and only outdated ones are edited, or one that goes on asking for the same.

**A ✅ may come while the checks still run** (the owner chose that on 2026-12-26). It's kept, and the change merges once they've passed. No check is left out, and who may approve what is the same.

- **When it's asked for:** when a request's pull request is no longer a draft. Then its review is done and what that found is fixed, so usually only a failed check or somebody's words can still change it. While it's a draft, most ✅ would be for something that changes a minute later. Not while something is being repaired, either: each try would be one more message. And not for pull requests that started elsewhere, because those often get more commits after they're marked as ready.
- **What it counts for:** exactly the commit, what merging it changes, and the description that the message showed. All of that is looked up again before merging, and so is whether the ✅ is still there and whoever gave it may still approve.
- **What ends it for good:** a new commit or description, a draft again, failed checks also if they pass later, a conflict, a newer pull request for the same, closing it, deleting the message that it's on, or anything that anybody writes in the thread after it, in whatever way, because that may be an objection. For the last, Claude reads the room itself right before merging. The end is noted first and said after that, so that a message that fails can't bring a ✅ back. Claude says so once, and asks anew in a new message.
- **Reading the room again** also holds for a ✅ after the checks: anyone can have us look at an old one again, and by then somebody may have written “wait”.

## How `main` goes live

`.github/workflows/deploy.yml`, on GitHub's machines:

1. `check` runs all checks again, because two changes that pass alone can fail together. It's the same workflow as for a pull request (`check.yml`).
   - **Except when exactly the same code has passed already** (the owner chose that on 2026-12-26). `same` finds that out, in one of two ways. The rule is in `scripts/already-checked.mjs`, and the version from before the merge decides, so that no change speaks for itself. In any doubt, everything is checked.
     - **This very commit was checked**: somebody started `check.yml` for it on a branch, all of it passed at the first try, and then it was put on `main`. That's how the lead merges several changes at once, and `pnpm merge` when `main` has moved. Neither what the commit says nor who pushed it counts.
     - **Our app merged a pull request that was checked.** The branch must have had the newest `main`, so that merging changed nothing, and all checks of its last commit must have passed. A run of the checks doesn't say what it tested the branch with, so they count only if it was never for anything but `main`, and nothing else ever came from that branch.
   - **Neither holds if what runs the checks isn't as it is live**: the workflows and other hidden files, the scripts that start the tests, the rules of lint and types, and the packages. The tests themselves may differ, because every feature brings its own, and a second run would run the same ones.
   - **What somebody could do with it who may push a branch and start workflows, but not reach `main`**, such as a cloud session: start the checks for a commit before the lead does. That gives them nothing, because the commit decides what's run, that's compared with what's live, and nothing is kept between runs (`.github/actions/setup`). They can't make up a run that passed. They can make one fail or cancel it, and then everything is checked again. What's in a commit that the lead puts on `main` is still for the lead to see: the checks never told whether a change is honest.
2. `build` makes the release at the same time, on another machine, because a test can change anything where it runs.
3. `upload` waits for both. It has the Cloudflare key and runs nothing that comes with a change: it installs Wrangler without letting packages run anything, and gives it a folder with only what it uploads, because a `.env` beside it could redirect the key. It applies new database migrations, uploads, and looks whether the new version and the speech model are there.

- **The key** belongs to an environment that GitHub opens only for `main`. A pull request, a stranger's included, runs without any key, and so does a workflow on another branch.
- **Never backwards.** A session may start workflows, and repeating an old run would bring an old version back. So a repeated run does nothing, and a run uploads only if its commit is the newest or contains the one that's live. Being the newest isn't asked of all: while merges come one after another, no run would be it by the time it's done.
- **One at a time.** A run that checks isn't cancelled for a newer one, which waits. Of several that wait, GitHub keeps the newest.
- **To stop a bad merge, cancel its deploy, then merge the revert.** Be quick: without a second check it's live in about a minute and a half. The revert alone waits until the bad one has been checked, and that one goes live in between.
- **The files of earlier versions aren't kept** (decided 2026-12-26). An achat that stays open can then miss a part that it hasn't loaded yet. The service worker notices that whoever asks for the part, unless the page was loaded without it, and achat offers to reload. Of the parts loaded late, only the list of emoji changed its name in the last 30 versions, and that one is loaded early. Keeping files would add 1.1 MB per version: five versions cover some hours of a busy day. Two weeks at 18 deploys a day would be about 270 MB, which every deploy would have to fetch first.
- **From the Mac, `pnpm merge <number>` does all of it** (`scripts/merge.mjs`): waits for the pull request's check, merges, and watches until it's live. If `main` has moved since that check, GitHub checks both together first, on a branch that's removed again. It runs none of the change on the Mac and touches no checkout, whatever is open there. `--dry-run` only says what it would do.
- **By hand is the same three steps**: `pnpm check`, `pnpm release` and `scripts/upload.mjs`. A test fails if one way gets a step the other lacks. It refuses when `main` has something that would be taken away.
- **A migration must not break the version before it**, because it's applied first, and that version runs for another moment.

## What this trusts

- **What merges by itself, once that's on, nobody has read.** The rules above keep out mistakes in the places where those cost most, not malice: code in any part of the app can read what the app can, messages included. So this trusts that a session isn't led astray by something it reads, such as a package or a web page.
- **It also runs on the owner's Mac**, whenever somebody runs the tests there: with the Mac's files, its `gh` login and the key to `main`. The same goes for running the tests of a branch that nobody has read.
- **matrix.org.** The room isn't encrypted, so it could forge a request or a ✅, and that would go live.
- **The Worker.** Whoever takes it over can merge anything.
