# What to ask before a change is ready

> **Status:** current, 2026-12-27. Collected from the reviews and Codex's comments on the first 600 issues and pull requests. Each question is here because the same kind of fault came up in several of them. The numbers are examples to look at.

For whoever wrote a change, and for whoever reviews it. Go through the questions that fit, and answer them from the code, not from memory. Add one when the same kind of fault turns up for the third time, and take out what a lint rule or a type has made impossible.

## What can happen in between

1. **At each `await` and in each callback that comes later:** is the person still in the same chat and the same text box? Have they typed or opened something since? Was something deleted, signed out, or saved by another tab or device? Is it still allowed? What was chosen before the wait is held on to, and what's finished late touches nothing the person is at now (#402, #404, #332).
2. **What if achat ends right here,** between any two steps, or sleeps for an hour? What if the write fails, or what was written is gone? Do the new thing first, and drop the old one, or the note that there's something to do, only when it has worked (#362, #389, #569).
3. **What if no answer ever comes?** The engine's requests have no time limit in browsers, and neither has the browser's storage. Everything that's waited for gets one (`within` and `until` in `src/chat/until.ts`), and so does each place in a queue (`fewAtOnce.ts`): three calls that hung once blocked all that came after. Giving up doesn't stop the call. It can still finish, and undo something newer (#507, #309, #322).
4. **What if the answer is no, or half of one?** "Don't know" is neither yes nor no. A bare 403 or 404 can come from a hotel's network, so only Matrix's own `errcode` counts as a refusal. "Not loaded yet" isn't "gone": delete or create nothing because a list is empty right after the start (#281, #334).
5. **Does every retry end?** Wait as long as the server says, wait longer each time, send a few at a time, stop when nobody wants the answer any more. Count the requests for 300 rooms (#548, #281, #309).
6. **What if it comes twice, late, or in another order?** And what if another device, or another tab, does the same at the same time? Read what the server has right before you change one field of it, make your own writes one after the other, and never write back a whole object from a copy (#283, #284, #216). Don't put things in order by the clocks of different devices.
7. **What does the old version do with this?** An old tab, an old service worker, the old Worker, and the version before after going back all meet what the new one has stored or sent (#284, #613). For `public/sw.js`, go through the rules in [decision 8](decisions/0008-deploying.md), starting from what `main` has now.

## What people see

8. **What does somebody see if this fails, or is slow?** Never nothing, and never "done" when it isn't.
9. **Can a second tap, a held key or a double Enter hit what has taken the place of the first thing?** That goes for everything that appears or moves under a finger, not only for yes and no (`src/app/settled.tsx`). Nor may the guard swallow a real tap. `aria-disabled` alone stops nothing: a press that began too early still counts, unless that was noted at `pointerdown` (#275, #404, #414).
10. **Can anything count as read that wasn't on the screen?** After sending, a jump, a gap, a list that starts over, an answer to "how far was this read" that's older than the newest message. And can what was read in private be told to others? (#554, #564, #507)
11. **Does what a sender hid stay hidden here, too?** Hidden words, a covered photo, its file name. Wherever a message is repeated (quotes, lists, drafts, search, notifications, pins, warnings, what a screen reader says), use `inWords` or `wordsFor` from `src/chat/words.ts`, never `message.body`. (`calledBy` there gives the plain text, so it's only for one's own messages.) Is what's repeated also changed when the message is edited or deleted? (#571, #580, #419, #356)
12. **Can what somebody else chose pass for achat's own words?** Names, titles, file names, ids and links can have characters that turn the direction, look blank or look like quotes, or 5,000 letters. `plainLine` cleans names, and has no length limit, so add one. The same text can also end up in a log, a command, an address, or what Claude is told (#424, #611).

## What it touches

13. **Is anything new kept on the device?** Then signing out and erasing delete it. What a feature keeps goes only if its own `forget…` is in `outsideEngine` (`src/app/App.tsx`). A test fails if it's missing, and another account on the same device sees nothing of it.
14. **Can an extension reach it?** Say who may use it, whether it's `fixed`, and what one gets that's limited to a chat: no ids or addresses that lead elsewhere, no live objects. The lists are in `src/app/extensionPoints.ts` and `src/chat/oneRoom.ts`. If it fails, is slow or is switched off, achat's own behaviour stays (#491, #518).
15. **Does it still hold together with `main`?** Two changes that merge without a conflict can still be wrong together: a covered photo would have lost its cover that way (#580 with #571). Look at what `main` got meanwhile in the same files.

## Whether the tests would notice

16. **Take out each guard of the change, one after the other** (`pnpm mutate`): also the options, the branches for errors, and words such as `'person'` that say who may do something. In most reviews at least one could go and nothing failed.
17. **Can the test fail at all?** Not if it takes what it expects from what it tests, or compares two lists after sorting both.
18. **Does a random test judge by what a person or the server can see?** One that repeats the conditions of the code repeats its faults. It should have the bad cases: closed in the middle, refused, late, another device, a clock that's wrong. Put the old fault back, and it has to find it. New or changed ones get a few minutes of `pnpm fuzz` before the pull request ([fuzzing.md](fuzzing.md)).
19. **Is the stand-in like the real thing?** Ours have been kinder than GitHub and than the engine. What a call means is in its source or its current documentation.
20. **Does it depend on two things being quick?** Two clicks in a test can be a second apart on a busy computer.

## Reviewing somebody else's change

- **In a worktree of your own,** outside of the shared checkouts: `git worktree add --detach "$(mktemp -d)/wt" <commit>`, then `pnpm install --frozen-lockfile && pnpm engine:fetch` in it. Remove it with `git worktree remove --force`, never with `rm -rf`, which follows links into what others use.
- **All worktrees share git's stash and its memory of solved conflicts.** So no `git stash`, and trial merges with `git -c rerere.enabled=false merge`.
- **Try it merged with `main` as well,** not only alone.
- **Say which commit you read,** and of each finding: where, what happens in which case, how bad it is, and whether you ran it or only read it. If there's nothing, say that.
- Change, post and push nothing unless you were asked to.

## Traps in browser tests

- **An overwritten file ends WebKit's process for the storage** if somebody is reading it, and then the page never changes again (#586).
- **In Playwright's WebKit on Linux `screenX` and `screenY` probably don't move with the mouse** (commit 7932ecb). Use `clientX` and `clientY`.
- **Chromium's `getNotifications()` can leave out one that was shown** (`scripts/push-test.mjs`, #623).
- **`untilHeard` in `fixture.mjs` wakes the server,** which sometimes forgets to tell a device of something. It can also hide a real fault, so find the cause first.
