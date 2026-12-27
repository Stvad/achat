# 21. Verifying other people

2026-12-26. **Built.**

You can compare emoji with someone and see afterwards that you did. If their identity changes, achat asks before anything more is sent. Without this, a server could give a friend's account a new identity and read along, and nothing would show it.

## What it looks like

- **A shield** beside a verified person, in the header of a direct chat and in a room's list of people. Nothing beside anyone else: nearly nobody is verified, and a warning on every name would only teach people to look past it.
- **Comparing** starts from the list of a room's people. The other person sees a line above their room list. Requests from someone without a direct chat aren't shown, because anyone can send them.
- **When a verified person's identity changes**, the text box makes way for "Is this still …?". You compare again, or write anyway, after which they no longer count as verified. What you had typed is kept.
- **When a verified person is signed in on a device that they haven't confirmed**, there's a line above the text box. The engine sends keys to such devices too. Forgetting to verify a new phone is common, so this doesn't stop you.

**A change can come while something is being sent**, because the engine fetches changed keys only then, and a server can hold a change back until that moment. So the engine looks itself, before it shares the key to the room and again before the message leaves (`engine/patches/matrix-rust-sdk`, since 2026-12-27). A message that it keeps back waits, with everything after it in that conversation, and goes out by itself once you've decided. It lets through what verifying takes, or nobody could be verified again. Deleting doesn't wait either. An edit that is held back can't be withdrawn, only decided about. If the room is closed for a new one meanwhile, nothing asks there any more, so achat says that the message wasn't sent, and it can be kept as a draft for the new room, where the question comes first.

Rejected for that: the library's own switch, `ErrorOnVerifiedUserProblem`. It also stops for a device that somebody hasn't confirmed, and for the messages with which you verify them again. It would also be written into the stored keys.

Rejected: only a warning above the text box when the identity changes, as Element does by default. The engine goes on sending to the new identity, so by the time someone has read the warning, it's too late for what they just wrote. It costs little, because it happens only with people you verified.

## Where trust comes from

- Only from the engine's `userSecurity`, which checks the signatures. The engine says "done" after a comparison without checking them, so achat waits until it counts the person as verified.
- If it can't be checked, nobody stays verified, but a warning stays.
- The shield in a chat's header is there only if nobody but you and that person is in the room. Which chat is with whom is a list that the server keeps, and it could put a room with somebody else on it.
- `verification_violation` is also set when your own identity changed. So the question says "their identity or yours".
- Everyone chooses their own name, so names lose shields, ticks and locks wherever the sign can stand beside them.

## Limits

- **The engine doesn't tell when someone's identity changes.** So right before anything is sent, achat looks at everyone in that room whom this device has ever seen as verified, and sends nothing if one of them changed or can't be checked. For the people in the open room it also looks every 15 seconds, so that the question comes before you've written anything.
- **Reactions** aren't held back, because they aren't encrypted anyway. But one waits like anything else behind a message that is.
- **For a change to a message, the engine doesn't say why it waits.** So while one does, achat looks at everybody in the room, however many there are. Until it has looked for the first time, which takes a moment after opening a room, it can seem as if everything were fine.
- **This device has to have seen that someone is verified.** After you verify them in another app, that happens when you next open a room with them here, but not in rooms with over 100 people: there only those are looked at whom this device knows. The engine asks the server about each person without an identity.
- **If both ask at the same moment**, the engine calls off both requests on both sides. It doesn't always tell achat of the other one, so achat can't say for sure whether they said no or that happened. It names both, and one of them tries again. Rejected: asking once more by itself, as between your own devices. That failed in about a third of the runs, because each person's other apps, such as Element, call off the second request while the first is still open to them.
- **Those other apps don't hear a "No" that you say in achat.** They'd call off the next request too, for ten minutes. So whoever asked tells them that it's over.
