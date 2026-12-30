# 29. How far a message got

<<<<<<< HEAD
> **Status:** decided 2026-12-30 by the owner: check marks as in WhatsApp for chats with one person, faces for groups. Built. The same day he added that a reaction counts for its message, and that receipts decide: what achat works out itself only fills in.
=======
> **Status:** decided 2026-12-30 by the owner: check marks as in WhatsApp for chats with one person, faces for groups. Built. Reactions count since the same day, at his wish.
>>>>>>> claude/marks-in-picker

In the room list, "You:" stood before what you wrote, which you know anyway. Whether it was read stood only in the open chat, as a line of names.

| | Sign | It means |
|---|---|---|
| A chat with one person, in the list and beside the time of each message of yours | A clock (only in the list) | It's on its way. Nothing of it is on the server |
| | ✓ thin and grey | Sent: the server has it |
| | ✓✓ heavy and coloured | Read: they've read this one, or one of yours after it. A tap says when |
| A group, in the conversation | Small faces under the last message that each one has read | A tap says who and when |
| A group, in the list | "You:" stays, as others' names do | Nothing |

- **Groups have no check marks,** because one sign can't say it for all. ✓✓ for "everybody" would hardly ever come, and for "anybody" it would say little.
- **Faces are also under what others wrote,** or somebody who has read on would be nowhere. They stand at the right end, below each other. When somebody reads on, their face moves, and the rows in between move with it. Whoever wrote the message has none there, because the message says it.
- **The two marks differ in number and weight,** not only in colour. Each has a word for screen readers.
- **One rule for the list and the chat** (`src/chat/reached.ts`), so they never differ.

## What counts as read

<<<<<<< HEAD
- **Receipts decide.** They have sent one for it or for something after it, whichever app they use.
- **Two things fill in,** for those who send none:
  - They have written in the chat since.
  - They have reacted to it, or to something after it. What came after the message with the reaction doesn't count: they may not have seen it. Nor do they say when they read it, so a tap shows no time.
- Nothing else counts: not a new name or picture, which reaches all rooms at once, nor an edit, nor what a program sends for them, nor, for the room, what they write or react to in a thread.
- Somebody else's receipt doesn't count in a chat with one person, such as that of a bridge's helper, which only says that the bridge has it.
- What was read stays read, also when a reaction is taken back. Only in a group, a face goes back with it.
=======
- They have sent a receipt for it or for something after it, whichever app they use, or have written in the chat since.
- Or they have reacted. As with words, that counts for everything that was there by then, and so also for messages after the one it's on: that's how the engine takes it, and whoever reacts mostly has the chat open. It can say too much for a moment, if they were still reading on.
- A new name or picture doesn't count, though the engine takes it for a sign: it reaches all rooms at once. Nor does what a program sends for them, or, for the room, what they write in a thread.
- Somebody else's receipt doesn't count in a chat with one person, such as that of a bridge's helper, which only says that the bridge has it.
- What was read stays read, also when a reaction is taken back.
- The time that a tap shows can be that of a reaction.
>>>>>>> claude/marks-in-picker

Somebody whose app keeps to itself what they've read stays at ✓ until they write or react. ✓ never says that it wasn't read, and a tap on it says so.

## There's no "delivered"

WhatsApp's two grey check marks say that a message has arrived on a device. Matrix has nothing for that. Its receipts say only what was read ([a proposal](https://github.com/matrix-org/matrix-spec-proposals/pull/4089) to add the rest isn't part of it). So an app that has a message says nothing about it until somebody looks. achat would have to guess, and doesn't.

Bridges can say that a message has reached the other network, which is less than a device. None runs here yet ([#753](https://github.com/Stvad/achat/issues/753)).

## How achat hears of it

Measured with the real engine and Synapse 1.167.1: the server tells of receipts in all rooms, and the engine stores them, but it tells achat only of those in open rooms. So the Worker looks through the answers to the engine's syncs for them (`src/engine/receiptWatch.ts`), and says in which rooms there's something new. Then achat opens a list of that room's stored messages in the engine for a moment. It takes a few hundredths of a second and asks the server for no messages. After signing in it's one for each chat with one person whose last message is yours, one after the other: with 120 of them, all marks were right 4 seconds after signing in, and a message that came meanwhile showed after 0.14 seconds.

<<<<<<< HEAD
The engine has only one sign of it for each person, and whatever they send moves it to the last thing in the room. Such a guess looks like a receipt and hides the real one. But it has the time of what they sent, and a receipt has its own. So achat goes only by the receipts that the Worker has seen (`src/chat/receipts.ts`), and takes from the engine where one is that's for something the list doesn't show. Whoever has several is at the one that's furthest. They're kept (`src/chat/keptReceipts.ts`: ids and times, for the 30 newest readers in each of the 200 newest chats and threads).

The server sends no receipt for a reaction, so achat also looks when it hears of one (`widget_room_event`). The engine can tell of it before its list of messages has it, so achat waits for that, at most 3 seconds.
=======
The server sends no receipt for a reaction, so achat also looks when it hears of one, or of one that was taken back (`widget_room_event`). The engine can tell of those before its list of messages has them, so achat waits for that, at most 3 seconds.
>>>>>>> claude/marks-in-picker

What was found out is kept for the 500 newest chats (`src/chat/keptReached.ts`: ids and times, no words), so the next start shows it at once. Signing out deletes it.

Tried on the same day, and taken out again at the owner's wish: to go only by the server's receipts, and count a reaction only for its message and what's before it. The engine's sign can't say that, and hides the receipts. So achat would have to keep all receipts itself, which took about 130 lines more, for a mark that's early only rarely and briefly.

## What it can't do

- **Your own reply in a thread,** if it's the last thing in a chat that isn't open, has ✓ in the list, also if it was read. Opening the thread finds out.
- **A reaction to something in a thread** counts for the room too, though words in a thread don't: the engine's sign doesn't say which it was.
- **If the clock of the server went back,** or a bridge gives old messages their old times, the order can be wrong: it goes by when messages were sent.
<<<<<<< HEAD
- **Receipts from before achat kept them,** on December 30, 2026, don't count, because nothing tells them from guesses. So in groups, faces came back only as people read on. The same goes after a restart for those beyond the newest 30.
- **If somebody reacts to an older message** right after reading up to something that isn't shown, such as another reaction, while the chat isn't open here, achat only knows of the message with the reaction.
=======
- **After a restart, somebody in a group who did nothing but change their name since they last read** has no face until they read on, or somebody writes and they react.
>>>>>>> claude/marks-in-picker
