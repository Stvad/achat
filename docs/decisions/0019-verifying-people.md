# 19. Verifying other people

2026-12-26. **Built.**

You can compare emoji with someone and see afterwards that you did. If their identity changes, achat asks before anything more is sent. Without this, a server could give a friend's account a new identity and read along, and nothing would show it.

## What it looks like

- **A shield** beside a verified person, in the header of a direct chat and in a room's list of people. Nothing beside anyone else: nearly nobody is verified, and a warning on every name would only teach people to look past it.
- **Comparing** starts from the list of a room's people. The other person sees a line above their room list. Requests from someone without a direct chat aren't shown, because anyone can send them.
- **When a verified person's identity changes**, the text box makes way for "Is this still …?". You compare again, or write anyway, after which they no longer count as verified. What you had typed is kept.
- **When a verified person is signed in on a device that they haven't confirmed**, there's a line above the text box. The engine sends keys to such devices too. Forgetting to verify a new phone is common, so this doesn't stop you.

Rejected: only a warning above the text box when the identity changes, as Element does by default. The engine goes on sending to the new identity, so by the time someone has read the warning, it's too late for what they just wrote. It costs little, because it happens only with people you verified.

## Where trust comes from

- Only from the engine's `userSecurity`, which checks the signatures. The engine says "done" after a comparison without checking them, so achat waits until it counts the person as verified.
- If it can't be checked, nobody stays verified, but a warning stays.
- `verification_violation` is also set when your own identity changed. So the question says "their identity or yours".
- Everyone chooses their own name, so names lose shields, ticks and locks wherever the sign can stand beside them.

## Limits

- **The engine doesn't tell when someone's identity changes.** achat looks again every 15 seconds, when something arrives, and when it's back online, for the people in the open room. A message written within that time still goes out. An event from the engine, or keeping keys back in the engine itself, would close this.
- **It's the text box that goes, not a lock.** Reactions still work, which aren't encrypted anyway, and so does what the engine was already sending.
- **In rooms with over 100 people**, only those are looked at whom this device already knows as verified. The engine asks the server about each person without an identity.
- **If both ask at the same moment**, the engine calls off both requests on both sides. achat says so, and one of them tries again. Rejected: asking once more by itself, as between your own devices. That failed in about a third of the runs, because each person's other apps, such as Element, call off the second request while the first is still open to them.
- **Those other apps don't hear a "No" that you say in achat.** They'd call off the next request too, for ten minutes. So whoever asked tells them that it's over.
