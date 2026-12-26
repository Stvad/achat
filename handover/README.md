# Handover: closer to Slack in how pleasant achat is to use

> Notes between sessions. Delete this folder before anything here becomes a pull request.

Discovery was stopped early, on purpose, when the work moved to another machine. **No finding went through the checking step.** What follows was seen by whoever is named, once.

## What's on this branch, on top of `ec4b028`

1. **The stage** (`scripts/stage.mjs`, `scripts/stage/`, its README says how): the built app with an invented person, four friends and ten days of conversations, as a phone and a computer. It takes Playwright steps over HTTP, at an address with a secret in it. Tried by the author and three agents. It could be a pull request of its own.
2. **Today, Yesterday, Wed** instead of dates (`src/app/When.tsx`, `src/app/dates.ts`), also right past midnight. `pnpm quick` passed on top of `3dc91b5`, each guard was seen to fail a test, and it was looked at on the phone size. Still to do: `/areview` (two of its three readers were stopped), the browser scenarios, a pull request from its own branch.
   The third reader suggests, not applied: `useSyncExternalStore` already skips an unchanged snapshot, so `When.tsx` needs no `now` and no comparing; `formatWhen` can use `nearDay`; one shared `sameYear` for `dates.ts` and `reminders/times.ts`.
3. **This folder**: `slack-reading.md` and `slack-doing.md` (what Slack does, with sources, and where other messengers do one-on-one chat better), and `discovery-workflow.js.txt`.

## Seen in the app, by the author (pictures looked at)

- In a one-on-one chat the friend's name stands over every group of messages, though it's already the title.
- Every message has its time on a line of its own, so short messages are twice as high as they need to be.
- "Encrypted" is a word in every header, next to the threads chip.
- In a group there are no faces beside messages, only grey names.
- On a computer, reacting takes: hover, ⋯, a menu in the middle of the page with everything dimmed, pick. Slack has a toolbar at the message.
- On a computer, the ⋯ of a row in the room list covers its time.
- The first conversation opened after a start took 1.6 to 3 s to show anything; later ones about 60 ms. Measured before #184 was merged, on a busy Mac.

## Noted by agents, not checked

- Reading: a quote of a photo shows its file name; links have no preview (is that a decision?); one emoji alone sits in a tall bubble. "Loading…" and grey photos for up to 45 s, as if requests waited for the running sync: maybe only the stage.
- Threads: a thread opened on the phone showed "Loading…" without the message it's about, over 12 s, twice; it settled later. A thread with four replies made four requests to the server one after another, about 1.5 s. The header says only "Thread", not which room. One's own picture shows as initials among those who answered.
- Finding a conversation: the agent was stopped before it wrote anything down. Writing and sharing: not started.

## Extension points it probably needs

A guess until the list is ranked: something beside a message (a face), quick actions at a message on a computer (`messageActionsFacet` has the actions, but nothing says which are quick), how messages are grouped and where their time goes, sections and order of the room list, an item in the room's header other than a control (for "Encrypted"). The rule for new work is in pull request 190 (draft).

## Left out, and why

- Keyboard shortcuts: #189 builds them. The late "New messages" line: #184, merged. The first minute: the session on first-timers.
- From Slack: workspaces, managing channels, workflows, canvases, custom sections, saved views of activity, scheduled statuses, two layouts, an activity tab apart from the list. A list by the newest message with a preview already does that for a dozen chats.
- Better elsewhere than in Slack, so not to be "fixed": swiping to answer with a quote, who has read it, chips such as Unread over the list. achat has all three.

## The workflow

`discovery-workflow.js.txt`, run with `args: {repo, notes, up, snap}`: the checkout, a folder for notes, a command that starts a stage and prints its address, and a folder with `dist/`, `public/` and `.local/synapse-*` that doesn't change meanwhile. Two agents read about Slack (done, their files are here). Five go through the app by situation, three at once: finding, reading, threads, writing, sharing. Two then try to refute every finding in a fresh stage. Each keeps a notes file from the first minute, so that one that's cut off can go on. Ranking and the message to the lead are done by hand afterwards.
