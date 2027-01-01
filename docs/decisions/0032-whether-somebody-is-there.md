# 32. Whether somebody is there

> **Status:** approved by the owner 2027-01-01, with 30 seconds and the focus, and that only the open conversation stays quiet. Tried in tests, and how the focus behaves in the iPad simulator. Not tried on a phone.

What comes into an open chat counts as read, and makes no notification. Both are only right if somebody is in front of it. That a page is visible doesn't say so: a computer can stand there with a chat open for hours, and Chrome on Android calls a window visible that never came up after a tap.

So achat asks whether **somebody is there** (`src/app/attendance.ts`):

- It's on the screen, and no other window has the focus. Whoever turns to another one is gone at once. They're back when they turn to achat again or touch it, and not by a mouse that only moves over it.
- Within the last 30 seconds they touched it, typed, scrolled or moved the mouse over it. Opening achat, turning to its window or tapping one of its notifications counts too, once it has drawn something. Scrolling alone doesn't, because browsers scroll by themselves as well, so a screen reader that only scrolls isn't noticed.
- While they record a voice message, or a video plays in achat, the 30 seconds begin only when that's over. A feature says so with `createStay` or `useStay`. Not while a voice message plays: whoever listens needn't look, and can have put the phone down (the owner, 2027-01-01).

All that means "seen" goes by this: messages, reactions, and whether a notification is needed.

Otherwise it's as if achat were in the background. What comes is announced, stays new on every device, and waits below the line "New messages" until somebody is back.

## Only what's open stays quiet

While somebody is there, what comes into the conversation in front of them makes no notification. Everything else is announced as if achat were in the background, by the same settings, and with its sound.

- **A place is a room without its threads, or one thread** (`src/app/openPlaces.ts`). It's open while its messages are drawn and no page lies over them, such as the one about the room. That's also when they can count as read. On a wide screen a room and a thread can both be open. With only the list or Settings there, nothing is.
- **The page says which places are open** when the service worker asks whether somebody is there (`openPlaces` in `public/sw/tap.js`). All windows on the screen are asked, and a place counts if one with somebody in front has it. A page from before this can't say where somebody is, so everything is announced until it's loaded anew, and its own list can still take down a reaction too soon.
- **With "Only that something came"** the server sends only ids, and not in which thread a message is. So the service worker asks the page, which can find that out. If it can't within a second, the notification comes.
- **A reaction** doesn't say in which thread its message is. It's left out if anything of that room is open.
- **Reminders** never asked, and come in any case.
- **An older place** in a room ([decision 22](0022-older-places.md)) counts as that room, like one where somebody has scrolled up.

A notification can now come a moment before achat itself hears of the message. achat's own list then lacks what's new, which looks the same as having been seen. So for the first 10 seconds that list takes no notification down and lowers no number (`HEARS_MS`), unless achat has got all from the server since the push, as when it was only just opened. Messages never went by it, only by what was read for certain. An invitation stays until it's answered. The other way round, a push can come after its message was read. So the service worker tells achat of each notification that it shows, and achat looks a second later whether it can go.

**What that costs:** whoever only reads along, without touching anything for 30 seconds, gets a notification, and the chat stops scrolling until they do something. A chat beside one's work announces each message, also in the middle of a conversation. And whoever writes in one chat hears of each message in the others, one sound a minute for each at most.

**What's left:** a message that comes within 30 seconds after somebody has left the computer, with achat in front, still counts as read. So does one that comes while a video plays that nobody watches, which can go on for ever with one that repeats. A push that comes before achat has the message itself makes no notification for the open conversation, also if somebody leaves it in that moment: then it's only new in the list.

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

Element also tells the server that something was read only while somebody is doing something, within 0.7 seconds. While somebody is there, it leaves out only notifications about the conversation on the screen, as achat does.

| Rejected | Why |
|---|---|
| Two minutes, and the focus doesn't matter (built first) | Whoever turns to another window is clearly gone, and what came then wasn't announced |
| No notification at all while somebody is there (built first) | What comes elsewhere shows only in the list, and on a phone not even that is on the screen |
| The service worker compares the addresses of the windows | An address doesn't say that a page or a thread lies over the room, and would be a second rule beside what counts as read |
| Count only what's touched right then | Messages would stay new in front of somebody who reads them |
| Ask the browser whether somebody is at the computer (`IdleDetector`) | Only Chromium has it, and it asks for a permission |
| Only repair what counts as read | The computer itself would go on without a notification |
