# 32. Whether somebody is there

> **Status:** approved by the owner 2027-01-01, with 30 seconds and the focus. Tried in tests, and how the focus behaves in the iPad simulator. Not tried on a phone.

What comes into an open chat counts as read, and while achat is on the screen there's no notification. Both are only right if somebody is in front of it. That a page is visible doesn't say so: a computer can stand there with a chat open for hours, and Chrome on Android calls a window visible that never came up after a tap.

So achat asks whether **somebody is there** (`src/app/attendance.ts`):

- It's on the screen, and no other window has the focus. Whoever turns to another one is gone at once. They're back when they turn to achat again or touch it, and not by a mouse that only moves over it.
- Within the last 30 seconds they touched it, typed, scrolled or moved the mouse over it. Opening achat, turning to its window or tapping one of its notifications counts too, once it has drawn something. Scrolling alone doesn't, because browsers scroll by themselves as well, so a screen reader that only scrolls isn't noticed.
- While they record a voice message, or a video plays in achat, the 30 seconds begin only when that's over. A feature says so with `createStay` or `useStay`. Not while a voice message plays: whoever listens needn't look, and can have put the phone down (the owner, 2027-01-01).

All that means "seen" goes by this: messages, reactions, and whether a notification is needed (`public/sw/tap.js`).

Otherwise it's as if achat were in the background. What comes is announced, stays new on every device, and waits below the line "New messages" until somebody is back.

**What that costs:** whoever only reads along, without touching anything for 30 seconds, gets a notification, and the chat stops scrolling until they do something. A chat beside one's work announces each message, also in the middle of a conversation.

**What's left:** a message that comes within 30 seconds after somebody has left the computer, with achat in front, still counts as read. So does one that comes while a video plays that nobody watches, which can go on for ever with one that repeats.

**What browsers say about the focus:** no event tells that it went from a frame on the page to another window, so `document.hasFocus()` is asked each time. But only once the browser has said that achat has it: a page can start without (seen in Safari), and then nothing would ever count as read. A touch or a key proves it in any case.

| | When another app beside achat is touched |
|---|---|
| Computers | The focus goes (read in the code of Chromium, WebKit and Firefox) |
| Chrome on Android | The focus goes, because only one app is the one in use (read in `ViewEventSinkImpl.java`) |
| Safari on an iPad | Nothing is told, and `hasFocus()` stays true (measured in the simulator, iPadOS 27.3, with two windows, also while the other app had the keyboard). So there only the 30 seconds count |

Also measured there: an installed page has the focus from the start, loses it when it goes to the background, and has it again on return. Neither the address bar nor the share sheet takes it away. On computers the address bar should, as another window does.

**If achat doesn't answer** the service worker within a second, the notification comes. That can be a page from before this, one that's still starting, or one that's busy.

**Others** (January 2027, from their public code):

| | Gone after | When the window loses the focus |
|---|---|---|
| Signal Desktop | 15 seconds | At once |
| Telegram Desktop | 30 seconds without input on the whole computer | After about 5 seconds |
| Element Web (`UserActivity.ts`, `TimelinePanel.tsx`, `Notifier.ts`) | 2 minutes | At once |

Element also differs in two more ways. It tells the server that something was read only while somebody is doing something, within 0.7 seconds. And while somebody is there, it leaves out only notifications about the conversation on the screen, where achat leaves out all.

| Rejected | Why |
|---|---|
| Two minutes, and the focus doesn't matter (built first) | Whoever turns to another window is clearly gone, and what came then wasn't announced |
| Count only what's touched right then | Messages would stay new in front of somebody who reads them |
| Ask the browser whether somebody is at the computer (`IdleDetector`) | Only Chromium has it, and it asks for a permission |
| Only repair what counts as read | The computer itself would go on without a notification |
