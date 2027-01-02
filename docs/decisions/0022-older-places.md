# 22. A jump to an old message shows only what's around it

> **Status:** built 2026-12-27. The owner agreed to what it changes for people.

A search result, quote, link or reminder can lead to a message far back. achat used to load everything between that message and the newest. For 1,000 messages that took a minute and a half on a processor like a phone's, everything was slower afterwards, and after 5,000 it gave up ([#44](https://github.com/Stvad/achat/issues/44)).

Now the room shows the messages around that one, and loads more in both directions.

## What that means for people

- A line above the text box says that these are older messages, and the ↓ is always there, with the number of what's new, or a dot in a conversation that doesn't notify.
- New messages don't show there, and nothing counts as read. Escape leads out, instead of marking the conversation as read.
- Sending something leads to the newest messages, where it shows. Reactions, edits and deletions stay.
- ↓ opens the room as from the room list: at the first unread message, or else at the end.
- After a quote, or the linked message shown under a link, the button says “↓ Back” instead, with the same number, and leads to where they were, as it does when the original is loaded. After that it's ↓ again.
- Whoever scrolls down to the newest message gets a button that goes on in the usual list, at the same message.
- While achat is still looking for the message and says so, sending something, ↓ and scrolling by hand each call the jump off. Scrolling doesn't in a conversation that was opened for the jump, as from a search result: it would then be somewhere in the middle. Opening something else, such as a photo, doesn't: achat goes on once that's closed.
- The place has an address, so reloading stays, and going back leads to the conversation (at the first unread message, or else at the end), or to the search or the room it began in. A quote or a link in there that leads to another old message takes the first one's place in the browser's history.

## What else was possible

| | Why not |
|---|---|
| Raise the limit of 5,000 | 4,000 messages took over two and a half minutes at full speed, so it wouldn't help |
| Load larger pages | About a tenth faster, which is as much as single runs differ |
| Join the two lists once they meet | The engine's list around a message never gets new ones. achat would have to put one together from two lists that change by themselves, in the part of the code where mistakes hide messages. A button does it without that |
| Load only what's in between and show a gap | The same, with a gap besides |
| Keep the older place out of the address | Reloading, a thread opened from there and the way back would each need a rule of their own |

## Limits

- Going back through the results of a search beside the conversation leads to where that was before the first ([decision 13](0013-threads.md)), but not after reloading: then it opens as usual.
- Only one older place at a time. After following a quote or a link from one to another, there's no way back to the first except by jumping again. A search or the list of reminders does lead back.
- “↓ Back” goes by the one message that was at the top. If that was deleted meanwhile, it leads to the first unread message or the end, like ↓. Quotes followed before that, within the usual list, have no way back any more. If the usual list has started over after a long time without a connection, it shows the same messages as an older place.
- Reactions that came long after a message can be missing on messages that scrolling adds.
- A message only a little farther back than what's loaded opens this way too. Telling the two apart would need a request.
- Older places count among the five rooms and threads that stay up to date, so after several jumps, opening another room asks the server again.
- If the server has a fault, the message isn't found, though it may be there. achat doesn't load everything in between instead.
- Without a connection, only what the device has saved can be found, by going back through it.
