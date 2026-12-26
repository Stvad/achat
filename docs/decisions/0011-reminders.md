# 11. Reminders about a message

2026-12-26. **Built.** The owner chose to have our own server time them, and to have them ring on all of a person's devices. Not tried on real phones.

You hold a message, choose "Remind me" and a time. When it comes, your devices that have notifications on ring, and achat shows the message until you say "Done" or choose another time.

## Where they are kept

In your Matrix account's data, as one list, encrypted with the key that your recovery key unlocks (the engine's sealed account data). So all your devices have them, and the homeserver sees only that there is a list, how long it is and when it changes.

- **No recovery key, no reminders.** Without the key the list could only be saved readable, so achat asks for the key instead.
- **The message's sender, its first 140 characters and its warning are in the list too**, as they were when you set the reminder. Asking for the message later could tell the homeserver which one it is. It also works offline. The cost: if someone deletes or edits the message, your reminder still has the old words until you're done with it.
- **Rejected: room account data**, as for the setting about places in photos. The server would read which message, and when.
- **Rejected: only on the device.** It's simplest, but a reminder set on the phone would be missing on the laptop, and lost with the phone.

A change needs a connection. The list has a revision number, so a device can tell that the last sync is older than what it has just saved. Before each change, it also asks the server whether it has the same encrypted list as this device. If not, it waits up to ten seconds for the newer one, because a phone that has just woken up can take a while to hear of it. Matrix has no way to save only if nothing changed meanwhile, so if two devices change the list within the same moment, one change is lost. A dishonest homeserver could also bring an old list back.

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

It never hears of the room, the sender or the message. The service worker finds the room's name on the device. If the phone hasn't heard of the reminder yet, the notification says only that there is one.

- **The list's id is the permission.** Whoever knows it can change those times, and see the push keys they're for. It's random, and only in the encrypted list.
- **Rejected: a Durable Object with an alarm** for each person. It would be exact to the second, but it's another kind of storage to look after, for less than a minute.

### Devices with notifications off, or signed out from elsewhere

The homeserver keeps a "pusher" for each device with notifications on, and deletes it when that device is signed out, wherever that's done. (Tried with Synapse 1.167.1 only.) Any device of the account can read them. So:

1. A device with notifications off tells the Worker the times too, if another device has an achat pusher. Otherwise a reminder moved or removed there would still ring elsewhere at the old time.
2. The Worker answers with the push keys of the devices that it wakes for this list.
3. The device then asks the homeserver for the pushers, and has the Worker forget each device whose pusher is gone. Otherwise a phone signed out from elsewhere would go on ringing, with the names of rooms.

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
- That tapping the notification leads to the message.
- How an iPhone shows the empty date and time field.
