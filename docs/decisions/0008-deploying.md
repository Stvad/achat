# 8. What merges by itself, and how it goes live

2026-12-26. **Accepted** by the owner: approval gates the merge, and whatever is on `main` goes live. At first a ✅ in the chat approved. Since later that day only the owner's passkey does ([decision 15](0015-merging-with-a-passkey.md)). Built and set up: [what it needs](../asking-claude.md#setting-it-up). Replaces a second repository that would have checked approvals before each deploy, which [decision 9](0009-public-repository.md) made unnecessary.

## Who may put something on `main`

GitHub lets only two in: the lead's key on the owner's Mac, and an app whose key only our Worker holds. The Worker merges what the owner has signed with a passkey, and decides what needs that:

- **Everything waits for the owner**, for as long as they don't turn on the next point.
- **The owner's request could merge by itself** once its checks pass: `pnpm claude:setup --people` turns that on. The price: a request in the chat can be forged by whoever runs its homeserver, and what comes of it would then go live, though nobody approved it. So with that on, the passkey no longer keeps the homeserver out. A request would still wait if it changes the engine, sign-in or recovery, trust warnings, the service worker, the Worker, security settings, outside packages, documents that Claude or people work by, the checks, or the tools that test and build. Also if a test that was there lost lines, if a line anywhere is about trust, keys, stored data or other addresses, and for any part there's no rule for (`worker/claude/touched.ts`).
- **It also waits** if the request brings in somebody else's words, such as "@Claude do that" under a friend's message, a link or a mention, which can say more than apps show, or a picture, which can have somebody's words in it. So does everything else for a day after, because every session can write to every branch. Otherwise a text nobody checked could steer a change nobody looked at. A second pull request for one request waits too.
- **A friend's request always waits.**
- **So does a pull request that didn't start in the chat**, whatever the setting above says. The owner chose on 2026-12-26 to approve those from the chat too: their cloud sessions act with the owner's GitHub account, so GitHub's own Merge button has to stay locked.
- **[The button](0015-merging-with-a-passkey.md) merges all of these**, except what changes `.github/`, or more files than GitHub lists: those need the owner's Mac.
- **A ✅ merges nothing.** The room isn't encrypted, so whoever runs its homeserver could forge one. The owner chose on 2026-12-26: their fingerprint for whatever needs them. Whether other people may approve some changes with a ✅ is open ([348](https://github.com/Stvad/achat/issues/348)). Then it has to be a kind of change that may go live on a forged one.

The message in the chat and the page say what a change touches: the checks themselves, for one, because such a change can make them pass, or the tools that deploy (`AREAS` in `touched.ts`).

What a change does is read from a merge into today's `main`, not from comparing branches: a branch can have a history that makes a comparison leave something out. Our app makes that merge on a branch of its own, `claude-preview/…`, and removes it at once. GitHub prepares one too, but goes on showing an old one after `main` has moved. And it's merged as one commit, so that no session's own history becomes part of `main`.

**The owner can approve while the checks still run** (they chose that on 2026-12-26). It's kept, and the change merges once they've passed. No check is left out.

- **When it's asked for:** when a request's pull request is no longer a draft. Then its review is done and what that found is fixed, so usually only a failed check or somebody's words can still change it. While it's a draft, most approvals would be for something that changes a minute later. Not while something is being repaired, either: each try would be one more message. And not for pull requests that started elsewhere, because those often get more commits after they're marked as ready.
- **What it counts for:** exactly the commit, what merging it changes, and the description that the page showed. All of that is looked up again before merging, and so is whether the device may still merge.
- **What ends it for good:** a new commit or description, a draft again, failed checks also if they pass later, a conflict, a newer pull request for the same, closing it, deleting the message that asked, or anything that anybody writes in the thread after the approval, in whatever way, because that may be an objection. For the last, Claude reads the room itself right before merging. The end is noted first and said after that, so that a message that fails can't bring an approval back. Claude says so once, and asks anew in a new message.
- **That last one is only a convenience.** The homeserver can keep back what somebody wrote. All it gains is that what the owner approved is merged. To be sure, close the pull request on GitHub.

## How `main` goes live

`.github/workflows/deploy.yml`, on GitHub's machines:

1. `check` runs all checks again, because two changes that pass alone can fail together. It's the same workflow as for a pull request that's ready for review (`check.yml`).
   - **Except when exactly the same code has passed already** (the owner chose that on 2026-12-26). `same` finds that out, in one of two ways. The rule is in `scripts/already-checked.mjs`, and the version that's live decides, so that no change to it speaks for itself. In any doubt, everything is checked.
     - **This very commit was checked**: somebody started `check.yml` for it on a branch, all of it passed, no run of it that GitHub still lists failed or was repeated, and then it was put on `main`. That's how the lead merges several changes at once, and `pnpm merge` when `main` has moved. Neither what the commit says nor who pushed it counts.
     - **A pull request that was checked was merged**, by our app or with `pnpm merge`. The branch must have had the newest `main`, so that merging changed nothing, and all checks of its last commit must have passed. A run of the checks doesn't say what it tested the branch with, so they count only if it was never for anything but `main`, and nothing else ever came from that branch.
   - **Neither holds if what runs the checks isn't as it is live**: `.github/` and other hidden files, the scripts that start the tests, the settings of tests, lint, types and the build, and the packages. That's a precaution: a second run would use the same files as the first. The tests, and the servers and tools that they use, may differ, because every feature brings its own.
   - **A cloud session can push a branch and start workflows, but not reach `main`.** So it could start the checks of a commit before the lead does. That gains it nothing: the commit decides what's run, that's compared with what's live, and nothing is kept between runs (`.github/actions/setup`). It can make a run fail or cancel it, and then everything is checked again. By GitHub's rules it can also delete a run that failed, so a commit that fails now and then can look better than it is. What's in a commit is still for the lead to see before it's put on `main`: the checks never told whether a change is honest.
