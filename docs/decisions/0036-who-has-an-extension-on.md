# 36. Who has an extension of a chat on

> **Status:** built, 2027-01-02.

Asked for by the owner, 2027-01-02: "stats on how many people have it enabled in this room and which version do they have". And how: "basically to do that through custom or system events or something like that, and so enabling or disabling it sends a message to the group, and so we can see the information about it."

**Each person's achat tells the chat which of its extensions they have on, and in which version.** The extension's page says "On for at least 3 of 5 people here", and behind a button who, by version, with the chat's own first. The list of versions says it for each.

## How it's told

**As one more of the values that people share** ([decision 28](0028-values-that-people-share.md)), under a name that only achat uses (`src/chat/whoHas.ts`). So it's encrypted where the chat is, notifies nobody, shows as no message, and is found however long ago it was. Whoever joins later learns it once somebody tells something. The value has the id of each extension that's on, with the id of the message that has the version. That's the same message that the list of versions goes by, so nothing has to be compared.

**Extensions can't set or read a name that begins with `dev.achat.`** Otherwise one could pass its own words off as what achat says.

**When** (`src/app/extensions/telling.ts`):

- **After something was decided:** on, off, updated, whichever page that was on, or by itself where new versions needn't ask. Also in chats that aren't open.
- **When a chat is opened for the first time since achat started,** if it doesn't know it yet or knows something else. That's how those count who had one on before there was this, or whose achat was closed too early.
- **Only what's other than what the chat knows.** So a restart, or another device of the same person, doesn't tell it again. All devices go by the list in the account, and a device that doesn't follow it yet tells nothing.
- **Once the chat is read.** To the others, whatever somebody sends looks as if they had read all before it. That goes for other apps as well, so nothing that's told can prevent it. For the person's own count of unread messages, the engine gets the mark that answers of extensions have, and now every shared value has it.
- **Whoever reads in private** isn't told of for only opening a chat. What they turn on, off or update there is told.

## What it says, and what it doesn't

- **Only about what the chat has.** What somebody has just for themselves stays so, also if it's the same extension. "Nobody else is told" goes on being true. If theirs takes the place of the chat's one, the chat hears that its own isn't on.
- **Whoever turns one on reads before that,** "Everyone in this chat can see that you have it on, and which version." Those who had it on already see it on the page.
- **Someone who never said anything is "not known",** and not "off". They haven't turned on an extension there yet, or use another app or an older achat. With such people, the number says "at least".
- **It's a claim.** Nobody can check what somebody's achat says, and as with every value, somebody could also say something of others who haven't said anything lately. So it's only shown, and nothing runs or is decided by it. The page says so.
- **Nothing shows in the chat.** A line each time that somebody switches would be noise, and the page has it whenever somebody wants to know.

## Not taken

- **Room state,** such as a list for each person. It's never encrypted, and in most groups only moderators may set it.
- **An event of its own.** The server lists at most a hundred at a time of what belongs to the values, and can't tell encrypted ones apart. Two kinds would crowd each other out. In the values, each event has all that its sender knew, so the newest are enough.
- **Telling "off" for everybody who never turned one on.** Each person would then send something in each chat that has an extension, only so that the page can say "not on" instead of "not known".
- **Telling the code ID instead of the message.** Two versions can have the same code, and one that was brought back is another step in the list.

## Limits

- Some 45 extensions on at once in one chat. With more, the chat goes on with what it was told last.
- A chat that nobody opens, and where nothing is decided, hears nothing.
- While somebody reads in private and has one on from before, they stay "not known" until they decide something there.
