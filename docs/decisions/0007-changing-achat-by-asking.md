# 7. Changing achat by asking in a chat

2026-12-26. **Direction set by the owner; details proposed.** Second version, after the owner asked that Claude not sit in every chat. Step 1 is built and set up: [how it works and what it needs](../asking-claude.md).

## The idea

Where you ask decides who the change is for.

| You ask in | The change is for | How it arrives |
|---|---|---|
| **The friends' group chat** | Everyone | Into the app's code, tested, deployed after the owner's OK |
| **Your own chat with Claude** | You | Runs in your app once you accept it, on all your devices |
| **Any other chat** | You, that chat, or everyone: Claude says which it understood | As above; for a chat, each person accepts it |

Everyone in the group chat sees all requests and what became of them. That is the point: people build on each other's ideas, and conflicts show up in conversation. Just Write works this way, and its first week produced 99 requests from 11 people.

A change can move up: from you to a chat, or to everyone. "For everyone" means Claude turns it into the app's own code, so it's reviewed and tested like the rest.

A second way in, later: hold anything in the app, choose "Change this", say what you want and for whom.

## Claude is a feature of your app, not a member of your chats

Claude is a member of one room only, the friends' group chat, because work there takes a while and has to be reported when nobody has the app open. Everywhere else, your own app does the talking:

1. You write `@Claude …`. The message goes to the chat as usual.
2. Your app also sends that one message to our Worker, and the message you replied to, if any. Nothing else, and nothing without `@Claude`. This happens after decryption on your device, so Claude never holds keys.
3. The answer comes back to your app, which posts it into the chat, encrypted like anything you send.

- **Who it's from.** Your account sends the answer with Claude's name and picture on it (a per-message profile, MSC4144, which the engine supports as a "persona"). achat shows "Claude, asked by …". An app that doesn't know such profiles shows a message from you that begins with "Claude:". That is honest: the others can't check that Claude wrote it, only that you say so.
- **What was shared is visible.** A message handed to Claude gets a mark that everyone in the chat sees, because it may be someone else's words.
- **Asking without the others seeing** happens from a message's menu, or in your own chat with Claude. The answer can be posted afterwards.
- **Your own chat with Claude** is an encrypted room with only you in it, where every message counts as addressed to Claude.
- **The limit.** A phone doesn't let a closed app work. If you leave before the answer is there, it waits, you get a notification, and it's posted when you open the app.
- Only people with achat can ask. In Element, `@Claude` does nothing, though the answers show.
- The Worker knows who is asking from an OpenID token that the homeserver issues, and serves only people on a list.

## The friends' group chat

- Claude has its own Matrix account there. The room isn't encrypted: it holds feature requests, and Claude's account then needs no keys and no program that is always running. The homeserver can push messages that mention Claude to our Worker, which already is a push gateway, and the Worker answers with plain requests. Tried against a local Synapse, and it works.
- Requests can contain screenshots, so the app has to say that the room isn't encrypted, as it does today.

## Where the work is done

In Anthropic's cloud (decided 2026-12-26). There are two ways to start a session there from a program:

| | Claude Code cloud session, started through a scheduled task's API trigger | Claude Managed Agents |
|---|---|---|
| Paid by | The owner's subscription | API usage |
| For whose requests | The owner's. Anthropic doesn't allow routing other people's requests through a personal plan | Anyone's |
| While it runs | No way for a program to follow or steer it, but its hooks can call us and bring back what's new (tried 2026-12-25) | Progress as events, and follow-ups |
| State | Research preview, 30 starts an hour for each task | Beta |

Start with the first, for the owner's requests. Move to the second before friends join. Both get the same thing, a clone of the repository and the request, and hand back the same thing, a pull request, so only the call that starts them differs.

A session never gets a Matrix login or the key that deploys. Merging and deploying happen outside it, after the checks and the OK. Requests come from friends, but one can quote a stranger's text, so what a session produces counts as untrusted until reviewed.

Sources, read 2026-12-26: [scheduled tasks](https://code.claude.com/docs/en/routines), [legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), [Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview).

## Approval

- The owner approves with their fingerprint, on a page that Claude's result in the group chat links to ([decision 15](0015-merging-with-a-passkey.md)). To begin with, every change needs that. At first it was an admin's ✅ on the result.
- The result says in plain words what changed, shows a screenshot, and says what was not tested.
- Later, changes that only touch looks may go out by themselves. Anything in `src/engine`, `worker/`, sign-in, encryption, the security headers or dependencies always waits for the owner.
- Every change can be undone by asking.
- A daily limit on requests bounds the cost.

## Personal and room changes

They are extensions: small modules contributing to the same extension points as our own features. One for a room is built, and makes #123 a link. [How it works](../architecture.md#extensions-that-a-room-carries) is in the architecture. A person's own are built too, and kept in their account. [Decision 18](0018-everything-can-be-changed.md) has the reasons.

What was decided for a room's:

- **Each person turns it on for themselves, on each device, after seeing the code.** A list for all of an account's devices would be more to build, and need the recovery key.
- **While a new version waits for that, the old one doesn't run.** It may have been replaced for a reason. Knowledge Medium does the opposite. **Since 2027-01-01 it goes on,** until somebody takes the new one, turns it off, or it's removed from the room ([decision 33](0033-one-extension.md)).
- **It goes into the room as a message**, encrypted where the room is. Room state would be the natural place, but it's never encrypted, so it holds only a pointer.
- **Plain JavaScript, not compiled.** Compiling on the device, as Knowledge Medium does it, can come when one needs JSX.
- **Our service worker serves the approved copy.** A blob address, Knowledge Medium's way, would have needed a looser Content-Security-Policy.
- **It runs in the page and can read what the page can, keys included.** For now that's accepted for code by the owner or their own sessions, which each person turns on knowingly. Code from others waits for a sandbox that sees only that room.

For personal ones: they're stored encrypted in your account data. Yours beats the room's, and the room's beats the app's. None can hide a trust warning, and `?safe` starts without any.

## Order

1. The group chat, for changes to the app, with the owner's requests.
2. Managed Agents, then friends.
3. `@Claude` in any chat, and your own chat with Claude: answers first, then personal extensions.
4. Moving a change up to a chat or to everyone, and "Change this" in the app.
5. Changes for one chat. The first is an extension by the owner's own sessions. Then looks and options, and code by others in a sandbox.

## Taken from Just Write's first week

Its own review found what to do differently: give the builder a browser and the screenshots people attach, because it worked blind and needed second tries; say why something waits for approval; and make "just for me" easy, because people pulled shared features in opposite directions.
