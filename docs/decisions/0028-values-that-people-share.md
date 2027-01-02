# 28. Values that people in a conversation share

> **Status:** current, 2026-12-29.

An extension of a conversation could send messages and reactions, and nothing else. So a count, a vote or a score that everybody sees had to be a message each time. Somebody wanted a button whose count is the same for all.

**Each person has a value of their own under a name** (`chat.values`, `src/chat/values.ts`). A shared count is the sum of all. With one value for everybody, two who press at once would each write "one more than before", and one press would be lost.

**It's a custom event in the conversation, not room state.** State would be simpler to read, but it's never encrypted, and in most groups only moderators may set it.

**It points at the event that made the room, with `m.replace`.** Measured with Synapse 1.167.1:

- The server can list what points at an event without reading it, so the values are found however long ago they were set.
- By default, people's push rules notify them of everything encrypted, because the server can't tell what it is. What replaces something is the exception. With another relation, each press was a notification. With this one it's none, and the conversation is neither unread nor moved up in the list.

It isn't an edit in Matrix's sense, because the first event is somebody else's and of another type. Apps should ignore it then. That was tried only with achat's own engine.

**Each value has a number that goes up** with each change, and the higher one counts. So it doesn't matter in which order events arrive, how often, or how late: an echo from before, an old answer of the server, or a laptop that was asleep can't put a value back. The number is the time in milliseconds, or one more than the last one if that's higher.

**Each event has all that its sender knew,** of all names. What somebody says of themselves counts before what others say of them. So one page of the newest hundred is enough among people who mean well.

**A device without the keys sees locked messages** where these are, because the engine lists all that it can't decrypt. So achat asks the server which of them are values, and leaves those out.

**Each says that it's no sign of having read anything,** with the mark that answers of extensions have. Otherwise the engine takes what somebody sends for having read all before it. Others still see it as that.

**achat uses it, too,** for who has which extension on ([decision 36](0036-who-has-an-extension-on.md)). Names that begin with `dev.achat.` are only for that.

## What it doesn't do

- **Prove anything.** Somebody can change their achat to say anything, also about people who haven't set anything lately, or who don't exist. It's for games and counts among friends, not for what matters.
- **Hide who and when.** The server sees that it's a value, who set it and when, but not its name or what it is.
- **Join what one person does on two devices at the same moment.** Of one name, the later value counts, so a press can be lost.
- **Hold much:** 45 KB for a whole conversation, and 1000 characters for a value (4000 for achat's own). If others' don't fit any more, the oldest of them are left out, so nobody can stop the rest from sharing.
- **Hand on anything but numbers, true, false and texts.** What the chat gives out counts as its own (`src/chat/handedOut.ts`), so an object that somebody made up could pass for a message or a picture.
- **Work without the keys.** A device waits five seconds for those to the person's own values. If they don't come, because it wasn't unlocked, the person starts over with the next change, and that counts for everybody (unless the clock of the device that set the one before was ahead: then others go on seeing that one until then).
- **Reach back for people who joined later** and can't read what was before. They see a value once somebody who knows it sets one of theirs. If they themselves send a hundred before that, others who open achat anew miss the older ones until then. Where the server doesn't show them how the conversation began, they have only what's on their device, and see the locked ones as messages. So does everybody of those before the newest thousand.
- **Keep one that wasn't sent.** At most one goes out every five seconds, so if achat is closed right after a change, that one can be lost.
