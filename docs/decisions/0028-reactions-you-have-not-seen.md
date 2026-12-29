# 28. Reactions you haven't seen

> **Status:** decided 2026-12-29 by the owner. Built.

Once a notification about a reaction is gone ([decision 24](0024-reactions-that-notify.md)), nothing in achat led to it, and under its message a new one looks like an old one. Now it shows in two places:

| Where | What | Until |
|---|---|---|
| The room list | "Anna reacted ❤️ to “See you at 8”", and a small heart beside the number | The heart until you open the room here, or have read further on another device. The words also give way to anything newer that's said |
| The conversation | A button with a heart that leads to each such message, the one with the newest reaction first, also in threads and far back. The emoji has a ring | Its message was on the screen, or you went there twice and it still wasn't |

- **It's no unread message.** No number counts it, the room doesn't move up, and the filter "Unread" doesn't show it, for the reasons in decision 24.
- **Whichever app it was sent with.** Element doesn't say whose message a reaction is for, so the server can't notify about it. But the engine tells achat of every reaction that arrives (`set_widget_feed`), and whose message it's for is looked up: among what's on the device, or else by asking the server for that one message. Tried with the real engine and Synapse.
- **Only to messages of yours.** A 🚀 of Claude's on what somebody else wrote notifies you without being here.
- **The button never leads past something unread,** because going there would count that as read, as with pinned messages. It says so instead.
- **Muted rooms have it too,** because it makes no sound.

## What counts as seen

Opening a room tells the server that it was read, and with that the server has nothing more to say of a reaction there. So from then on only this device knows which ones you haven't got to (`src/chat/keptReactions.ts`: ids, emoji and who, no words). What follows from that:

- Your other devices take it for seen once you've opened the room here, whether or not you went to the message.
- One in a thread stays in their lists until something newer in the room is read: the server counts it in the thread ([#644](https://github.com/Stvad/achat/issues/644)).
- After signing in, only those count that come from then on.

**Rejected:** a list in the account of what was seen, for all devices. It would be written with every look at a reaction, for a heart too many now and then.

**Rejected:** a page with all reactions. Nobody would remember to look there.

## Limits

- For each room, the engine gets only the newest 20 events that came while achat was closed. A reaction from before those is found when the room is opened, not in the list.
- What came before what goes by the time that each server gives, so with a wrong clock a line can stay too long or give way too early. Opening the room settles it.
