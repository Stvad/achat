# 24. Notifications about reactions

2026-12-27. **Built.** Sending needs an engine whose `messages.react` takes fields of ours.

Somebody reacts to a message of yours, and your phone says who, with what, and to which message.

## How the homeserver knows whose message it is

It decides what a device hears of while achat is closed, and its rules can't look up who wrote the message that a reaction is for. So the reaction says it: achat adds `dev.achat.reacts_to` with the writer's Matrix id, and one rule in your account asks for reactions with yours (`src/chat/reactionRule.ts`). The server learns nothing new, because reactions aren't encrypted.

- **Rejected: the rule for this that some servers have** (MSC3664). A server without it takes the rule and never notifies, and nobody could say whether matrix.org has it.
- **Rejected: asking for all reactions and leaving out the others here.** Our server would have to know who wrote what, all of them would count as unread, and other apps would notify about each.
- **Only reactions sent with achat notify**, none from Element. Somebody could also name you for a message that isn't yours. That's no worse than being mentioned for no reason. The notification quotes a message only if this device has it and you wrote it, whatever the reaction says. As with messages, the engine has to be sure of whose key it came with, so there's no quote of what you wrote before signing in here.

## One switch for the account

- The rule's own switch keeps the choice, so there's nothing else that devices could disagree about. A device with notifications on makes the rule if there is none, and nobody turns on what somebody turned off.
- **Other apps with this account go by the rule too.** Settings says so. When the last device with achat's notifications turns them off, the rule is made to do nothing. It isn't deleted, because its switch may have the choice. After signing out everywhere without that, it goes on in other apps.
- **Muted rooms stay quiet.** A rule that's written comes before all others, so achat writes the person's other rules again after it, in their order, and lets this one notify only once they're in place. If somebody unmutes a room on another device in the moment between reading a rule and writing it, the room is muted again.
- In a room set to mentions only, reactions to you notify, like a mention.

## They aren't unread messages

The server and the engine count such a reaction as one. A room with a number and nothing new in it would only confuse people, and the engine counts one in a thread for the room itself, where reading never takes it away. So achat takes them out of its numbers (`src/chat/unreadReactions.ts`), but only those that the engine noted as notifying, and never more than can be there beside messages: a number too high is harmless, one too low hides a message. Other apps show the server's. So does achat's icon while achat is closed, after a message.

With "Only that something came", the server doesn't say what it was. Then a reaction counts and sounds like a message.
