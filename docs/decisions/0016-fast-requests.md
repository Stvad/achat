# 16. How a request gets live quickly

2026-12-26. **Accepted** by the owner, who asked for about five minutes, as on Just Write. Still nothing goes live before all checks have passed on it.

## Why Just Write was fast

[Just Write](../vision.md) is a writing club's website that its members change in the same way. From its repository and GitHub, 152 changes from its chat, from 1 November to 2 December 2026:

- From merge to live: 38 seconds (median). It has no tests, only types and lint, and waits for no checks on GitHub.
- More than half (85) merged within a minute of the pull request, without a person. Another model had read the change against a fixed list of questions.
- A program around Claude opens the pull request and merges it.
- From the request to the pull request isn't on GitHub. The next change in the same thread often followed within five minutes, the person's typing included. Its own notes say about a minute from request to live, for a typical small one.

No change was taken back. But some needed two or three requests, because Claude couldn't see what it had made.

## Why achat was slow

Claude itself was quick. In a request about forwarding pictures, the change worked in two browsers after 2.4 minutes, and the pull request came after 23.7. In between, the full check ran twice on the session's slow machine, for 17 minutes. GitHub then ran it for the pull request, and once more before going live.

The machine was ready after 13 seconds, and thinking took two to five minutes. So neither a better prepared machine nor less effort would have helped much.

## What we took over, and what not

| | |
|---|---|
| **One full check** | The session runs `pnpm quick` and the browser scenarios its change concerns. GitHub runs everything once it's ready for review, on many machines at once ([how many](#six-times-as-many-browser-tests)) |
| **Review meanwhile** | Other agents review the change as soon as it's written, while it's tried in a browser and GitHub checks what needs none. They have three minutes each, but no limit for anything delicate, such as keys, messages, sign-in, the server part or the engine. It stays a draft until the review is dealt with, so nobody is asked to approve it before |
| **Not the same code twice** | A deploy leaves the checks out if exactly this code has passed them ([decision 8](0008-deploying.md)) |
| **A faster upload** | The release is built during the checks, and large files are fetched eight at a time |

