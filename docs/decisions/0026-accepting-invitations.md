# 26. Accepting the invitations of one's own server

2026-12-28. **Proposed.** Built, and tried with a second local account in the place of a bridge ([#753](https://github.com/Stvad/achat/issues/753)).

A bridge to another messenger makes a room for each chat there, and invites you to it. With a small server of your own for it, that's dozens of invitations at once, and one more for each new chat. The usual cure needs a token of your account on that server. The owner ruled that out and chose that achat accepts them by itself, and after a second thought, “All but requests”.

In Settings you name the server. While achat is open on any of your devices, it accepts what comes from there, and what already waits, except message requests.

## How it decides

Both have to hold, by what the engine has of the invitation right before achat joins:

- **Who sent it is on exactly that server**, by the whole name in their Matrix id. Not by names, which anybody can choose, nor by how the server's name ends. The homeserver checks that an invitation comes from the server of whoever sent it. If the engine can't say who it was, achat asks.
- **It carries the bridge's word that the chat is no message request.** Elsewhere, people find those in a folder apart, and they're often spam. mautrix's bridges write `m.bridge` into each room, with `com.beeper.message_request` for a request. Without that state, or if it makes no sense, achat asks. That also goes for the bridge's space, for invitations from before the server was set up for this, and for other bridges that write nothing.

For that, the bridge's own server has to add `m.bridge` to its invitations. In Synapse: `room_prejoin_state: {additional_event_types: ["m.bridge"]}`. The engine keeps whatever state comes with an invitation, so it wasn't changed.

What follows from it:

- **Nobody on another server can look like it.** They can write any `m.bridge` and any name, but not an id on your server. A server can put a made-up invitation "from" somebody else beside its own. Synapse puts the real one last, and the engine goes by the last one (read in the source of both).
- **Everyone with an account on that server can put you into a room**, not only the bridge's bot: a bridge has an account for each person elsewhere, and it may be theirs that invites. Which server the room itself is from doesn't count. So Settings says to add only a server that's your own, and refuses that of your own account: there it would be everyone on matrix.org.
- **A bridge doesn't always know that something is a request.** Then it gets accepted.

**Your no counts for more.** Once you leave or decline a chat in achat, a new invitation to the same room asks. Otherwise a bridge could put you back in with each message. The device keeps the no until the account has it, and then all devices know. It's kept only once you've added a server, for the last 300 rooms, and not if you left in another app. A chat for which the bridge makes a new room is a new chat.

## How it accepts

- **With the same function as the button**, one after the other. If the server says that it's too much, all wait for as long as it says. One that fails otherwise goes behind the others, and is tried again after 1, 5, 30 and 120 minutes. Then it waits for you, or for achat's next start. A room that throws you out and invites you again and again is accepted three times an hour, and then asks.
- **Direct chats stay direct.** The engine writes the account's list of those from what it heard last. In our test, 3 to 6 of 18 chats accepted in a row fell out of it and became groups. Now the next one waits until the engine has heard of the one before, and achat puts in what's missing on the server, also after it was closed in the middle (`src/chat/staysDirect.ts`). That helps the button as well.
- **A chat with a friend stays direct, too.** If it was begun on another device a moment ago, the engine doesn't have it in its list yet, and would write the list without it. So right before accepting, achat looks at what the server has and notes what the engine doesn't know. If that's gone afterwards, it goes back in, also after a restart. What the engine did know and is gone, somebody took out on purpose. If the server's list can't be read, nothing is accepted by itself.
- **Nothing counts as read**, and accepting makes no sound. The homeserver notifies about each invitation, whatever achat does. So on each device, all invitations together make one sound a minute, whoever they're from. They aren't silent, because while achat is closed everywhere, an invitation is the only sign of a new chat. So a stranger's invitation can take the sound of a friend's that comes within that minute. That one still shows, and messages have their own sound.

## With several devices

- **The setting is the same on all.** One that hears that it changed accepts nothing until it has read what it is now. One that has no connection can't accept anything. In the second or so until a device hears of the change, it can still accept by the old one.
- **Two that accept the same one** get along: the server takes both, and nobody sees an error. They can still be so unlucky that one chat ends up as a group.

## Where the setting is

In the account's data (`dev.achat.invitations`), so it's for all devices. The rooms you said no to are in an entry of their own (`dev.achat.left_rooms`): achat saves those without anybody looking, and that must never bring back a server that another device has just taken out. It isn't encrypted, unlike reminders and extensions: it has to work on a device that isn't unlocked, and it gives your homeserver no new power. That server can put your account into any room anyway, and sees who invites you.

## Who else may decide

`acceptedInvitationsFacet` asks each contribution about an invitation: who sent it, from which server, to which room, and what the bridge says of the chat. One yes is enough, and the setting is one such contribution. It's open to **nobody but achat itself**. For extensions, it would be a second exception to the rule that they change something only when the person pressed something, and so a permission of its own. That's up to the owner, once somebody wants it.