2. `build` makes the release at the same time, on another machine, because a test can change anything where it runs.
3. `upload` waits for both. It has the Cloudflare key and runs nothing that comes with a change: it installs Wrangler without letting packages run anything, and gives it a folder with only what it uploads, because a `.env` beside it could redirect the key. It applies new database migrations, uploads, and looks whether the new version and the speech model are there.

- **The key** belongs to an environment that GitHub opens only for `main`. A pull request, a stranger's included, runs without any key, and so does a workflow on another branch.
- **Never backwards.** A session may start workflows, and repeating an old run would bring an old version back. So a repeated run does nothing, and a run uploads only if its commit is the newest or contains the one that's live. Being the newest isn't asked of all: while merges come one after another, no run would be it by the time it's done.
- **One at a time.** A run that checks isn't cancelled for a newer one, which waits. Of several that wait, GitHub keeps the newest.
- **To stop a bad merge, cancel its deploy, then merge the revert.** Be quick: without a second check it's live in about a minute and a half. The revert alone waits until the bad one has been checked, and that one goes live in between.
- **The files of earlier versions aren't kept** (decided 2026-12-26). An achat that stays open can then miss a part that it hasn't loaded yet. The service worker notices that whoever asks for the part, unless the page was loaded without it, and achat offers to reload. Of the parts loaded late, only the list of emoji changed its name in the last 30 versions, and that one is loaded early. Keeping files would add 1.1 MB per version: five versions cover some hours of a busy day. Two weeks at 18 deploys a day would be about 270 MB, which every deploy would have to fetch first.
- **A new engine comes one start later** (decided 2026-12-26), because people would wait for it, 40 seconds at 1.6 Mbit/s. The version before runs on meanwhile, for ten days at most, or not at all if it's urgent ([engine/README.md](../../engine/README.md#how-a-new-engine-reaches-a-device)). An older version already had to work beside a newer server, because an open achat can be weeks old.
- **From the Mac, `pnpm merge <number>` does all of it** (`scripts/merge.mjs`): waits for the pull request's check, merges, and watches until it's live. If `main` has moved since that check, GitHub checks both together first, on a branch that's removed again. It runs none of the change on the Mac and touches no checkout, whatever is open there. `--dry-run` only says what it would do.
- **By hand is the same three steps**: `pnpm check`, `pnpm release` and `scripts/upload.mjs`. A test fails if one way gets a step the other lacks. It refuses when `main` has something that would be taken away.
- **A migration must not break the version before it**, because it's applied first, and that version runs for another moment.

## What the service worker must keep to

`public/sw.js` decides which version opens. It's short, but nearly every line is there because of an order of events that nobody had thought of. Whoever changes it keeps to these rules, and changes them here first if one has to give way. `scripts/sw-shell.fuzz.test.mjs` runs the real file through random orders.

1. **With a connection, achat opens at the second start at the latest**, whatever the browser has lost of what was kept. Nobody should ever have to delete the site's data, because the keys go with it.
2. **With a connection, the newest version opens.** The one before only does if the server is in trouble or slow, or while a new engine is on its way.
3. **How long an older engine may go on, only the page from the server says.** It also brings the security policy. Extensions can write into what's kept, so nothing there may decide this.
4. **A version is kept only when every part that it needs to start is here**, and while it's kept, none of them is deleted. A file counts as here if it can be read to its end.
5. **No older engine opens once the service worker has heard that a newer one runs** ([what that leaves open](../../engine/README.md#moving-to-a-newer-upstream)). Where the service worker can't tell which of two is newer, achat rather doesn't open without a connection. That's accepted in three rare cases, until it was online once: an engine was taken back and the note of what was replaced (`/before`) is lost, two versions came while another tab was starting, or an engine was taken back, the version after it has run, and then one with the engine that was taken back starts again without a connection, as in another tab. The other way round, an older engine can still open if a version was taken back and came out again, the one in between was kept but never ran, somebody reloads past the service worker, and the connection is gone at once.
6. **What's kept can fail at any time.** Reading that fails, or brings nothing, means that it isn't there. Writing that fails never keeps achat from opening.
7. **A file that has no room isn't loaded again just to be kept** for a day, unless an older engine was deleted since. One that's here but broken is.
8. **A newer engine that runs makes room for itself.** Once the version before may not open any more, its files go before the new one is kept, not after: a device can have room for one engine, but not for two.
9. **Keeping versions touches only its own cache**, `achat-shell-v1`: never the login, the keys or what's written but not sent.

## What this trusts

- **What merges by itself, once that's on, nobody has read.** The rules above keep out mistakes in the places where those cost most, not malice: code in any part of the app can read what the app can, messages included. So this trusts that a session isn't led astray by something it reads, such as a package or a web page.
- **It also runs on the owner's Mac**, whenever somebody runs the tests there: with the Mac's files, its `gh` login and the key to `main`. The same goes for running the tests of a branch that nobody has read.
- **matrix.org.** The room isn't encrypted, so it could forge a request. What comes of that waits for the owner's fingerprint, unless their plain requests merge by themselves.
- **The Worker.** Whoever takes it over can merge anything.
