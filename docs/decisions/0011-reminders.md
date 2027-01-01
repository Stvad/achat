# 11. Reminders about a message

2026-12-26. **Built.** The owner chose to have our own server time them, and to have them ring on all of a person's devices. Not tried on real phones.

You hold a message, choose "Remind me" and a time. When it comes, your devices that have notifications on ring, and achat shows the message until you say "Done" or choose another time. It shows above the list of chats, which has them all. On a phone, where a chat covers that list, the chat itself also shows one, but only if it's about a message there or in one of its threads (changed 2026-12-31: before, every chat showed it).

## Where they are kept

In your Matrix account's data, as one list, encrypted with the key that your recovery key unlocks (the engine's sealed account data). So all your devices have them, and the homeserver sees only that there is a list, how long it is and when it changes.

- **No recovery key, no reminders.** Without the key the list could only be saved readable, so achat asks for the key instead.
- **The message's sender, its first 140 characters and its warning are in the list too**, as they were when you set the reminder. Asking for the message later could tell the homeserver which one it is, and needs a connection. The cost: if someone deletes or edits the message, your reminder still has the old words until you're done with it.
- **A reminder about a photo or a video has a tiny picture of it with it** (since 2026-12-31): a JPEG of 64 by 64 pixels, 1.5 to 3.6 KB. It's made from what's on the screen when you set the reminder. If the photo isn't loaded then, or its sender hid it, there's none. The cost: the homeserver sees the list grow by that much, so it can guess that a reminder is about a picture, though not which.
- **Rejected: keeping the photo's address and key, and loading it as a quote does.** It's sharper and takes less room. But each device that doesn't have the photo would ask the server for exactly that one when the reminder shows.
- **The sender's Matrix id is in there too**, so that of someone you ignore by now, achat shows only that there's a reminder, whose message it's about and where, but none of its words. Only the server knows whom you ignore. Until it answers, what it said last counts, which each device keeps until you sign out. Where it has never said so, no reminder shows its words. Those set before have only the name, so their words always show.
- **When the list gets long, pictures go first**, those of the latest reminders before others, and never a reminder or its words. An event may have 64 KB, and achat lets the list have 60,000 bytes as it's sent, encrypted (`src/chat/sentSize.ts`). That's room for about 15 pictures.
- **Without a connection**, also right after a start, achat shows the list as this device last had it. The engine asks the server each time and keeps nothing, so achat keeps a copy (`src/engine/listCopies.ts`): as the server has it, encrypted, and the engine opens that with the key it keeps. So nothing more is readable on the device. It doesn't depend on notifications, and goes at sign-out. It's only for showing: a change needs the server's own list, and notifications go by that, too. What was dealt with on another device can still show, until the server has answered. While the server can't be reached, achat asks it ever more rarely, and at once when syncing works again.
- **An achat from before pictures** reads the list, and writes it without pictures and ids if something is changed there. No reminder and no words are lost.
- **Rejected: room account data**, as for the setting about places in photos. The server would read which message, and when.
- **Rejected: only on the device.** It's simplest, but a reminder set on the phone would be missing on the laptop, and lost with the phone.

A change needs a connection. Each change starts from what the server has at that moment. The list has a revision number, so a device can tell an answer that is older than what it has just saved. Matrix has no way to save only if nothing changed meanwhile, so if two devices change the list within the same moment, one change is lost. A dishonest homeserver could also bring an old list back.

## Who wakes a closed app

| | Works with achat closed | Who learns the time |
|---|---|---|
| **Our Worker, once a minute (chosen)** | Yes | The Worker |
| Only achat itself | No | Nobody |
| Matrix delayed events (MSC4140) | Only through a message to yourself, which servers don't notify you about | The homeserver |
| The browser's own scheduled notifications | Google [stopped working on them](https://developer.chrome.com/docs/web-platform/notification-triggers) | Nobody |
| An entry in the phone's calendar | Yes | Whoever keeps the calendar, often Apple or Google |

A device tells the Worker the whole list again at every start and after every change: random ids and times. So nothing depends on one call arriving. What the Worker stores, and when it's gone:

- **Each device's push address**, under a random id that stands for the list. It stays even with no reminder waiting, because a reminder set on the laptop should also ring on a phone that nobody has opened since. For the same reason, a device with notifications on makes an empty list if there's none, so the Worker has the addresses even of people who never use reminders. An address goes when notifications are turned off there, when that device signs out, when any device of that person finds that it was signed out, and when the push service says that the subscription is dead.
- **The time of each reminder**, until it's sent or removed.

Two devices' lists can arrive at once or in the wrong order, so the Worker takes a list over in one transaction, and only if no device of that list has sent a newer revision.

It never hears of the room, the sender or the message. The service worker finds them on the device. If the phone hasn't heard of the reminder yet, the notification says only that there is one.

