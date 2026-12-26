# Watching newcomers

> **Status:** current, 2026-12-26.

Whoever builds achat knows what the shield means and where threads are. `pnpm newcomers` shows it to somebody who doesn't: small models (Haiku) that get one goal in everyday words, such as "Bob asked you something, answer him where he asked", and a phone or a computer with achat open. They say what they expect before each step and what surprised them after it. A report collects that with a picture of every step.

```bash
pnpm build && pnpm newcomers
```

That's every goal twice and takes about half an hour, with up to three at a time. Names of goals run only those. The other options are at the top of `scripts/newcomers/run.mjs`. For people who weren't there last time, use another `--first`. It needs Claude Code signed in, and uses its account. It isn't part of any check: what comes out is for reading, not for passing.

## What they get

- **Their own world.** Each has a Matrix server on this computer, with friends and two weeks of made-up chats (`chats.mjs`), and a browser with the built app. The app believes it talks to matrix.org, but in that browser every name leads to this computer, so nothing gets out.
- **Only what people have.** One in two gets pictures of the screen and says where to tap. The others get what a screen reader would say about what's in sight. They have no files, no other tools, and can't see whether a tap did anything except by looking.
- **A character.** Careful, in a hurry (some taps come twice), or easily distracted (goes away in the middle and comes back). Each is used to another app.
- **Somebody who checks.** They also say "done" when it isn't. So each goal looks at the server, a friend's app or the page for whether it happened. Where the goal was to find something out, it compares their answer.

## Reading the report

A small model fails for reasons of its own. Something counts if two or more stumble there, or if you see on the same picture why a person would. Then it's one of these:

| | |
|---|---|
| Broken | A test that fails first, then the fix |
| Misleading or unclear words | Fix them, with a picture before and after |
| Hard to find | Fix it if a small change helps, otherwise an issue |
| The model's own fault | Leave it. If it keeps happening, the goal or the tool is unclear |

What it can't show: how things feel under a finger, the keyboard covering half of a phone's screen, real notifications, Safari.

A new goal goes into `goals.mjs`. It mustn't say what anything in achat is called or where it is.
