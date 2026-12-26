# 11. Reminders about a message

2026-12-26. **Built.** The owner chose to have our own server time them. Not tried on real phones.

You hold a message, choose "Remind me" and a time. When it comes, your devices notify you, and achat shows the message until you say "Done" or choose another time.

## Where they are kept

In your Matrix account's data, as one list, encrypted with the key that your recovery key unlocks (the engine's sealed account data). So all your devices have them, and the homeserver sees that there is a list, how long it is and when it changes.

- **No recovery key, no reminders.** Without the key the list could only be saved readable, so achat asks for the key instead.
- **Not in the message or room.** Nobody else learns that you want to be reminded.
- **Rejected: room account data**, as for the setting about places in photos. The server would read which message, and when.
- **Rejected: only on the device.** It's simplest, but a reminder set on the phone would be missing on the laptop, and lost with the phone.

A change needs a connection, because saving an old list would undo what another device did. The list has a revision number, so a device knows whether what the last sync brought is older than what it just saved.

## Who wakes a closed app

| | Works with achat closed | Who learns what |
|---|---|---|
| **Our Worker, once a minute (chosen)** | Yes | The Worker: a device's push address, a random id and the time |
| Only achat itself | No | Nobody |
| Matrix delayed events (MSC4140) | Only through a message to yourself, for which servers don't notify you | The homeserver: the time |
| The browser's own scheduled notifications | No browser has them. Chrome tried and stopped | Nobody |
| An entry in the phone's calendar | Yes | Whoever keeps the calendar, often Apple or Google: the time, and whatever the entry says |

The Worker stores a row for each device and reminder, until it's sent or cancelled: address and keys of the push subscription, id, time. It never hears of the room, the sender or the message. Two devices with the same id belong to one person. The service worker finds what a reminder is about on the device itself, and names the room only, as for messages.

- **The id is the permission.** Whoever knows it can move or cancel that reminder. It's random and only in the encrypted list.
- **Each device asks for itself**, when it learns of a reminder. So one that hasn't been opened since won't ring. Moving or removing a reminder reaches all of them at once.
- **Rejected: a Durable Object with an alarm** for each person. It would be exact to the second, but means another kind of storage and a migration that is harder to take back, for less than a minute.

## Running it

- **A migration**, `0005_reminders.sql`. It only adds a table, so the version before it isn't affected.
- **A third cron trigger**, every minute. The free plan allows five for an account.
- **Free**, as far as Cloudflare's published limits go (checked 2026-12-26): 1,440 runs a day of 100,000 requests, and a few rows read each time of 5 million a day. A run may take 10 ms of computing, so it sends ten at most and the rest a minute later.
- **How exact:** at the next full minute, plus whatever the push service takes. If that has trouble, again every minute for a day.

## To check on real phones

- That it arrives with achat closed, and how late. An iPhone that loses its subscription silently (see the roadmap) also misses reminders. They still show when achat is opened.
- Whether tapping the notification leads to the message.
