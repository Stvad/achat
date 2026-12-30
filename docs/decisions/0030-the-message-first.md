# 30. A large file's message goes out before the file

2026-12-30. **Built.** The owner asked for it ([#782](https://github.com/Stvad/achat/issues/782)). Not tried on real phones, nor with matrix.org.

matrix.org takes files in at about 430 kB/s, so 8 MB took 18 seconds until their message went out, and what was written after it waited. Matrix can give a file's address before it has the file (`POST /_matrix/media/v1/create`, then `PUT /_matrix/media/v3/upload/…`). So now the message goes out with that address and its picture, and the file follows.

## How

- The engine isn't changed. Its uploads go through achat's own code in its worker. For an encrypted file of 1 MB or more, `src/engine/deliveries.ts` asks for an address, keeps the encrypted bytes on the device, and answers the engine as if the server had the file. The engine then sends the message.
- It delivers the file by itself: the same bytes on every try, longer waits after each failure, and with whatever login the engine uses at that time. It never renews one. "There's something already" (409) can mean that an earlier try got through, and also that one is still going on, which can fail yet. So the file is let go of only once the server says that it has it.
- After achat was closed, it goes on at the next start on the same device. When achat leaves the screen, the service worker delivers too (`public/sw/deliveries.js`): with Background Fetch where the browser has it, which goes on by itself, otherwise for the few seconds that it gets. Both may send the same file. The second one finds that it's there.
- **Only if everybody in the chat is on one's own homeserver,** invited people included. Another server gets the file from ours as soon as somebody there wants it, and a bridge wants it at once, to pass it on. If it isn't there yet, that server hears only that it failed, and by Synapse's code it can then leave ours alone for some minutes, also about other files. So the friend behind a bridge would never get it, while achat says "sent". Who's in the chat is known here without asking the server, except for one that was never open: achat gives that three seconds, and takes no answer for a no. The engine doesn't say which message an upload is for, so achat's worker knows a file by its size, and only since achat was started.
- Whatever is missing for this, the file goes as it did before: a server that gives no address or none more, a device with no room, or whose storage doesn't answer. The engine sends each room's messages in order either way.

## What people see

| | |
|---|---|
| Whoever sends | The message is sent. Below it the bar goes on: "Still on its way, about 15 s more. Keep achat open." |
| Friends with achat | The message and its picture. After a tap on the video "Still on its way", and it opens by itself once it's there |
| Friends with Element | The same picture. A tap waits for 20 seconds without a word, and then it says "Error decrypting video" |
| If the server won't take it, or it took over a day | A line above the text box names it, with "Send again" and "Delete", and one above the list of rooms leads there. "Send again" sends it as a new message, with its caption as it is now, and deletes the first |

## What it costs

"Sent" no longer means that all of it is there. Somebody who closes achat too soon on an iPhone leaves a video that nobody can open until they open achat again. A server of ours that takes the files first would end that ([#783](https://github.com/Stvad/achat/issues/783)), or a real app ([#666](https://github.com/Stvad/achat/issues/666)).

## What was left out

- **Chats with somebody on another homeserver**, such as those from a bridge: see above. There the message waits for the file, as it always did.
- **Files that aren't encrypted** go as before. They would lie on the device for everyone to read, and pictures of rooms and people have no message to wait for.
- **Editing the message to a new address** once the first has run out: not every app shows an edited file.
- **Going on from another device.** Only this one has the bytes.
