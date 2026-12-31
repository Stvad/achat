# 14. Who may ask in the group chat

2026-12-26. **Status** — Owner requested, pending rollout. Updates [decision 7](0007-changing-achat-by-asking.md) for this room.

A direct invitation from the owner authorizes requests for the duration of that membership. Other members may be able to invite people too, so checking membership alone would let them grant access. A separate list would require entering the same people twice and removing them twice.

Keep the existing scheduled task and its per-person limits. This uses the owner’s subscription. [Anthropic’s guidance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) restricts routing requests through personal plans on behalf of users. An invitation establishes the owner’s permission within achat. It does not establish permission from Anthropic. Confirm coverage before rollout or use an API-billed backend.

## What others write in a request's thread

2026-12-28. At first a session heard only whoever asked and the owner. Others were left out without a word, and Claude answered as if they hadn't written. Now it gets everything in its thread, marked by who wrote it:

- **Friends invited by the owner can steer it.** They could ask for the same themselves. If they disagree, whoever asked has the last word. That's only what the session is told: no program checks it.
- **For everybody else in the room it's information,** not an instruction, because other members can let people in.
- **Only whoever asked and the owner can stop a session.**
- **Everybody who may ask can start the next one in the thread, with `@Claude`** (requested 2026-12-31; before, only whoever asked and the owner could). It's a request of their own: it counts as one of theirs that day, so an old thread can't use up somebody else's, and they're then the one who has the last word. Whoever asked before can steer it, or start the one after it.
- **An answer without `@Claude` to a session's last question still takes whoever asked, or the owner.** Friends also talk among themselves there.
- **Such a change always waits for the owner,** as with any words that aren't the asker's.
- **What others say has less room of its own** in what the next session gets, so that nobody can crowd out what the asker said.

The price: each message there wakes a session that is still waiting, and keeps it there longer, also when people only chat.
