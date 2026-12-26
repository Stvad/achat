# 16. How a request gets live quickly

2026-12-26. **Accepted** by the owner, who asked for about five minutes, as on Just Write. What's checked before something goes live hasn't become less.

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
| **One full check** | The session runs `pnpm quick` and the browser scenarios its change concerns. GitHub runs everything, on seven machines at once |
| **Review meanwhile** | The pull request is a draft while GitHub checks it and other agents review it. Nobody is asked for a ✅ before both are done |
| **Not the same code twice** | A deploy leaves the checks out if exactly this code has passed them ([decision 8](0008-deploying.md)) |
| **A faster upload** | The release is built during the checks, and large files are fetched eight at a time |

- **Going live before the browser test** was the owner's to decide, and they chose to keep waiting. It would save about a minute, and a broken page here can cost keys, not only a reload.
- **The review by several agents stays**, for small changes too. In #70 it found that a forwarded photo could give away where it was taken, which no test had noticed.
- **Leaving small flaws for later**, if they were there before the change, was proposed and turned down by the owner. They're fixed in place, as `AGENTS.md` says, even though a second round takes about five minutes.
- **A ✅ while the checks still run** was planned and dropped. When the review asks for nothing, it should be done soon after the checks: in #117 it took 1.5 minutes longer. So there's little to gain, for more rules in the one place that decides what may merge.

## Before and after

Each from one request, so these are examples and not averages.

| | Before (#82) | After (#117) |
|---|---|---|
| Message to pull request | 39.5 min | 2.6 min |
| Message to asking for a ✅ | not recorded | 11.8 min |
| Merge to live | 4.4 min | 4.3 min, with all checks run again |

The second is the smaller change of the two: a few lines of layout, against a new behaviour of the quick reactions. The first round of checks and review was over after 6.5 minutes. The other five were for a second round, about very long names, most of which had been a flaw before.

The way from merge to live isn't quicker yet in this example. #117 was merged by hand and not by a ✅, and a deploy leaves the checks out only after a ✅. They took 2.6 of the 4.3 minutes, and 0.7 more went by until GitHub had a machine for the upload. Without the checks it should be under two minutes, but no deploy has shown that yet.
