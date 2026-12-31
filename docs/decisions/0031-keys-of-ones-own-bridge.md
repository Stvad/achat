# 31. Notifications go by the keys of one's own bridge

2026-12-30. **Built.** The owner chose it for chats of two and for groups ([#846](https://github.com/Stvad/achat/issues/846)).

A bridge brings chats from elsewhere, such as Messenger, to accounts on a small server of one's own. The people there have accounts without any keys, and the bridge's bot encrypts with its own device what they write. So the key of such a message is never its sender's, and notifications said only "New message": they show a text only if its key surely came from whoever wrote it.

[MSC4350](https://github.com/matrix-org/matrix-spec-proposals/pull/4350) will let those accounts say which bot writes for them. mautrix's bridges don't do that yet (read in mautrix-go v0.34.0). Until then, somebody has to say whose bot it is, and only the person whose bridge it is can.

## When the bot's key counts

Each of these has to hold (`public/sw/bridged.js`), whether the key is here (`decrypt.js`) or still on the homeserver (`fetchKey.js`). What the device can't check doesn't hold, and then the text stays out.

- **The bot and the sender are on exactly the same server**, which the person has named as their own in Settings ([decision 26](0026-accepting-invitations.md)).
- **The bot is the one that says of this room where it's from** (`m.bridge`), and no other account says so too.
- **A person has confirmed the bot**, once for all their devices, with the key of its identity. Another bot on that server doesn't count by itself.
- **It still has that identity**, and had it when the key came. After setting up the bridge anew, it has to be confirmed again.
- **The bot's device is signed by its identity**, by the same rule as for anybody else.
- **The key and the message are for this room.**
- **The sender has no identity and no device.** Whoever has keys can encrypt for themselves. The engine has to have asked the server for them.
- **In a chat of two, the sender is the other person.**

## Why a person confirms it

Who wrote `m.bridge` into a room, only the account's homeserver tells, and each device sees an identity for a first time. So that server could name an account of its own making. Which chats were there before proves nothing either, because on a new device it chooses those, too. So achat only suggests the bot, and somebody presses the button. The list of confirmed bots is encrypted with the recovery key, like reminders, because the list of servers isn't.

## What's left

- **The moment of confirming.** If the homeserver shows a false identity just then, that one gets confirmed. Comparing the key with what the bridge itself says would rule that out. achat doesn't offer that.
- **The bot's word on who wrote.** Whoever runs one's own bridge can write anything as anybody there, with or without this.
- **In a group,** the homeserver could give a message of one person from there to another one, because the encryption doesn't cover the sender.
- **That somebody has no keys,** the homeserver says.

**Rejected: verifying the bot like a person.** The account's own signature would do for all devices. But the engine can only do that by comparing with the other side, so it would have to be changed. It's the better way once that's there.
