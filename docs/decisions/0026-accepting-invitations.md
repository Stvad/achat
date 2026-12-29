# 26. Accepting the invitations of one's own server

2026-12-28. **Proposed.** Built, and tried with a second local account in the place of a bridge ([#753](https://github.com/Stvad/achat/issues/753)).

A bridge to another messenger makes a room for each chat there, and invites you to it. With a small server of your own for it, that's dozens of invitations at once, and one more for each new chat. The usual cure needs a token of your account on that server. The owner ruled that out and chose that achat accepts them by itself.

In Settings you name the server. While achat is open on any of your devices, it accepts what comes from there, and what already waits.

## How it decides

- **By the Matrix id of who sent the invitation, and the whole name of its server.** Not by names, which anybody can choose, nor by how the server's name ends. Matrix servers sign what they send, so nobody elsewhere can write such an id. If the engine can't say who it was, achat asks as before.
- **Everyone with an account there counts**, not only the bridge's bot: a bridge has an account for each person elsewhere, and it may be theirs that invites. So Settings says to add only a server that's your own.
- **Your no counts for more.** Once you leave or decline a chat in achat, a new invitation to the same one asks. Otherwise a bridge could put you back in with each message. It's known on all your devices, but only from when you've added a server, and not if you left in another app. The last 300 are kept.
- **To spaces, too.** A bridge puts its chats in one, and whoever may put you into a chat may do that as well.

## How it accepts

- **With the same function as the button**, one after the other. If the server says that it's too much, all wait for as long as it says. One that fails otherwise doesn't hold up the others, and is tried again after 1, 5, 30 and 120 minutes. Then it waits for you, or for achat's next start.
- **Direct chats stay direct.** The engine writes the account's list of those from what it heard last. In our test, 3 to 6 of 18 chats accepted in a row fell out of it and became groups. Now the next one waits until the engine has heard of the one before, and achat puts in what's missing on the server, also after it was closed in the middle (`src/chat/staysDirect.ts`). That helps the button as well. Two devices can still be so unlucky that one chat ends up as a group.
- **Several devices** may accept the same one. The server takes both, and nobody sees an error.
- **Nothing counts as read**, and accepting makes no sound. The homeserver notifies about each invitation, whatever achat does. So on each device, all invitations together make one sound a minute, whoever they're from. They aren't silent, because while achat is closed everywhere, an invitation is the only sign of a new chat.

## Where the setting is

In the account's data (`dev.achat.invitations`), so it's for all devices. It isn't encrypted, unlike reminders and extensions: it has to work on a device that isn't unlocked, and it gives your homeserver no new power. That server can put your account into any room anyway, and sees who invites you.

## Who else may decide

`acceptedInvitationsFacet` asks each contribution about an invitation: who sent it, from which server, to which room. One yes is enough, and the setting is one such contribution. It's open to **nobody but achat itself**. For extensions, it would be a second exception to the rule that they change something only when the person pressed something, and so a permission of its own. That's up to the owner, once somebody wants it.
