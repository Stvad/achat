# 7. Changing achat by asking in a chat

2026-12-26. **Direction set by the owner; details proposed.** Nothing is built yet.

## The idea

Claude is a contact with its own Matrix account. Where you ask decides who the change is for.

| You ask in | The change is for | How it arrives |
|---|---|---|
| **The friends' group chat** | Everyone | Into the app's code, tested, deployed after an admin's OK |
| **Your own chat with Claude** | You | Runs in your app once you accept it, on all your devices |
| **Any room Claude was added to** | You, that room, or everyone: Claude says which it understood | As above; for a room, each person accepts it |

Everyone in the group chat sees all requests and what became of them. That is the point: people build on each other's ideas, and conflicts show up in conversation. Just Write works this way, and its first week produced 99 requests from 11 people.

A change can move up: from you to a room, or to everyone. "For everyone" means Claude turns it into the app's own code, so it's reviewed and tested like the rest.

A second way in, later: hold anything in the app, choose "Change this", say what you want and for whom. It posts to the same chats, with the name of the part that was held.

## What Claude sees

- Being a member of an encrypted room gives Claude's account everything written there since it joined. Other apps show it as a member too, so nobody is recorded without knowing.
- The program behind the account passes on to Anthropic only messages that mention `@Claude`, the message they reply to, and the replies to Claude's own. Nothing else leaves it.
- The group chat isn't encrypted at first. It holds feature requests, and a plain room makes the first version much simpler. Encryption can be turned on later, though never off again. Requests can contain screenshots, so the app has to say that the room isn't encrypted, as it does today.
- Your own chat with Claude and ordinary rooms are encrypted, so they need Claude's account to handle keys. That comes with the second step.

## Two programs, kept apart

1. **The listener** holds Claude's Matrix login. It reads requests, posts progress and results, and starts runs. It runs no code from requests.
2. **The builder** gets a copy of the repository and the request, and nothing else: no Matrix login, no deploy key, no files of whoever's computer it runs on. It returns a branch.

Merging and deploying happen outside the builder, after the checks and the OK. Requests come from friends, but a request can quote a stranger's text, so the builder counts as untrusted.

Where the builder runs is open: a cloud machine, or the owner's Mac.

## Approval

- An admin approves with a ✅ reaction to Claude's result in the group chat. To begin with, every change for everyone needs one, because a bad change here can cost messages or keys.
- The result says in plain words what changed, shows a screenshot, and says what was not tested.
- Later, changes that only touch looks may go out by themselves. Anything in `src/engine`, `worker/`, sign-in, encryption, the security headers or dependencies always waits for an admin.
- Every change can be undone by asking.
- A daily limit on requests bounds the cost.

## Personal and room changes

- They are extensions: small modules contributing to the same extension points as our own features, compiled on the device, as Knowledge Medium does it.
- Each has a name, an author, a plain description, and the hash of its code. A new version has to be accepted again.
- Yours are stored encrypted in your account data. A room's go into the room as an encrypted message. Room state would be the natural place, but it's never encrypted, so it holds only a pointer.
- If they conflict, yours beats the room's, and the room's beats the app's. None can hide a trust warning.
- An extension running in the page can read what the page can, keys included. That's fine for one you asked for. Room changes start with looks and options, which need no code; code from others waits for a sandbox that sees only that room.
- `?safe` starts the app without any of them, and so does the start after one that crashed.

## Order

1. The group chat, for changes to the app.
2. Your own chat with Claude, and personal extensions.
3. Moving a change up to a room or to everyone.
4. "Change this" in the app.
5. Rooms: looks and options first, then code in a sandbox.

## Taken from Just Write's first week

Its own review found what to do differently: give the builder a browser and the screenshots people attach, because it worked blind and needed second tries; say why something waits for an admin; and make "just for me" easy, because people pulled shared features in opposite directions.