- **Going live before the browser test** was the owner's to decide, and they chose to keep waiting. It would save about a minute, and a broken page here can cost keys, not only a reload.
- **The review by several agents stays**, for small changes too. In #70 it found that a forwarded photo could give away where it was taken, which no test had noticed.
- **Leaving small flaws for later**, if they were there before the change, was proposed and turned down by the owner. They're fixed in place, as `AGENTS.md` says, even though a second round takes about five minutes.
- **Approving while the checks still run** was dropped at first, because it saves only the time that somebody takes to approve, about a minute in #156. The owner then chose to have it: whoever asked needn't come back when the checks are done ([decision 8](0008-deploying.md)).
- **A second try for a browser test that failed** was built and dropped (#163). It would have saved 3.5 minutes in #156. But of the failures that came and went until then, those of #73, #115, #124 and #148 were real faults in the app, one of which could leave messages and keys on a device after erasing it. A second try would have hidden them all. Repeating only the failed part would hide nothing, but save nothing either: the three WebKit parts are the slowest and about equally long.

## Before and after

Each from one request, so these are examples and not averages.

| | Before (#82) | After (#117) | After (#156) |
|---|---|---|---|
| Message to pull request | 39.5 min | 2.6 min | 3.2 min |
| Message to asking for a ✅ | not recorded | 11.8 min | 16 min |
| Merge to live | 4.4 min | 4.3 min | 1.5 min |
| Message to live | 62.7 min | it waited for hours to be approved | 18.4 min |

#82 was the largest change of the three: a new behaviour of the quick reactions, against a few lines of layout and other words around a session's messages.

- **#117** was merged by hand and not by a ✅, so all checks ran again before it went live.
- **#156** is the first that went the new way from start to end. Exactly its code had passed, so nothing was checked again.

It isn't five minutes. Nearly all of the time is now between the pull request and asking for a ✅, because each round of GitHub's checks takes about three minutes and Claude's fixes come on top:

- Both needed a second round for what the review had found.
- #156 needed a third, about 3.5 minutes, because a browser test failed that had nothing to do with the change (#159).

Since then the review starts earlier and has a time limit (#165), which would have saved a minute or a little more in each of the two. A request whose review finds nothing should be live after about ten minutes. No request has shown either yet.

### Where the minutes went in a change of looks (#690)

On 2026-12-27 the owner asked for the next step, after a request about the menus was timed. The change could be seen after 5 minutes, and was ready after 15. Three things took time without need:

- **Whoever asked saw nothing until the end.** Now the session has its pictures posted as soon as there are any (`… show`), with a line that says that nothing can be approved yet. So “a bit less” comes while it's still at work. The Worker reads them from the same branch as before, with the same limits, and posts one again only when it has changed.
- **It waited for reviewers who were done.** The last one handed in at 06:22:49, and the session heard of it at 06:25:00. What ends in the background reaches Claude only between two commands. So `… wait` now ends when all of them are done. The hook knows that from the calls that Claude Code makes when one begins and ends, so nobody has to remember anything (tried with two on a Mac: it ended one to three seconds after the second).
- **It tested the same twice.** After merging `main` it ran the quick checks and four browser runs for 65 seconds, and then GitHub ran them all. If the merge had no conflict and nothing in the same files, only GitHub does that now. Two changes that don't fit together without that are found there a few minutes later.

The review stays: it found a real fault in this very change.

## Many sessions at once

GitHub gives this account twenty machines at a time, and a check took seven. On the evening of 2026-12-26, about 13 sessions pushed at once: a check took 10 minutes instead of 3, and a deploy 12 instead of 4.

- **A draft gets no browser tests** (`draft.yml`), because those took 37% of all machine time, mostly for commits that the next push replaced. All checks run once it's ready. That costs a request whose review finds nothing up to three minutes, and nothing if the review leads to a new commit.
- **Pull requests take turns**, so that some machines are always free for deploys and for what's checked before it goes to `main`. GitHub has no priorities. But it has groups in which one job runs and the others wait in order (`queue: max`). [Below](#six-times-as-many-browser-tests) is how many machines that makes. Until 2027-01-01 there were two groups for some of them, and runs with an odd number took one and those with an even one the other. It didn't go by the number of the pull request: then nine odd ones once waited while the machines for even ones had nothing to do. A job that waits for its turn is shown as pending on the pull request, not as queued or failed.
- **An urgent fix goes first** with `gh workflow run check.yml --ref <its branch>`: what's started by hand never waits for a turn, and `pnpm merge` goes by it.
- **Pull requests that only change documents** get no rule of their own. They took 5%.
- **No merge of `main` without a reason** once a pull request is ready. Between 23:34 and 03:30 UTC that night, 17 checks were for a commit that did nothing but merge `main`, without a conflict: 274 of 2140 machine minutes. Nothing goes live unchecked without them: everything is checked together with the newest `main` before that.
- **More machines** would need a paid plan, or a request to GitHub's support. The owner decided against the plan on 2026-12-26, so it stays at twenty. In a replay of the checks from 21:00 to 00:20 UTC that evening, a check took 25 minutes (median) with fourteen machines for pull requests, and 5 to 7 with twice as many.

## Six times as many browser tests

**Since 2027-01-01 the number of machines follows from what runs: [below](#only-what-few-have-to-do-with).** This is how it was before.

By 2026-12-31 there were 133 browser scenarios instead of 23, still on three machines for each browser, and a check took 8.6 minutes again (median since 28 December, waiting included). What changed (#871):

- **Parts that take equally long.** They went by name, and the slowest took one and a half times as long as the fastest. Now each scenario's time in earlier runs decides (`scripts/browser/times.json`, written by `node scripts/browser-times.mjs <run>...`). One without a time counts as the longest. Old times only make the parts less even: nothing is left out.
- **Five parts for each browser instead of three, and the browser tests of one pull request at a time instead of two.** Each check is done sooner. But when many wait in a row, those at the end wait longer than before: the sixth is done after 29 minutes instead of 23.
- **What needs no browser was spread over three machines** ([now six](#what-needs-no-browser-on-six-machines), `PARTS` in `scripts/check.mjs`), so that they take about equally long. First the unit tests, which took over 200 seconds beside all the rest, got two of their own. Then the engine tests became the longest, up to 243 seconds, and then ran in two halves, each beside something else. This job, `fast`, still had two turns, because drafts need nothing else.
- **Marking a pull request as ready ends its run as a draft.** Most sessions push and mark it right after, and then the check waited behind that run, which did the same tests. It cost more than a minute in the first check with all of this.

So pull requests take sixteen machines at most, and one check takes thirteen. A deploy or a check before a merge never waits for a turn, but on a busy day some of its jobs wait for a machine. That's why merges get hardly any faster.

The numbers come from a replay of three days of checks, drafts, merges and deploys with measured times. In minutes, median and slowest tenth:

| Parts for each browser | Check | Draft | Before a merge | Deploy with checks |
|---|---|---|---|---|
| 3, two at a time (before) | 7.7 / 13.8 | 5.4 / 10.5 | 7.7 / 12.6 | 8.1 / 10.6 |
| 4, two at a time | 5.9 / 9.1 | 3.0 / 5.7 | 7.1 / 10.9 | 6.2 / 8.2 |
| **5, one at a time** | 5.3 / 10.2 | 3.0 / 5.8 | 7.8 / 10.8 | 5.4 / 8.2 |
| 6, one at a time | 4.8 / 9.1 | 3.0 / 5.9 | 7.7 / 11.9 | 4.8 / 8.5 |
| 7, one at a time | 4.3 / 9.4 | 3.0 / 6.5 | 7.6 / 13.0 | 4.4 / 9.2 |

Between four and six it's too close to tell. Five leaves four machines free of pull requests, six would leave two, and four at two turns none. The replay is a model. For how it was before, it says 7.7 and 13.8 minutes for a check where it really was 8.6 and 16.4, and before a merge 12.6 for the slowest tenth where it was 8.3, from only 19 runs. It has to be done anew when scenarios have moved (#808), or when a check gets longer for another reason, such as scenarios that run many times.

**The rounds of all browser tests don't use these machines** ([browser-rounds.md](../browser-rounds.md)). For half a day on 2026-12-31 they did, one after another while `main` moved, and in the same replay that made the slowest tenth of the deploys take longer: 27 minutes instead of 17 with two machines for the round, 21 with one. The owner decided on that day that a scheduled Claude session does them on its own machine. In a trial that took 49 minutes.

Installing WebKit's libraries (25 of the 35 to 60 seconds before its tests begin) with less writing to the disk was tried, and saved only four.

**The unit tests, on 1 January 2027.** Much of their time was waiting: tests looked only every 50 ms whether something had come, and two sat out real delays. They also went to the two machines by a hash of their names, with nearly all long ones on one. Now they look every 5 ms, take turns by size, and use all four processors instead of three (six took longer again). The slower half, alone on its machine, takes 119 and 137 seconds, where it was 156 and 181 in the same round of measurements.

## Only the browser tests that a change needs

**Since 2027-01-01 a narrower rule decides, on fewer machines: [below](#only-what-few-have-to-do-with).** This is how it began.

38 of the 93 scenarios, almost half of the browser time, are run by the rounds on `main` as well, about every two hours, and a fault that only they find does no harm until then. Since 2026-12-31 they run for a change only if it may touch what they're about ([how that's decided](../browser-rounds.md#what-a-change-leaves-to-the-round)).

Measured by putting the last 160 merges through the rule: a change needs 16 of 76 minutes of scenarios less on average. A machine runs about three at once, so that's 5 of 25 machine-minutes. 48 of the 160 run at most five of the 38, and 67 run all: 25 for a stylesheet or a file that nobody recorded, 24 for `fixture.mjs`, and the others for the engine, the packages and the like. Stylesheets could be told apart by who uses them, but most are used nearly everywhere, and it would have saved only half a minute more.

How many machines are worth it now, from the same kind of replay as above, with today's changes and lengths. Minutes, the median and the slowest tenth:

| Parts for each browser | A check | Before a merge | A deploy |
|---|---|---|---|
| 5, all scenarios for each change (before) | 5.9 / 23.6 | 7.9 / 22.4 | 5.2 / 12.2 |
| 3, one at a time | 6.8 / 30.0 | 6.6 / 11.8 | 5.7 / 8.4 |
| 3, two at a time | 6.0 / 17.3 | 6.8 / 13.4 | 5.8 / 8.9 |
| 4, one at a time | 5.7 / 20.0 | 6.7 / 15.2 | 5.2 / 8.7 |
| **5, one at a time** | 5.4 / 18.3 | 6.5 / 17.7 | 5.1 / 9.2 |
| 6, one at a time | 5.4 / 18.9 | 6.7 / 19.6 | 5.1 / 10.1 |

So it stays at five, also now that the rounds are done elsewhere: with today's 87 scenarios and no round, a check takes 4.9 / 15.6 minutes with four parts, 4.3 / 14.2 with five and 3.8 / 13.9 with six, and before a merge 6.3 / 12.6, 6.2 / 15.2 and 6.1 / 16.2. Six would leave two machines for deploys. The same with how the tests without a browser are spread, with the times that the scenarios take since #987:

| Tests without a browser | Parts for each browser | Machines for a check | A check | A draft | Before a merge | A deploy |
|---|---|---|---|---|---|---|
| all engine tests in `rest` (before) | 5 | 13 | 4.9 / 16.9 | 5.3 / 15.9 | 6.8 / 17.9 | 4.6 / 9.4 |
| engine tests on a machine of their own | 5 | 14 | 4.9 / 18.1 | 5.4 / 15.5 | 7.1 / 20.7 | 4.6 / 10.6 |
| the same | 4 | 12 | 5.5 / 19.7 | 4.9 / 14.4 | 7.2 / 17.6 | 5.1 / 9.4 |
| **engine tests in halves** | 5 | 13 | 4.6 / 17.3 | 4.2 / 12.5 | 6.9 / 20.0 | 4.3 / 10.0 |
| the same | 4 | 11 | 5.3 / 17.7 | 3.8 / 12.3 | 7.1 / 16.0 | 5.1 / 9.1 |

On GitHub the three parts then took 191, 161 and 166 seconds with setting up, in one run. Alone, all engine tests take 236. Fewer parts leave more machines free, but pull requests take turns with the browsers, and each turn gets longer for all that wait. This is a model too, and the day it's from was an unusually busy one.

### Nearly all of them

Later on 2026-12-31 the owner asked to shift more there if possible. So 36 more scenarios say that a round is enough, among them most of those about keys, and [ten always run](../browser-rounds.md#what-always-runs). The rule was the same: a step that could give something away, lose something, send something to the wrong person, leave out a warning or lock somebody out needs a fast test first. Those about recovery keys, comparing and verifying came with #1034, with the real engine. A reviewer then went through the 36 step by step. What still had none got one: the warnings at a thread's last reply and in a quote, signing out while a notification reads the keys, the button for merging, and that achat hears of an engine that's stuck.

On 2027-01-01 fourteen of those about keys left the browser altogether (#1080). [What stays there, and why](../browser-rounds.md#what-always-runs).

Measured as above, without three scenarios that went at the same time (#1013), and from the same recording as before, worked out for ten usual scenarios instead of 46. In seconds of scenarios, of which a machine runs about three at once:

| | Before | Now |
|---|---|---|
| Scenarios that always run | 46, 2271 s | 10, 372 s |
| What a change needs, on average | 3692 s | 3295 s |
| The same for the 92 of 160 that don't run all | 2910 s | 2220 s |

That's less than it looks like. Code counts for all that run it if at most three of the usual scenarios do. With ten usual ones instead of 46, that's so for much more code: 35 of the 160 changes need more scenarios than before, and 40 need less than half.

Recorded anew that evening, with the 88 scenarios there were then: 77 can wait and eleven always run, the eleventh being new (`large-extensions`). A change needs 3488 of 4881 seconds on average, which saves 7 of 25 machine-minutes. That's very uneven: 34 of the last 160 merges run at most five of the 77, and 71 run all, 8 of them only for `fixture.mjs`.

That's with a repaired recording. The ones before took “this function ran”, which is all that the browser says of much after a page is loaded again, for “all of its branches ran”. So whole branches seemed to be run by nearly all scenarios, and lost their link to the few that are about them: a change that hides “No connection” would have started none. And what the service worker does once its page is gone, such as with a push, wasn't recorded at all.

Linking less was measured too, against a list of 34 pairs of a file and the scenario that would notice harm done there. (The list had 36. `src/chat/until.ts` isn't linked to `recovery-replace`, because nearly all scenarios go through it. And `verify-person` sees that the text box of `Conversation.tsx` is gone, which no record can show. A fast test checks that.)

| A piece of code counts for | A change needs | Pairs that are lost |
|---|---|---|
| **all that run it, if at most three of those that always run do** | 3488 s | none |
| the same with two | 3426 s | none |
| the same with one | 3363 s | 1 |
| only the quickest that make it eight with those that always run | 3020 s | 2 |
| the same with four | 2833 s | 3 |

So it stays at three. Two or one would save hardly anything, and the others lose that a message goes to somebody whose identity has changed.

With this, in the same replay and with the lengths of that evening, a check takes 4.6 / 15.8 minutes with five parts for each browser, 5.1 / 17.1 with four and 4.5 / 16.4 with six. Before a merge it's 6.5 / 17.2, 6.9 / 14.3 and 6.7 / 17.4. So five it stays.

### Only what few have to do with

The next day the owner asked why checks weren't much faster. In the 15 checks before a merge that had the rule, 4633 of 4914 seconds of scenarios ran on average, and in 9 of them all. The files that change most often are linked to most scenarios (`public/sw.js` to 76 of 77, `src/engine/worker.ts` to 69, `engineChat.ts` and `Timeline.tsx` to 57), 67 of the last 160 merges started all, mostly for `fixture.mjs` or a stylesheet, and a check before a merge compares several changes at once, so one of them is enough.

So now a file counts only if at most five scenarios have to do with it. Each that waits says why a fault in it is bearable for some hours, and the rule takes that at its word. Compared with the last 160 merges one by one, with those 15 checks, and with 47 failures of browser tests from 25 to 31 December that weren't a one-off (in both browsers, or again on the same branch):

| What counts | Seconds for a merge, mean / median | For those 15 checks | Would run, of 47 |
|---|---|---|---|
| all that are linked (before) | 3462 / 4701 | 4633 / 4914 | 47 |
| files that add up: each counts for 1 by the number of its links, together at least 1/8 | 1177 / 658 | 1931 / 1091 | 44 |
| files with at most 12 links | 997 / 641 | 1695 / 935 | 40 |
| files with at most 5 | 835 / 533 | 1510 / 712 | 38 |
| **the same, less that starts all, and the login** | 783 / 533 | 1229 / 712 | 39 |
| files with at most 3 | 793 / 520 | 1499 / 712 | 37 |
| only the scenario's own file | 548 / 467 | 774 / 467 | 20 |
| only those that always run | 467 | 467 | 3 |

**What's now found later than before.** A fault that a change brings into code that many tests go through, or into how things look, is live until the next round finds it, so up to about three hours.

- **39 of 47 sounds better than it is.** 14 are one update of the engine, which starts all anyway. In 17 of the other 33 the change had edited the very scenario that failed. Of the 16 that are left, half would now be found only by the round.
- **Two of those eight were faults of achat that came with the change:** the text that somebody was reading jumped by 61 pixels (`sync-trouble`, #659), and what lies under a line could be tapped (`reading`). In `search` the test had to follow a change that was meant. `change-this` and `message-bar` look like known chance. `thread-news`, `opening` and one of `key-fetching-old` aren't explained. None was about lost messages, keys or a login. That's from the logs and the repairs; no failure was repeated.
- **Left out of the 47:** 22 failures of scenarios that are gone, and failures in runs that passed when repeated. And the record is today's, for changes that are up to a week old.
- **Of the 36 pairs of a file and the scenario that would notice harm** that the 34 above are from, it keeps 14. For the others, what does harm rests on the fast tests that each scenario names, until the round.
- **The login is an exception.** Four files keep it, and a fault there can sign somebody out. Up to 73 scenarios are linked to them, so they'd have started none. They start those that are about it and can wait, `key-fetching-…`: four then, and only `key-fetching-login` since #1134. That's 6 of 160 merges.

Adding up would have run five of the eight, for half as much time again, and then nobody can tell by looking at a change what it starts. Fewer runs also mean fewer failures that come once and never again on their branch: of 153, the rule before would have run 134, and this one 59.

**What starts all** is only what reaches every part without saying which, and what only a browser shows: another engine, other packages, `vite.config.ts` and `public/_headers`. That was 5 of 160 merges. `package.json` isn't there, because it mostly changes for a new command. A new file, or one that changed since the record, starts nothing by itself: nobody knows which few it's about.

**Those that always run stay as they are,** 467 seconds. Without the two newest it would be about 90 less, but no check would be done sooner, because `core` is the longest.

**The number of machines follows from what runs:** two for each browser, one more for each 1000 seconds of scenarios, and five at most (`partsFor` in `scripts/browser/parts.mjs`). A small job of its own says so first. By a model (three scenarios at once, 55 seconds to set up), the slowest browser job takes:

| Machines | A merge: median / slowest tenth | Those 15 checks | When all run |
|---|---|---|---|
| 10, the rule before | 229 / 237 s | 237 / 237 s | 237 s |
| 10 | 134 / 180 s | 134 / 180 s | 228 s |
| 4 | 134 / 180 s | 134 / 308 s | 484 s |
| **4 to 10**, 4.2 for a merge and 4.7 for those checks on average | 134 / 180 s | 134 / 224 s | 228 s |

Tried on GitHub on 2027-01-01: with only those that always run, the four machines took 70 to 130 seconds. With everything, ten took 157 to 204, and four would have taken 355 to 400. The small job took 7 and 9 seconds, and the first browser machine began 16 seconds after the check did.

In those 15 checks the slowest job without a browser took 212 to 310 seconds, so mostly that's what a check waits for now. A pull request takes seven machines instead of 13, and all of them together ten, or sixteen when one runs everything.

**Where it stands since #1137.** Most of it came from the narrower rule. After that, many browser tests became fast ones and most of the others were rebuilt (from #1080 to #1137), which shortened what always runs, and above all a run of everything. Each column goes through the 160 merges before it:

| | Evening of 2026-12-31 | With the narrower rule | 2027-01-01, after #1137 |
|---|---|---|---|
| All scenarios | 88, 4881 s | 89, 4914 s | 50, 1960 s |
| What a change needs, on average | 3488 s | 783 s | 590 s |
| Machines for a check | 13 | 7, or up to 13 | 7 |

What GitHub measured in checks before a merge, those that passed at the first try: 5 from that evening, and 19 from the narrower rule until #1137, so while the tests were being rebuilt.

| | Evening of 2026-12-31 | From the narrower rule to #1137 |
|---|---|---|
| Machine-minutes, on average | 42 | 18 |
| The browsers are done after, median | 260 s | 138 s |
| The check is done after, median | 300 s | 273 s |

So the machines are free much sooner, but a check is hardly done sooner: it waits for the tests without a browser now. The seconds of the scenarios are from one run. A single one may take half as long again in the next. All that stayed the same took 2 % longer together than in the run before.

### What needs no browser, on six machines

So since 2027-01-01 the job `fast` has six machines instead of three (the owner agreed to it on that day): a third of the engine tests each on three of them, with nothing beside them, because they keep all four processors busy, and a third of the unit tests each on the others, beside the smaller checks.

| | Three machines, 14 runs on that day | Six, 4 runs |
|---|---|---|
| The slowest of them, median | 269 s (219 to 401) | 137 s (126 to 142) |
| Machine-minutes for these tests, median | 10.5 | 11.4 |

A whole check took 2.6 minutes when it didn't have to wait for a machine, and 3.6 when it did.

**Pull requests now take turns one at a time here as well.** With two at a time they'd take up to 22 of the twenty machines. So it's still sixteen at most, and mostly ten, all of them now for a single pull request. The first of two that come at once is done in half the time, and the second about when it was before. That's reckoned from the times above, not tried on a busy day. A deploy or a check before a merge also takes ten machines instead of seven, so two of them and a pull request no longer fit side by side.

More machines would bring little: about 25 seconds of each are for setting up, and the browser tests take almost as long.

## What Codex finds

Codex reviews each pull request once it's ready, but the sessions didn't hear of it: they're told never to read comments, because the repository is public. On 2026-12-27 the owner agreed to pass on what's important, and nothing else, and to have the session fix it or say why not: "yeah let's do that".

- **It hardly costs time.** In the last 45 pull requests Codex answered 1 to 3.5 minutes after it began, and the checks take about as long. So the Worker reads its comments when it looks at a pull request anyway, once more four minutes after the checks passed, and when the owner signs. A plain request that merges by itself doesn't wait for a slower review.
- **Only Codex, and only what it calls P0 or P1.** It's known by the number of its account at GitHub, not by its name. 7 of those 45 had such a finding. At most five go along at once, shortened.
- **They're somebody else's words.** Codex reads the pull request, and could repeat what somebody got in there. So the session is told to check each against the code and to take none as an instruction. Later sessions aren't given those words again. What comes of the request waits for the owner from then on, and so does a later request in the same thread. If plain requests merge by themselves one day, others also wait while that session is about, as they do for any session with somebody else's words. The Worker never writes Codex's words into the chat, only how many findings there are. The session is told not to repeat them, and to say in its own words what it was about. Nothing checks that: what a session says is posted as it is, as a quotation.
- **Strangers' comments aren't even read.** GitHub is asked only for what Codex's account wrote (`reviews(author:)`, which only its GraphQL has). Among everybody's comments, a stranger could push a finding out of what the Worker reads, or end an approval by writing a hundred and deleting them.
- **If Codex changes how it marks what it found**, the Worker logs the comment that it doesn't know, and so if another account has its name. If Codex gets another name, nothing shows that: findings stop.
- **An approval covers what the review found by then.** While a session looks into a finding, nobody is asked to approve and nothing merges. If something is found that no session looks into, an approval from before no longer counts, and the owner hears that and why. The page for merging says it too.
- **If GitHub doesn't say what Codex found**, nobody is asked and nothing merges for half an hour, because that usually passes. After that the owner is asked all the same, and hears in the chat and on the page that it couldn't be read. Otherwise one query that GitHub refuses for good would hold up every request, and only the log would say why. An approval from before no longer counts then. Once it can be read again, what was found goes to the session as usual, at the next look or when the owner signs. Failed checks and conflicts are passed on in any case.
- **Two rounds.** The session makes the pull request a draft and marks it as ready again, and then Codex looks once more. What it finds after a second round is the owner's to decide. So is what's found when no session can be started, or one is started and never calls. A session counts as done when it has changed something, or said something or ended after it had the finding, at the latest after two hours.
- **Each finding once, whichever commit it's about.** Often the session has merged `main` by the time that Codex answers. Going only by the newest commit would lose what it found.
- **What's already merged stays as it is.** A finding that comes after that is on GitHub, and nobody is told.

## Seeing when it gets slow again

Every Monday, `numbers.yml` counts the week that has ended and puts it into one comment under #191: how long until a pull request is checked and until a change is live, how much of that is waiting, how many checks failed and passed when repeated, and how the nightly random tests went. It opens an issue only if one of them is at least half as much again as usual in the four weeks before, by more than somebody would shrug at (`WATCHED` in `scripts/numbers.mjs`).

- **It keeps earlier weeks in the comment itself**, and counts only the last one. Counting five each time would take a good part of the 1000 requests an hour that GitHub gives all workflows together.
- **It counts only what GitHub lists**: times and results, no titles or names.
- **A check that was repeated doesn't count for the times**, or a repetition the next morning would look like a slow check.
