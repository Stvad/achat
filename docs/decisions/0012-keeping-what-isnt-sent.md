# 12. Keeping what isn't sent yet

2026-12-26. **Built.** The owner asked that nothing a person puts into achat gets lost. Not tried on real phones.

A page can end at any moment, without a chance to save: the phone needs the memory, someone swipes achat away, another app shares something into it, or a new version is loaded. So whatever a person typed, picked or recorded is on the device from then on, until it's sent or thrown away. `chat.drafts` (`src/chat/drafts.ts`) is the one place for it.

## What there is

Everything in achat that lives in memory was looked through. This is what holds something a person put in.

| What | Kept | What brings it back |
|---|---|---|
| Text, and whom it mentions | Yes, with every letter | Opening the room. The room list shows "Draft:" |
| The card for a link in the text, or that somebody took it away | Yes, without a picture that's very large | The same. The site isn't asked again |
| The message being answered or changed, and the draft beside it | Yes | The same |
| Text between pressing Send and the engine having it | Yes | It's in the text box again. If it had got out after all, it's there twice |
| Photos and files that were picked, and their caption, which starts with what was in the text box | Yes, a moment later | Opening the room shows them, ready to send |
| The smaller video or photo that's made of one that was picked, and a size chosen only for these | No. The video or photo itself is, as above | It's made again, in the size that Settings says |
| What files are an answer to, once they're out of the way because a video is still being made smaller | Yes | It goes along when the files are sent |
| A voice recording, finished or not | Yes, every second | Opening the room, to listen to and send. The last second may be missing |
| All of these in a room that was closed for a newer one | Yes | Opening the new room from there takes them along. The room list shows "Draft" for the old one until then |
| What such a room refused, or got too late | Yes, by the engine or the server | "Keep as a draft" in that room puts words back in the text box and a file to those that wait, and lets go of it only once it's kept there |
| A new group's name and people, a new space's name, a room's or space's name, topic and new picture | Yes | Opening the same screen |
| What to ask Claude for, after tapping something | Yes | Tapping something again |
| The code of an extension that isn't added yet | Yes. Long code a moment later, where photos are kept: it would fill up the place for text | Opening the page "Extensions" of the same room, or "Your extensions" |
| A time for a reminder, from choosing it until it's saved | Yes, once the date and the time are both filled in | Choosing "Remind me" or "Change time" for the same message |
| Your own name, from changing it until it's saved | Yes | The same place in Settings |
| The name of a server whose invitations are to be accepted, until it's added | Yes | The same place in Settings |
| The device's name for the notification test | Yes | The same place in Settings |
| Messages, files, voice messages, changes and reactions the engine has, also from a time without a connection | By the engine | They go out by themselves once achat is open and has a connection, each room's in order. Refused messages stay, to try again |
| A file of 1 MB or more whose message is out, from when the engine has given it away ([decision 30](0030-the-message-first.md)) | Yes, encrypted, until the server has it, or somebody sends it again or deletes its message | It goes on by itself. One that the server won't take any more has a line above the text box, with "Send again" |
| A change to a message, from when the engine has it, because it doesn't give back the words of one that the server refuses | Yes, until the server has it. A refused one until someone takes it back into the text box or throws it away, a newer one was answered, or the message is deleted or says the same by now, such as from another device | The line above the text box, and "Not sent" in the room list |
| Something shared from another app | Until it's in a chat, then like text and files. Each by itself, so that sharing something else doesn't replace it | A notice above the room list |
| Up to where a thread was read, while the server hasn't been told | Yes, until it has. What was read in private is never told once reading is shared | The thread still counts as read, and achat tells the server |
| The switches in Settings | What others see: at once. Notifications and automatic transcription: when it has worked, because it takes the browser's permission or a download | Until then the switch says that it's off |
| Where you are, before sending it | No, on purpose: by then it may be wrong | It's looked up again |
| Your own new picture | No. It's saved as soon as you choose it | Choosing it again |
| Words in a search box, an address to join | No | Typing them again |
| Password, recovery key | Never. They aren't written down anywhere | |

## What still loses something

- Throwing it away: cancelling a change to a message, deleting a recording, taking files out. Going back from the files, which on a phone is easily done by mistake, puts the caption in the text box, but the files have to be chosen again. A change to a message isn't lost by starting a reply: it comes back once the reply is sent or cancelled.
- A file over 100 MB isn't kept, and on a device with no room left nothing may be. **achat says so where the file or the recording is**, because `drafts.files.keep` answers whether it's on the device. For a file over 100 MB `drafts.files.hold` notes that it waits there, so the room list and a closed room know of it too. It can still be sent as long as achat stays open, and achat doesn't start its engine again meanwhile. If achat closes, the caption is in the text box afterwards. A recording that lost a piece this way says so when it comes back. Signing out asks about these too. If the server signs the device out, achat moved to another tab, or its engine crashed, the screen that takes the app's place offers to save them, and so does the one to sign in (`handOver` in `src/app/stayOpen.ts`), because they're gone once someone signs in again or the page closes. Text that isn't on the device isn't offered there.
- What another app shares goes the same way. Its first copy, in the browser's cache, is deleted only when the file is on the device, sent or taken out. If even that copy can't be made, the screen says that it didn't arrive. If the copy can't be read any more, the screen and the notice above the room list say so.
- Text on a device with no room left. `localStorage` has its own 5 MB, so that takes a lot of text. **achat says so at the top**, and in the dialog for files too, because that lies over it (`drafts.texts.areKept`). It tries again whenever something is written or thrown away.
- Signing out deletes it, with everything else, and says so first, also of changes to messages that the server doesn't have. A forced sign-out doesn't.
- Changes to messages in a room that was left are gone at the next start.
- If the engine's storage is lost and `localStorage` isn't, a change that was on its way counts as sent.
- A private window forgets everything when it's closed.
- If the browser itself crashes, or the phone's battery runs out, the last few seconds may not have reached the disk.

