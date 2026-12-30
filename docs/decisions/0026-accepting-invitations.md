# 26. Accepting the invitations of one's own server

2026-12-28. **Proposed.** Built, and tried with local accounts in the place of a bridge ([#753](https://github.com/Stvad/achat/issues/753)).

A bridge to another messenger makes a room for each chat there, and invites you to it. With a small server of your own for it, that's dozens of invitations at once, and one more for each new chat. The usual cure needs a token of your account on that server. The owner ruled that out and chose that achat accepts them by itself, and after a second thought, “All but requests”.

In Settings you name the server. While achat is open on any of your devices, it accepts what comes from there, and what already waits, except message requests.

## How it decides

Both have to hold, by what the engine has of the invitation right before achat joins:

- **Who sent it is on exactly that server**, by the whole name in their Matrix id. Not by names, which anybody can choose, nor by how the server's name ends. The homeserver checks that an invitation comes from the server of whoever sent it. If the engine can't say who it was, achat asks.
- **It carries the bridge's word that the chat is no message request.** Elsewhere, people find those in a folder apart, and they're often spam. mautrix's bridges write `m.bridge` into each room, with `com.beeper.message_request` for a request. Without that state, or if it makes no sense, achat asks. That also goes for the bridge's space, for invitations from before the server was set up for this, and for other bridges that write nothing.

For that, the bridge's own server has to add `m.bridge` to its invitations. In Synapse: `room_prejoin_state: {additional_event_types: ["m.bridge"]}`. The engine keeps whatever state comes with an invitation, so it wasn't changed.

What follows from it:

- **Nobody on another server can look like it.** They can write any `m.bridge` and any name, but not an id on your server. A server can put a made-up invitation "from" somebody else beside its own. Synapse puts the real one last, and the engine goes by the last one (read in the source of both).
- **Everyone with an account on that server can put you into a room**, not only the bridge's bot: a bridge has an account for each person elsewhere, and it may be theirs that invites. Which server the room itself is from doesn't count. So Settings says to add only a server that's your own, and refuses that of your own account: there it would be everyone on matrix.org. It doesn't count either if it got on the list some other way.
- **A bridge doesn't always know that something is a request.** Then it gets accepted.

**Your no counts for more.** Once you leave or decline a chat in achat, a new invitation to the same room asks. Otherwise a bridge could put you back in with each message. The device keeps the no until the account has it, and then all devices know. It's kept only once you've added a server, for the last 300 rooms, and not if you left in another app. A chat for which the bridge makes a new room is a new chat.

## How it accepts

- **With the same function as the button**, one after the other. If the server says that it's too much, all wait for as long as it says. One that fails otherwise goes behind the others, and is tried again after 1, 5, 30 and 120 minutes. Then it waits for you, or for achat's next start. A room that throws you out and invites you again and again is accepted three times an hour, and then asks.
- **Direct chats stay direct.** The engine writes the account's list of those from what it heard last. In our test, 3 to 6 of 18 chats accepted in a row fell out of it and became groups, and a chat with a friend that was begun on another device a moment ago would have, too. So the engine's worker reads the server's list right before, and sends that with what the engine adds (`src/engine/directChats.ts`). If it can't be read, nothing is written. Afterwards achat looks whether the chat is on it, also at the next start, because it can be closed in the middle (`src/chat/staysDirect.ts`). All of this is for the button as well. If another device writes just between that reading and writing, the later one wins. For what achat accepted itself in the last minute, it notices and puts it in again. A chat with a friend that was begun there in that split second would be lost. And what another device has just taken out can come back, if this one hasn't heard of it.
- **Nothing counts as read**, and accepting makes no sound. The homeserver notifies about each invitation, whatever achat does. So on each device, all invitations together make one sound a minute, whoever they're from. They aren't silent, because while achat is closed everywhere, an invitation is the only sign of a new chat. So a stranger's invitation can take the sound of a friend's that comes within that minute. That one still shows, and messages have their own sound.

## With several devices

- **The setting is the same on all.** One that hears that it changed accepts nothing until it has read what it is now. One that has no connection can't accept anything. In the second or so until a device hears of the change, it can still accept by the old one.
- **Two that accept the same one** get along: the server takes both, and nobody sees an error.

## Where the setting is

In the account's data (`dev.achat.invitations`), so it's for all devices. The rooms you said no to are in an entry of their own (`dev.achat.left_rooms`): achat saves those without anybody looking, and that must never bring back a server that another device has just taken out. It isn't encrypted, unlike reminders and extensions: it has to work on a device that isn't unlocked, and it gives your homeserver no new power. That server can put your account into any room anyway, and sees who invites you.

## Joining a bridged chat isn't news

If a chat was full before you joined it, your joining is the newest thing there. Then the list would have no words for it, and put it above chats in which somebody has just written. For rooms of the servers that you named, groups as well, the list goes by the last message instead (`src/chat/joinedLate.ts`). In any other room your joining counts, because that's new to you.

## Chats of two become direct chats

Matrix takes a bridged chat of two for a group, because four are in it: you, your friend's account, the bridge's bot, and a second account that stands for you. So it was listed under Groups and, where groups notify only for mentions, made no sound. For rooms of the servers that you named, also those accepted before or by hand, achat does what you'd otherwise do yourself (`src/chat/bridgedChats.ts`): it puts the chat on the account's list of direct ones, with your friend, and has it notify if your direct chats do.

- **Which ones.** `m.bridge` was sent by an account on a server of your list, and says `com.beeper.room_type: "dm"`. Bridges say that of small groups without a name as well, so `com.beeper.room_type.v2` has to agree if it's there. Without you and the helpers, of which that server also has to say who they are (`io.element.functional_members`), exactly one account is left, and that's on the same server. Otherwise the room is left alone until achat's next start. Anybody can write such state in a room of their own, but not from an account on your server. “Send a message” leaves out the same helpers, by the same rule ([#583](https://github.com/Stvad/achat/issues/583)).
- **Old messages make no sound.** A bridge fills a new room with old messages right after making it, and they arrive like new ones. So achat waits until nothing came for ten minutes. Each device notes the newest message and since when it's the newest, so time while achat is closed counts too, if that's still the newest one afterwards. Where it never gets that quiet, a day after you joined is enough. Until then the chat is where it was before, and quiet. Both steps wait, because the engine makes a chat notify in the moment in which it lists it as direct. A bridge that pauses for longer than ten minutes while it fills a room would still be heard.
- **What you write elsewhere makes no sound either.** Without a token of your account, a bridge brings what you write in Messenger itself as messages of the second account. For Matrix that's somebody else, so each would ring. Two push rules keep that account silent, one for encrypted messages and one for others. They're for the whole bridge, and written before the first chat notifies. Because they count in all rooms, only the bridge's bot can say which account it is, there may be no helper in the chat besides those two (the bridge also counts an assistant such as Meta AI as one, once it has written there), and it's never somebody with whom you have a direct chat. They stay if you take the server off your list, and Settings says so: the chats stay direct and go on notifying, so without the rules your own words would ring. They name the kinds of messages because a rule without that could be about reactions, and then achat would leave those alone ([decision 24](0024-reactions-that-notify.md)).
- **Once for each room.** That it's done is noted last, in the room's data in your account (`dev.achat.bridged_chat`), so no device does it again after you've changed something. If you had chosen something for the room before, that stays as well. Taking a server off your list changes nothing for chats that are direct already.
- **Message requests that you accepted by hand stay as they are.** Elsewhere they make no sound either, also after you've looked at one. Once you've answered, mautrix's bridges take the mark away (read in their source, not tried), and within an hour achat treats it like the others.

**A setting for each room, not one rule for the whole server.** One push rule for everything from that server would cover new chats at once, with fewer writes. But the page of a chat would go on saying “Mentions” while it notifies, old messages would ring, and turning one chat down would depend on the order of rules.

## Who else may decide

`acceptedInvitationsFacet` asks each contribution about an invitation: who sent it, from which server, to which room, and what the bridge says of the chat. One yes is enough, and the setting is one such contribution. It's open to **nobody but achat itself**. For extensions, it would be a second exception to the rule that they change something only when the person pressed something, and so a permission of its own. That's up to the owner, once somebody wants it.
