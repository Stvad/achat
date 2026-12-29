# 28. Values that people in a conversation share

> **Status:** current, 2026-12-29.

An extension of a conversation could send messages and reactions, and nothing else. So a count, a vote or a score that everybody sees had to be a message each time. Somebody wanted a button whose count is the same for all.

**Each person has a value of their own under a name** (`chat.values`, `src/chat/values.ts`). A shared count is the sum of all. With one value for everybody, two who press at once would each write "one more than before", and one press would be lost.

**It's a custom event in the conversation, not room state.** State would be simpler to read, but it's never encrypted, and in most groups only moderators may set it.

**It points at the event that made the room, with `m.replace`.** Measured with Synapse 1.167.1:

- The server can list what points at an event without reading it, so the values are found however long ago they were set.
- By default, people's push rules notify them of everything encrypted, because the server can't tell what it is. What replaces something is the exception. With another relation, each press was a notification. With this one it's none, and the conversation is neither unread nor moved up in the list.

It isn't an edit in Matrix's sense, because the first event is somebody else's and of another type. Apps should ignore it then. That was tried only with achat's own engine.

**Each event has all that its sender knew,** of all names. What somebody says of themselves counts before what others say of them. So one page of the newest hundred is enough.

## What it doesn't do

- **Prove anything.** Somebody can change their achat to say anything, also about people who haven't set anything lately. It's for games and counts among friends, not for what matters.
- **Hide who and when.** The server sees that somebody sent something, as with messages.
- **Hold much:** 45 KB for a whole conversation, and 1000 characters for a value.
- **Hand on anything but numbers, true, false and texts.** What the chat gives out counts as its own (`src/chat/handedOut.ts`), so an object that somebody made up could pass for a message or a picture.
- **Reach back for people who joined later** and can't read what was before. They see a value once somebody who knows it sets one of theirs. If they themselves send a hundred before that, others who open achat anew miss the older ones until then.
- **Keep one that wasn't sent.** If achat is closed within five seconds of the last change, that one can be lost.
