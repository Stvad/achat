# 13. Threads work as in Slack

> **Status:** decided 2026-12-26 by the owner, who wants them to feel like Slack. Nested threads: maybe later. What Slack does is from knowing it, not checked again.

What's said in a thread shows only in the thread, apart from the start of its last message, under the one it's about, with the pictures of who wrote there. That tidies the room, and makes it possible to miss a reply. So this is where each case goes:

| Case | What achat does | Slack |
|---|---|---|
| A new reply | The message it's about says "1 new", the threads icon in the room's header shows 1, and the room list counts it | The same for threads you follow |
| Threads you have no part in | Counted too. In a small group, a reply you missed is worse than one you didn't need | Not announced |
| Opening a room | At its own first unread message. Replies don't move it | The same |
| Beginning a thread | It opens at once, with the message and the cursor in the text box, also without a connection. If something after that message can't be decrypted yet, it may be a reply, and then the thread waits for the server. | The same |
| A notification, search result, quote, reminder or link to a reply | Opens the thread there. A result of a search beside the conversation opens it in the place of that, see below | The same |
| The message a thread is about is far back | The list of threads leads to it. An icon in the room's header, always there, opens the thread itself while it's the only one with something new and everything was sent, and otherwise the list | "Threads" in the sidebar, for all rooms |
| It was deleted | "This message was deleted" stays, with its replies | The same |
| A reply that didn't send | "Not sent" on the message it's about and in the list, and "!" on the icon in the header | In the thread |
| Something half written in a thread | Stays in that thread. "Draft" on the message it's about, in the list and in the room list, and a pencil on the icon in the header | "Drafts" in the sidebar |
| The room list's preview and order | Go by the newest message, in a thread or not. If you've read that one and only threads have something new, the preview says "2 new in threads" instead. What a program says in passing in a thread is left out of both, see below | Doesn't have them |
| "Mark as read" in the room list | Threads too. Only reading a room doesn't | The same |
| @Claude's answers in the group chat | In the thread of the request, as before, so they're counted like any reply | |
| What a program says in passing there (`m.notice`), such as each step of @Claude's | Isn't counted as new, because it notifies nobody. It is counted where achat can't be sure that no answer is among it: when the messages back to the last one you read aren't loaded or can't be decrypted, or, after a restart, when the last thing you read was a reaction. Then people see "New" or "New in threads" without a number, and a dot on the icon in the header. It neither becomes the room's preview nor moves it up (decided 27 December 2026): it's for whoever has the thread open, and while a session worked, the chat stood above rooms where people had written. The result and questions to a person are ordinary messages, so they do. In the thread, the line "New messages" is above it if it came after you last looked | |

**The icon in the header** (30 December 2026). Until then there was a button "Thread 1" or "Threads 2", only while something was new, unsent or half written. The owner wants it to stay, as an icon with the number. So it's in every chat, also in one without threads, where the list says how to start one. The number, a dot where achat can't be sure how many are new, "!" and the pencil lie over the icon, so that nothing beside it moves. There's one at a time: "!" comes before what's new, and that before a draft. Only an invitation doesn't have it.

**The icon and ⌘⇧T close them, too** (31 December 2026, asked for by the owner). Both run one action, `threads`, so whoever changes that changes both. If the list or a thread shows beside the conversation, or over it, the action closes all of it, and otherwise it opens what the table says. The × at the top differs in one case: it leads from a thread back to the list, if that's where the thread was opened. After the icon has closed both, the browser's back button leads to the list. If another page covers the thread, such as "About", the action opens the threads. The icon is a button and no link, so it can't be opened in a new tab.

**What's open beside a conversation stays there** (1 January 2027, asked for by the owner). Where there's space for something beside the conversation, each one remembers what that was: a thread, the list of threads, or another page that shows there, such as "About". Whoever goes elsewhere and comes back in any way finds it again, also after achat was closed.

- **Only closing it there ends that**, with its button, the icon, the back button, or a link to the conversation itself from there. In a narrow window nothing is noted: there a thread is in the way, and closing it only says that somebody wants to see the conversation. So it's back once the window is wide.
- **What somebody does in the conversation leaves it there** (1 January 2027, asked for by the owner): a search result, a quote, a link to a message, a photo, "Forward to" and a notification. A page such as "Search" opens over a thread, and closing the page brings that back. Only another thread, or another page, takes its place. The list of threads doesn't keep one under it, because that's where one is chosen.
- **Results are gone through one by one.** The address says which message a link led to (`at`), and the page marks that one. So each result is a step back in the browser, and the last step leads to where the conversation was before the first. The button "↓ Back" leads there at once. The same result again is no new step. All of it is the same for other pages with links to messages, such as "Photos and files".
- **A result in a thread shows that in the place of the conversation,** with the results still beside it. Closing the search puts the thread beside the conversation, and ‹ in the thread brings the conversation back. The alternatives: in the place of the search, each such result would take a click more to get to the next, and many results are in threads, such as Claude's answers. Three next to each other have no space on most screens.
- **Closing something gives the cursor back** to where it was: to the conversation, or to the thread beside it. What's typed without a cursor goes to a thread that has the place of the conversation, also once it's beside that again. Closing the thread doesn't bring back a page that was closed before.
- **Nothing that came back covers a conversation.** It doesn't come back in a narrow window, and so on a phone, and it goes when the window gets narrow. One that somebody has used since stays, as one they opened.
- **The address still says what's open.** What was there is put into the address as somebody arrives (`withLeftBeside` in `src/app/route.ts`), before anything is drawn. So there's one step in the history for each thing somebody did, and going back shows what was there then.
- **A link to a message, and a notification, go there,** with what was open beside it. If they lead into a thread, that one is open from then on.
- **The cursor is for the conversation,** until somebody uses what came back. So are letters typed without a cursor. Otherwise words for everybody could go into a thread, or the other way round.
- **Nobody went anywhere when it comes or goes by itself,** so a question or a menu that's open about the conversation stays (`visitNow` in `src/app/route.ts`). Closing it does count, as before.
- **It counts as open:** what's new in the thread is read once it's in sight and somebody is there.
- **Without it** the conversation opens if nothing but a deleted message is left of the thread, if the page's extension is off, or if it's an invitation by now. After a start, a thread's messages come a moment later, so one that's gone closes then. A page of a room's own extension isn't back after a start, because that extension starts only when the room opens.
- **Kept on this device only** (`src/app/leftBeside.ts`), for the last 200 conversations, and forgotten on signing out.

**Rejected:** showing replies in the room too, marked. That was the first version. Nobody could miss a reply, but every thread filled the room as if it weren't one.

**Left out:** "also send to the room" (Matrix has no such thing, so it would be two messages), one list for the threads of all rooms, and following or muting a single thread.
