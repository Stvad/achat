# 22. A jump to an old message shows only what's around it

> **Status:** built 2026-12-27. The owner agreed to what it changes for people.

A search result, quote, link, notification or reminder can lead to a message far back. achat used to load everything between that message and the newest. For 1,000 messages that took a minute and a half on a processor like a phone's, everything was slower afterwards, and after 5,000 it gave up ([#44](https://github.com/Stvad/achat/issues/44)).

Now the room shows the messages around that one, and loads more in both directions.

## What that means for people

- A line above the text box says that these are older messages, and the ↓ is always there, with the number of what's new, or a dot in a conversation that doesn't notify.
- New messages don't show there, and nothing counts as read. Escape leads out, instead of marking the conversation as read.
- Sending something leads to the newest messages, where it shows. Reactions, edits and deletions stay.
- ↓ opens the room as from the room list: at the first unread message, or else at the end.
- Whoever scrolls down to the newest message gets a button that goes on in the usual list, at the same message.
- The place has an address, so reloading stays, and going back leads to the conversation (at the first unread message, or else at the end), or to the search or the room it began in. A jump from one old message to another that isn't there takes the first one's place in the browser's history.

## What else was possible

| | Why not |
|---|---|
| Raise the limit of 5,000 | 4,000 messages took over two and a half minutes at full speed, so it wouldn't help |
| Load larger pages | About a tenth faster, which is as much as single runs differ |
| Join the two lists once they meet | The engine's list around a message never gets new ones. achat would have to put one together from two lists that change by themselves, in the part of the code where mistakes hide messages. A button does it without that |
| Load only what's in between and show a gap | The same, with a gap besides |
| Keep the older place out of the address | Reloading, a thread opened from there and the way back would each need a rule of their own |

## Limits

- Only one older place at a time, so there's no way back from the second one to the first except by jumping again.
- Reactions that came long after a message can be missing on messages that scrolling adds.
- A message only a little farther back than what's loaded opens this way too. Telling the two apart would need a request.
- Without a connection, only what the device has saved can be found, by going back through it.