- **The list's id is the permission.** Whoever knows it can change those times, and see the push keys they're for. It's random, and only in the encrypted list.
- **Rejected: a Durable Object with an alarm** for each person. It would be exact to the second, but it's another kind of storage to look after, for less than a minute.

### What the notification says

Since 2026-12-31: who wrote the message and how it begins, as in the notification of a message, with "Reminder" before the chat's name. The encrypted list can't be read while achat is closed, so each device keeps a copy of what's needed.

- **What's kept:** the message's sender and its first 140 characters, readable, in the small database that the service worker reads (`public/sw/kept.js`). The engine's own database on the same device holds the messages themselves readable, too (looked at in Chromium and WebKit, December 2026).
- **Only while** notifications are on and show "Name and message", and only of a chat that no extension of yours hides or shortens. Never of a message with a warning, and with "only what's certain", not of one whose sender nobody can check. What's behind a spoiler isn't put into the list. In all those cases the notification says "Reminder about a message", with the chat's name unless an extension hides that, too.
- **Until** the reminder is done, removed or replaced, as soon as this device hears of it, or until one of the above changes. Signing out, turning notifications off and choosing that they show less empty it at once. If the server ended the login, it's emptied when achat is opened next. What depends on the list, such as "only what's certain", waits until achat has read that again. Until then the service worker leaves such words out. Choosing to show less also takes such a notification off the screen, as it does with those of messages. The reminder stays in achat.
- **If the message was deleted meanwhile**, the notification says none of its words, if this device's engine has heard of that and its database answers within a second. achat's own list goes on having them, as said above. An edit isn't followed: the notification has the old words.
- **Rejected: reading the message from the engine's database when the push comes.** Nothing new would be kept. But it's there only on a device that has loaded it, and nobody could tell there whether achat would warn about it.

### Devices with notifications off, or signed out from elsewhere

The homeserver keeps a "pusher" for each device with notifications on, and deletes it when that device is signed out, wherever that's done. (Tried with Synapse 1.167.1 only.) Any device of the account can read them. So:

1. A device with notifications off tells the Worker the times too, if another device has an achat pusher. Otherwise a reminder moved or removed there would still ring elsewhere at the old time.
2. The Worker answers with the push keys of the devices that it wakes for this list.
3. The device then asks the homeserver for the pushers, and has the Worker forget each device whose pusher is gone. Otherwise a phone signed out from elsewhere would go on ringing, with the names of rooms and the beginnings of messages.

Because of this, the Worker learns three things that it wouldn't otherwise:

- **That one more device belongs to the list.** Like any server, it sees the network address that a call comes from. Our code neither stores nor logs that.
- **Each change as soon as it's made**, not only when a device with notifications on is next opened.
- **That a device was signed out from elsewhere.**

About people with notifications off everywhere it learns nothing. Only when that has just become so does each device that told it before tell it once more, because there may be a signed-out device to forget. The pushers of other apps, such as Element, never leave the device.

- **The order matters.** A device gives the Worker its key only once the homeserver has it, and the pushers are read only after the Worker has answered. So a key without a pusher is gone, not new. If the homeserver doesn't answer, nobody is forgotten. The same goes if its answer leaves out the device that asks, which only one with notifications on can tell. So a homeserver that wrongly says there are no pushers could silence reminders, until each device is opened again.
- **What stays:** a signed-out phone rings until achat is opened on another of the person's devices. If that one has notifications off, and wasn't opened while the phone was still signed in, it doesn't know of the phone and tells the Worker nothing. And after starting over with a new recovery key there's a new list, and nobody can read the old one: a phone signed out by then rings for what was still in it. The phone's messages stay on it in any case.
- **Rejected: keeping the devices' addresses in the encrypted list.** The homeserver already has the pushers, and keeps them right by itself.

## Running it

- **A migration**, `0005_reminders.sql`. It only adds tables, so the version before it isn't affected.
- **A third cron trigger**, every minute, out of five that the free plan allows for an account.
- **Free**, by Cloudflare's published limits (looked up 2026-12-26): 1,440 runs a day where 100,000 requests are allowed, and a few rows read each time of 5 million a day. Anyone who finds the address could store rows of their own, so there's a limit of a thousand for everybody together. Filling it, or asking thousands of times a day, would stop new reminders from ringing. achat would still show them, and removing one still works.
- **How exact:** at the next full minute, plus whatever the push service takes. If that has trouble, again every minute for a day.

## To check on real phones

- That it arrives with achat closed, and how late. An iPhone that loses its subscription silently ([the notification test](../notification-test.md) looks for that) also misses reminders. They still show when achat is opened.
- That tapping the notification leads to the message, and that it says who wrote what. Also on an iPad on which achat stayed open (#854).
- How an iPhone shows the empty date and time field.
