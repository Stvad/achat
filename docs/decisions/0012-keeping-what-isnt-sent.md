# 12. Keeping what isn't sent yet

2026-12-26. **Built.** The owner asked that nothing a person puts into achat gets lost. Not tried on real phones.

A page can end at any moment, without a chance to save: the phone needs the memory, someone swipes achat away, another app shares something into it, or a new version is loaded. So whatever a person typed, picked or recorded is on the device from then on, until it's sent or thrown away. `chat.drafts` (`src/chat/drafts.ts`) is the one place for it.

## What there is

Everything in achat that lives in memory was looked through. This is what holds something a person put in.

| What | Kept | What brings it back |
|---|---|---|
| Text, and whom it mentions | Yes, with every letter | Opening the room. The room list shows "Draft:" |
| The message being answered or changed, and the draft beside it | Yes | The same |
| Text between pressing Send and the engine having it | Yes | It's in the text box again. If it had got out after all, it's there twice |
| Photos and files that were picked, and their caption, which starts with what was in the text box | Yes, a moment later | Opening the room shows them, ready to send |
| A voice recording, finished or not | Yes, every second | Opening the room, to listen to and send. The last second may be missing |
| A new group's name and people, a new space's name, a room's or space's name, topic and new picture | Yes | Opening the same screen |
| The code of an extension that isn't added yet | Yes | Opening the page "Extensions" of the same room |
| A time for a reminder, from choosing it until it's saved | Yes, once the date and the time are both filled in | Choosing "Remind me" or "Change time" for the same message |
| Your own name, from changing it until it's saved | Yes | The same place in Settings |
| The device's name for the notification test | Yes | The same place in Settings |
| Messages, files, changes and reactions the engine has | By the engine | They go out by themselves once achat is open. Refused ones stay, to try again. A refused change to a message comes back to the text box, which says why |
| Something shared from another app | Until it's in a chat, then like text and files. Each by itself, so that sharing something else doesn't replace it | A notice above the room list |
| The switches in Settings | What others see: at once. Notifications and automatic transcription: when it has worked, because it takes the browser's permission or a download | Until then the switch says that it's off |
| Where you are, before sending it | No, on purpose: by then it may be wrong | It's looked up again |
| Your own new picture | No. It's saved as soon as you choose it | Choosing it again |
| Words in a search box, an address to join | No | Typing them again |
| Password, recovery key | Never. They aren't written down anywhere | |

## What still loses something

- Throwing it away: cancelling a change to a message, deleting a recording, taking files out. Going back from the files, which on a phone is easily done by mistake, puts the caption in the text box, but the files have to be chosen again. A change to a message isn't lost by starting a reply: it comes back once the reply is sent or cancelled.
- A file over 100 MB isn't kept, and on a device with no room left nothing may be. **achat says so where the file or the recording is**, because `drafts.files.keep` answers whether it's on the device. It can still be sent as long as achat stays open, and achat doesn't start its engine again meanwhile. If achat closes, the caption is in the text box afterwards. A recording that lost a piece this way says so when it comes back. Signing out asks about these too; a server that signs the device out doesn't, and they're gone.
- What another app shares goes the same way. Its first copy, in the browser's cache, is deleted only when the file is on the device, sent or taken out. If even that copy can't be made, the screen says that it didn't arrive. If the copy can't be read any more, the screen and the notice above the room list say so.
- Text on a device with no room left. `localStorage` has its own 5 MB, so that takes a lot of text. **achat says so at the top**, and in the dialog for files too, because that lies over it (`drafts.texts.areKept`). It tries again whenever something is written or thrown away.
- Signing out deletes it, with everything else, and says so first. A forced sign-out doesn't.
- A private window forgets everything when it's closed.
- If the browser itself crashes, or the phone's battery runs out, the last few seconds may not have reached the disk.

## Choices

- **Two kinds of storage.** Text goes to `localStorage`, because that is done when the call returns. IndexedDB takes a moment, and a page that ends just then loses it. But only IndexedDB can hold files.
- **A mode of the text box is only data**, and `composerModesFacet` says how to send it. It used to bring a function along, which can't be kept.
- **The text box is for one message at a time.** If an answer or a change doesn't send while another one is being written, it waits, and comes to the box with its message once that one is sent or cancelled. Putting both in the box would send one of them to the wrong message. Words that are for no message do join an answer.
- **Better twice than not at all.** Whether a message got to the engine can't be known if achat ended in between.
- **What was sent or thrown away is gone at once.** Deleting a file from IndexedDB takes a moment too, and never happens if the page ends just then: the file was there again, and could go out twice (seen in WebKit, and in Chromium with a busy storage). So its name goes to `localStorage` first (`achat.dropped …`), stays there until it's deleted, and achat deletes what's left at its next start. If there's no room for the name either, only the deletion itself is left.
- **Files are kept as their bytes.** Keeping the file itself would take less memory, but WebKit refused that in our tests, which run as in a private window.
- **Not encrypted**, like the message store beside it ([security boundaries](../architecture.md#security-boundaries)).
- **Rejected: keeping drafts in the account**, to go on writing on another device. The server would learn when and where someone is writing, though not what. It can be added later.
