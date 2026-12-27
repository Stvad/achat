# What reviews keep finding

> **Status:** current, 2026-12-27. From the reviews and Codex's comments on the first 600 issues and pull requests.

For whoever wrote a change, and for whoever reviews it. Only what came up again and again, or can't be seen in the code. Take a line out once a type or a lint rule makes the fault impossible.

**In between**
- After each `await`: is the person still in the same chat and text box? Was something deleted, signed out, or saved by another tab or device?
- achat can end between any two steps, and Safari can lose what was stored. Do the new thing first, then drop the old one.
- The engine's requests and the browser's storage can hang for ever. `within` and `until` (`src/chat/until.ts`) limit the wait, but don't stop the call: it can still finish later.
- Only Matrix's own `errcode` is a refusal. A bare 403 or 404 can come from a hotel's network, and an empty list right after the start isn't empty yet.
- Retries end, wait as long as the server says, and are counted for 300 rooms.
- Other devices write to the same account data. Read it right before changing one field, and don't order things by the clocks of different devices.
- The version before, still open in a tab or back after a revert, meets what this one stores.

**On the screen**
- Nothing counts as read that wasn't on the screen, and what was read in private is told to nobody.
- What a sender hid stays hidden wherever a message is repeated: `inWords` or `wordsFor` (`src/chat/words.ts`), never `message.body` or `calledBy`.
- Names, titles and file names can pass for achat's own words. `plainLine` cleans them, but sets no length limit.
- A second tap or a held key can hit what has just appeared (`src/app/settled.tsx`). `aria-disabled` alone stops nothing.

**Around it**
- What a feature keeps on the device is deleted on signing out only if its `forget…` is in `outsideEngine` (`src/app/App.tsx`).
- What's new in the chat API or an extension point needs a decision on what extensions get (`src/chat/oneRoom.ts`, `src/app/extensionPoints.ts`): no ids or addresses that lead to other chats, no live objects.
- Two changes can merge without a conflict and still be wrong together. Try it merged with `main`.

**Tests**
- In most reviews, one guard could be taken out and no test failed (`pnpm mutate`).
- A random test that repeats the code's own conditions repeats its faults. Put the old fault back: it has to find it.
- Our stand-ins have been kinder than GitHub and the engine. What a call really does is in its source.
- `untilHeard` (`scripts/browser/fixture.mjs`) wakes the server, which can hide a real fault.

**Reviewing** happens in a worktree of your own, removed with `git worktree remove --force`. `rm -rf` follows links into what others use. All worktrees share git's stash and its memory of solved conflicts, so no `git stash`, and trial merges with `git -c rerere.enabled=false merge`.
