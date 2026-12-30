# 30. A large file's message goes out before the file

2026-12-30. **Built.** The owner asked for it ([#782](https://github.com/Stvad/achat/issues/782)). Not tried on real phones, nor with matrix.org.

matrix.org takes files in at about 430 kB/s, so 8 MB took 18 seconds until their message went out, and what was written after it waited. Matrix can give a file's address before it has the file (`POST /_matrix/media/v1/create`, then `PUT /_matrix/media/v3/upload/…`). So now the message goes out with that address and its picture, and the file follows.

## How

- The engine isn't changed. Its uploads go through achat's own code in its worker. For an encrypted file of 1 MB or more, `src/engine/deliveries.ts` asks for an address, keeps the encrypted bytes on the device, and answers the engine as if the server had the file. The engine then sends the message.
- It delivers the file by itself: the same bytes on every try, longer waits after each failure, and with whatever login the engine uses at that time. It never renews one. "There's something already" (409) can mean that an earlier try got through, and also that one is still going on, which can fail yet. So the file is let go of only once the server says that it has it.
- After achat was closed, it goes on at the next start on the same device.
- **When achat leaves the screen,** also for another app, only one goes on with a file, because each begins with the first byte: Matrix takes no parts.
  - Where the browser can deliver in the background (Background Fetch, in Chromium), the page gives it a file at once and stops its own try. It goes on although the page is frozen or closed, and shows that it does. So a file is sent twice, if nothing breaks off. The browser gets each only once, or once more if the login ran out on the way. If that fails, the page goes on when somebody looks at achat again, and it asks the browser first. Only a page may start this, no service worker.
  - Chrome counts this as a download, and takes **one file for each tap in achat**. For the next it would ask whether achat may download several files, which nobody sees by then. So the others stay with the page, and after it with the service worker.
  - Somebody can pause it in Chrome's notification, and nothing tells achat. So after five minutes, and longer for a large file, the page takes it back, if achat is on the screen.
  - Elsewhere (Safari, Firefox) the page goes on for as long as the phone lets it, and the service worker takes what's left once the page is gone, for some seconds (`public/sw/deliveries.js`). A phone that only freezes the page stops both, until somebody looks at achat again.
- **What achat says of a file is true.** "There" is only what the server says it has, also if the file's entry on the device is gone. If the server refuses it for good, or a day and an hour have passed without an answer, achat asks, and calls it lost only if the server says that it doesn't have it. None is deleted without somebody having decided so.
- **matrix.org can't say that a file isn't there yet.** A server says so with 504, and Cloudflare, which stands before matrix.org, puts its own page in place of that. A browser shows achat nothing of it, as if the connection had failed. Seen with the 502 of another request on 2026-12-30, and by Cloudflare's documentation 504 goes the same way. So then achat asks for a file that surely doesn't exist. If the server says so, only the first one is missing (`askForFile` in `public/sw/deliveries.js`). Only for files on one's own server: with 502 it says that it can't get one from another server, and that looks the same.
- **Whoever taps hears at once that a file isn't there yet.** By itself a server waits 20 seconds before it says so, and the engine asks four times. So `src/engine/notYet.ts` asks the first time without waiting, and gives the engine an answer that it doesn't repeat. After that each question waits at the server, so the file opens as soon as it's there. After about ten minutes achat gives up and says so.
- **Each file knows whose it is.** If somebody else signs in on this device, theirs is the only one that goes out with their login, and they hear nothing of the others. Those wait for their owner.
- With the encrypted bytes, the device keeps in plain text the name to show for the file, its room, and its caption if that was changed. They're for naming a lost one after a restart, and for "Send again". Drafts lie there in the same way. Signing out deletes all of it.
- **Only if everybody in the chat is on one's own homeserver,** invited people included. Another server gets the file from ours as soon as somebody there wants it, and a bridge wants it at once, to pass it on. If it isn't there yet, that server hears only that it failed, and by Synapse's code it can then leave ours alone for some minutes, also about other files. So the friend behind a bridge would never get it, while achat says "sent". Who's in the chat is known here without asking the server, except for one that was never open: achat gives that three seconds, and takes no answer for a no. The engine doesn't say which message an upload is for, so achat's worker knows a file by its size, and only since achat was started. That can go wrong if the very same file waited for a chat with another server since before a restart, and then goes to one without.
- Whatever is missing for this, the file goes as it did before: a server that gives no address or none more, a device with no room, or whose storage doesn't answer. The engine sends each room's messages in order either way.

## What people see

| | |
|---|---|
| Whoever sends | The message is sent. Below it the bar goes on: "Still on its way, about 15 s more." Where it doesn't go on by itself also: "Keep achat on the screen." In Chrome that's so if several are on their way |
| Friends with achat | The message and its picture. After a tap on the video a turning ring and "Still on its way. It opens by itself once it's here", within a second or so |
| Friends with Element | The same picture. A tap waits for 20 seconds without a word, and then it says "Error decrypting video" |
| If the server won't take it, or it took over a day | A line above the text box names it, with "Send again" and "Delete", and one above the list of rooms leads there. "Send again" sends it as a new message, with its caption as it is now, and deletes the first |

## What it costs

"Sent" no longer means that all of it is there. Somebody who closes achat too soon on an iPhone, or only switches to another app, leaves a video that nobody can open until they open achat again. In Chrome that's so for the second of two files, and if the login runs out on the way: the server looks at it only once it has all of the file. A server of ours that takes the files first would end that ([#783](https://github.com/Stvad/achat/issues/783)), or a real app ([#666](https://github.com/Stvad/achat/issues/666)).

Putting back a version of achat from before this leaves what's still on its way where it is, without a word, until there's a newer one again.

## What was left out

- **Stopping the file after "Don't send"**, if it's being delivered before its message is out. Which file belongs to that message can't be told surely then, and a wrong one would be lost. So it's delivered for nothing.
- **Chats with somebody on another homeserver**, such as those from a bridge: see above. There the message waits for the file, as it always did.
- **Files in chats that aren't encrypted** go as before. They would lie on the device for everyone to read, and pictures of rooms and people have no message to wait for.
- **Editing the message to a new address** once the first has run out: not every app shows an edited file.
- **Going on from another device.** Only this one has the bytes.
