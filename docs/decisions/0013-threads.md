# 13. Threads work as in Slack

> **Status:** decided 2026-12-26 by the owner, who wants them to feel like Slack. Nested threads: maybe later. What Slack does is from knowing it, not checked again.

What's said in a thread shows only in the thread, apart from the start of its last message, under the one it's about, with the pictures of who wrote there. That tidies the room, and makes it possible to miss a reply. So this is where each case goes:

| Case | What achat does | Slack |
|---|---|---|
| A new reply | The message it's about says "1 new", the room's header shows "Thread 1", and the room list counts it | The same for threads you follow |
| Threads you have no part in | Counted too. In a small group, a reply you missed is worse than one you didn't need | Not announced |
| Opening a room | At its own first unread message. Replies don't move it | The same |
| Beginning a thread | It opens at once, with the message and the cursor in the text box, also without a connection. If something after that message can't be decrypted yet, it may be a reply, and then the thread waits for the server. | The same |
| A notification, search result, quote, reminder or link to a reply | Opens the thread there | The same |
| The message a thread is about is far back | The list of threads leads to it. While only one has something new, the header says "Thread" and opens it right away | "Threads" in the sidebar, for all rooms |
| It was deleted | "This message was deleted" stays, with its replies | The same |
| A reply that didn't send | "Not sent" on the message it's about, in the header and in the list | In the thread |
| Something half written in a thread | Stays in that thread. "Draft" on the message it's about, in the header, in the list and in the room list | "Drafts" in the sidebar |
| The room list's preview and order | Go by the newest message, in a thread or not. If you've read that one and only threads have something new, the preview says "2 new in threads" instead. What a program says in passing in a thread is left out of both, see below | Doesn't have them |
| "Mark as read" in the room list | Threads too. Only reading a room doesn't | The same |
| @Claude's answers in the group chat | In the thread of the request, as before, so they're counted like any reply | |
| What a program says in passing there (`m.notice`), such as each step of @Claude's | Isn't counted as new, because it notifies nobody. It is counted where achat can't be sure that no answer is among it: when the messages back to the last one you read aren't loaded or can't be decrypted, or, after a restart, when the last thing you read was a reaction. Then there's no number, only "New" and "New in threads": a step is never counted for people to see. It neither becomes the room's preview nor moves it up (decided 27 December 2026): it's for whoever has the thread open, and while a session worked, the chat stood above rooms where people had written. The result and questions to a person are ordinary messages, so they do. In the thread, the line "New messages" is above it if it came after you last looked | |

**Rejected:** showing replies in the room too, marked. That was the first version. Nobody could miss a reply, but every thread filled the room as if it weren't one.

**Left out:** "also send to the room" (Matrix has no such thing, so it would be two messages), one list for the threads of all rooms, and following or muting a single thread.
