# 36. Who has an extension of a chat on

> **Status:** built, 2027-01-02.

Asked for by the owner, 2027-01-02: "stats on how many people have it enabled in this room and which version do they have". And how: "basically to do that through custom or system events or something like that, and so enabling or disabling it sends a message to the group, and so we can see the information about it."

**Each person's achat tells the chat which of its extensions they have on, and in which version.** The extension's page says "On for at least 3 of 5 people here", and behind a button who, by version, with the chat's own first. The list of versions says it for each.

## How it's told

**As one more of the values that people share** ([decision 28](0028-values-that-people-share.md)), under a name that only achat uses (`src/chat/whoHas.ts`). So it's encrypted where the chat is, notifies nobody, shows as no message, and is found however long ago it was. Whoever joins later learns it once somebody tells something. The value has the id of each extension that's on, with the id of the message that has the version. That's the same message that the list of versions goes by, so nothing has to be compared.

**Extensions can't set or read a name that begins with `dev.achat.`** Otherwise one could pass its own words off as what achat says.

**Only each person's own word counts.** With other values, whoever sends one passes on what they know of the others. Here nobody does, and what somebody says of others is left out. Otherwise one person could make a harmful extension look as if everyone had it on. It also takes no room from what extensions keep.

**When** (`src/app/extensions/telling.ts`):

- **After something was decided here:** on, off or updated, whichever page that was on, also in chats that aren't open. That's kept on the device until it's told.
- **When a chat is opened for the first time since achat started.** That's how those count who had one on before there was this.
- **When a chat that was opened knows something else than what's so,** after ten seconds: a new version came without asking, or another device of theirs told something old, or never told. At most three times for the same, so that two devices that never hear of each other don't go on for ever.
- **Only what's other than what the chat knows.** So a restart, or another device of the same person, doesn't tell it again. All devices go by the list in the account, and a device that doesn't follow it yet tells nothing.
- **Once the chat is read.** To the others, whatever somebody sends looks as if they had read all before it. That goes for other apps as well, so nothing that's told can prevent it. For the person's own count of unread messages, the engine gets the mark that answers of extensions have, and now every shared value has it.
- **Whoever reads in private** isn't told of for only opening a chat, nor for what comes by itself there. What they turn on, off or update is told. If the chat has something unread by then, that's once they've read it, so the others could tell when that was.
- **One chat after the other,** five seconds apart, because an update can be for many at once. What fails is tried again four times, ever more rarely, and what the server refuses isn't.
- **Not while this device can't read what the person shared there last.** What it sends would take the place of that.

## What it says, and what it doesn't

- **Only about what the chat has.** What somebody has just for themselves stays so, also if it's the same extension. If theirs takes the place of the chat's one, the chat hears that its own isn't on, and nothing of theirs.
- **Whoever turns one on reads before that,** "Everyone in this chat can see that you have it on, and which version." Those who had it on already see it on the page.
- **Someone who never said anything is "not known",** and not "off". Their achat hasn't told it, or they use another app. With such people, the number says "at least".
- **It's a claim.** Nobody can check what somebody's achat says of them. So it's only shown, and nothing runs or is decided by it. The page says so.
- **Each name stands apart,** because one could look like several, or like the rest of a sentence. The list of versions only says how many.
- **Nothing shows in the chat.** A line each time that somebody switches would be noise, and the page has it whenever somebody wants to know.

## Not taken

- **Room state,** such as a list for each person. It's never encrypted, and in most groups only moderators may set it.
- **An event of its own.** The server lists at most a hundred at a time of what belongs to the values, and can't tell encrypted ones apart. Two kinds would crowd each other out.
- **Telling "off" for everybody who never turned one on.** Each person would then send something in each chat that has an extension, only so that the page can say "not on" instead of "not known".
- **Telling the code ID instead of the message.** Two versions can have the same code, and one that was brought back is another step in the list.

## Limits

- Some 45 extensions on at once in one chat. With more, the chat goes on with what it was told last.
- achat asks the server for the newest hundred values of a chat. Where extensions share much more than that, somebody who told it long ago is "not known" to whoever opens achat anew, until they open the chat or decide something there.
- A chat that somebody doesn't open, and where they decide nothing, hears nothing of them. Nor does it from somebody who reads in private and had one on from before.
- While a device waits for a look at one extension of a chat, it tells nothing of the others there either.
- Two devices that are open at once can both tell the same. Mostly that doesn't happen: the one where nothing was decided waits ten seconds first.
