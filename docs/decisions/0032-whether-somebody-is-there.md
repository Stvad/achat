# 32. Whether somebody is there

> **Status:** built 2027-01-01, not approved yet. Tried in tests, not on a phone or with Safari.

What comes into an open chat counts as read, and while achat is on the screen there's no notification. Both are only right if somebody is in front of it. That a page is visible doesn't say so: a computer can stand there with a chat open for hours, and Chrome on Android calls a window visible that never came up after a tap.

So achat asks whether **somebody is there** (`src/app/attendance.ts`): it's on the screen, and within the last two minutes they touched it, typed, scrolled or moved the mouse over it. Opening achat, turning to its window or tapping one of its notifications counts too, once it has drawn something. Scrolling alone doesn't, because browsers scroll by themselves as well, so a screen reader that only scrolls isn't noticed. All that means "seen" goes by this: messages, reactions, and whether a notification is needed (`public/sw/tap.js`).

Otherwise it's as if achat were in the background. What comes is announced, stays new on every device, and waits below the line "New messages" until somebody is back.

**What that costs:** whoever only reads along, without touching anything for two minutes, gets a notification, and the chat stops scrolling until they move the mouse. On phones the screen has usually gone dark by then, except while a video plays or a voice message is being recorded. Then each message that comes makes a notification, which can be heard in the recording. That's not worth a rule of its own until it bothers somebody.

**What's left:** a message that comes within two minutes after somebody has left still counts as read.

**If achat doesn't answer** the service worker within a second, the notification comes. That can be a page from before this, one that's still starting, or one that's busy.

**Element Web** (read in `UserActivity.ts`, `TimelinePanel.tsx` and `Notifier.ts`, January 2027) has the same two minutes, and differs in three ways. Nobody is there once its window loses the focus. It tells the server that something was read only while somebody is doing something, within 0.7 seconds. And while somebody is there, it leaves out only notifications about the conversation on the screen, where achat leaves out all.

| Rejected | Why |
|---|---|
| Nobody is there as soon as the window loses the focus | A chat beside one's work would ring for each message, also in the middle of a conversation |
| Count only what's touched right then | Messages would stay new in front of somebody who reads them |
| Ask the browser whether somebody is at the computer (`IdleDetector`) | Only Chromium has it, and it asks for a permission |
| Only repair what counts as read | The computer itself would go on without a notification |