## Choices

- **Two kinds of storage.** Text goes to `localStorage`, because that is done when the call returns. IndexedDB takes a moment, and a page that ends just then loses it. But only IndexedDB can hold files.
- **A mode of the text box is only data**, and `composerModesFacet` says how to send it. It used to bring a function along, which can't be kept.
- **The text box is for one message at a time.** If an answer or a change doesn't send while another one is being written, it waits, and comes to the box with its message once that one is sent or cancelled. Putting both in the box would send one of them to the wrong message. Words that are for no message do join an answer. "Reply" in a notification can be for a message that isn't loaded yet. Then the box is for no message until it is: what was begun for a change waits, and what's typed meanwhile is kept apart from the words for other messages, also if it doesn't send, or achat closes before that. The line for the answer comes with the message. Whoever sends before that sends no answer, and whoever cancels or leaves finds the change again.
- **Better twice than not at all.** Whether a message got to the engine can't be known if achat ended in between.
- **What was sent or thrown away is gone at once.** Deleting a file from IndexedDB takes a moment too, and never happens if the page ends just then: the file was there again, and could go out twice (seen in WebKit, and in Chromium with a busy storage). So its name goes to `localStorage` first (`achat.dropped …`), stays there until it's deleted, and achat deletes what's left at its next start. If there's no room for the name either, only the deletion itself is left.
- **Files wait in the engine's queue, not in one of ours.** The engine asks the server how large a file may be before it takes one, and remembers that only while it runs. So after a start without a connection it took none. Its requests go through our own code (`src/engine/uploadLimit.ts`), which keeps the last answer, gives it at once, and asks the server for the next start. It doesn't wait for the server first, because with a connection that hangs the engine gives up after three seconds, and then nobody hears that a file is too large. The engine wasn't changed for that. It asks once in each run, so if the server has changed its limit, achat goes by the old one until it's started again.
- **A large file holds up what was written after it** in the same room, because the order people see matters more. If the server refuses the file later, everything behind it waits until someone tries again or gives it up. So a line above the text box names it, with a button for each, and the room list says "Not sent". After a restart, or for a room that wasn't opened lately, the list can only say "Not sent yet", also of what nothing will try again: the engine doesn't tell the two apart there.
- **An upload that keeps breaking off is named too**, after three times with a connection: a proxy that refuses a large file by cutting it off looks like a bad connection, and the engine would go on trying without a word. An upload that gets no further for two minutes is ended and counts as well, but after its last byte one from 500 KB gets ten for the server's answer, because on a slow connection its end can still be in the device's buffers. The same line says what the server answered, if it did. achat goes on trying, and "Don't send" lets the rest go. What waits isn't sent ahead of it, for the same reason as above. The engine can't say how much of a file has gone out in a browser, so `src/engine/uploads.ts` sends files itself, with `XMLHttpRequest`. The last ten that were large or failed are noted on the device, for Settings: sizes, times and the server's answers, no names or rooms. Of an upload only its size is known, so achat remembers for which room and under which name it handed over a file of that size. After a restart it doesn't know, and says nothing rather than guess: a file that fails then has only "Not sent yet. Trying again…", and "Cancel".
- **A refused change can't be sent again as it is**, only edited or thrown away. The engine sends what it still has by itself, and a change that goes out after a newer one would put old words over new ones.
- **What becomes of a change is one table** (`src/chat/changeStates.ts`), tested with every pair of a state and an event. The engine has to be told to let go of a refused one, or it shows it for good and may send nothing more in the room. If achat ended before it heard the answer, the engine doesn't say it again. So once it sends something later, or nothing for half a minute with a connection, achat tells it to let go: if it still had the change, the server had refused it. If not, it was sent. A change that never went out while achat was looking can't be asked about, so it counts as waiting until another change that was typed later goes out in the room. The end of a plain message says nothing, because it could have been waiting from before. If such a change was sent, and the page ended in the moment before it heard so, the next one to the same message can be taken for it.
- **Files are kept as their bytes.** Keeping the file itself would take less memory, but WebKit refused that in our tests, which run as in a private window.
- **Not encrypted**, like the message store beside it ([security boundaries](../architecture.md#security-boundaries)).
- **Rejected: keeping drafts in the account**, to go on writing on another device. The server would learn when and where someone is writing, though not what. It can be added later.
