# 19. Encrypting the chat with Claude

2026-12-26. **Proposed: not now.** For [116](https://github.com/Stvad/achat/issues/116). "Tried" means a throwaway Synapse and Cloudflare's local runtime on one machine, nothing on matrix.org or at Cloudflare. The rest is read or reasoned.

> **Since then:** the owner chose point 2 on the same day. Only the passkey merges, and they can approve while the checks still run. So what's below about a forged ✅ no longer holds. Whether the owner's plain requests may merge by themselves is still open: with that on, a forged request could go live ([decision 8](0008-deploying.md)).

## In short

The strongest reason to encrypt: with a forged ✅, matrix.org could change achat, and achat can read everybody's encrypted chats. So this one open room weakens all the others. But encryption alone doesn't end that, because what a reaction says, and to what, [has to stay readable](https://spec.matrix.org/latest/client-server-api/#forming-relationships-between-events) for the server. The passkey ([decision 15](0015-merging-with-a-passkey.md)) can't be forged, needs no encryption, and is there. So:

1. **Don't encrypt now.** Tell people to write here as they would in a public issue, without screenshots of other chats.
2. **Let only the passkey merge.** A small change. It costs a link and a fingerprint each time, and nobody could approve while the checks still run. Friends who are admins couldn't approve, unless they get passkeys with fewer rights, which is more to build. And the owner's plain requests must never merge by themselves, which decision 8 allows for later.
3. **Look again** when we choose a homeserver ([55](https://github.com/Stvad/achat/issues/55)), when requests get private, or when `@Claude` in other chats is built ([36](https://github.com/Stvad/achat/issues/36)).

## What stays without encryption

| matrix.org, or whoever breaks in there, could | For example | Does encryption end it? |
|---|---|---|
| Read everything here | A friend reports a bug with a screenshot, and somebody else's message is in it | Yes. Our Worker could still read it all, Anthropic gets what's meant for Claude, and the change it leads to is public |
| Forge a ✅ | A change to how messages look goes live, and nobody approved it | Only if approving becomes an encrypted message that itself names the change. **The passkey ends it too** |
| Forge a request, or words in a thread | "Also change …" in your name. You take the result for what you asked | Mostly, if Claude knows each person's keys and refuses what isn't encrypted. A real message could still be put into another thread |
| Offer other code as the room's extension | You turn on a "new version", and it reads your chats | Yes |
| Speak as Claude | "It's live", when it isn't | Yes, once people have verified Claude |
| Hold messages back, see who writes when, or [add somebody to the room](https://matrix.org/blog/2022/09/28/upgrade-now-to-address-encryption-vulns-in-matrix-sdks-and-clients/) | A "stop" that never arrives | No. Whoever is added may get the keys, too |

The owner's invitation lets a friend ask ([decision 14](0014-workshop-invitations.md)), and invitations are never encrypted. So Claude would also need people's keys, confirmed from the Mac.

## Where the keys could live

| | A. In our Worker | B. In the asker's achat | C. A small machine, always on |
|---|---|---|---|
| **How** | Claude's account gets a device with keys, in one Durable Object. A push wakes it, and it fetches new keys | Claude has no keys. Your app hands over what's addressed to it ([decision 7](0007-changing-achat-by-asking.md)) | An ordinary Matrix bot decrypts and calls our Worker |
| **If keys are lost** | It can't read what came before, and Claude's identity changes for everyone (tried). An encrypted backup at the homeserver should avoid most of that (not tried) | None to lose | As in A |
| **Missed messages** | Pushes are repeated for 24 hours, and keys wait at the server (tried for seconds). If a key comes late, the hourly check has to look again | Nothing comes from Element, and a "wait" may not be handed over | It catches up after a pause, but somebody has to notice if it stops |
| **Per month** | $0 if the free plan is enough, otherwise [$5](https://developers.cloudflare.com/workers/platform/pricing/) | $0 | From about $2.35 at [Fly.io](https://fly.io/docs/about/pricing/). The owner's Mac is free, but sleeps |
| **Work** | Most to build, little to look after | Much to build | Least to build, but a server to update and watch |

**A is the one to build, if any:**

- **It fits and works** (tried). Our engine is one piece made for browsers, but the library in it that encrypts also [comes by itself](https://github.com/matrix-org/matrix-sdk-crypto-wasm): 5.5 MB with the trial, of [64 allowed](https://developers.cloudflare.com/workers/platform/limits/#worker-size). It read messages after a restart, and five that came while it was away.
- **The weak spot is storing the keys.** The library keeps them only in a browser's kind of database, which Workers don't have. The trial used a stand-in made for tests. For real use it needs a store of its own with random tests, one message at a time, and saving before sending. And an old copy must never be put back, because that breaks the encryption with others.
- **The free plan may not be enough.** It gives a Worker 10 ms of computing. Under Node, a message took 6 to 33, and starting about 55. For Durable Objects, [Cloudflare's page](https://developers.cloudflare.com/durable-objects/platform/limits/) says both 30 seconds and "the same limits as Workers". That has to be tried there first.
- **Every message wakes it** (tried), because the server can't look for `@Claude` any more. 100,000 calls a day are free. I don't know how much is written in the chat.

**B can't carry this chat.** Claude speaks here when nobody has the app open: steps, results, pull requests that nobody here asked for. Without keys, all that would be unencrypted. And the homeserver would vouch for who is asking, so it could still forge a request, unless each device gets a key of its own. That goes for decision 7's plan for other chats, too.

**A homeserver of our own** would keep matrix.org from both reading and forging, if everybody in the room has an account there. It's a machine to look after as well.

## What would change with A

- **Pictures** become encrypted files. The Worker passes them on with their key, and the session or the Mac decrypts. Claude encrypts its own.
- **Voice messages** work as before: they're transcribed on your device, and the Worker decides from the words whether they call Claude, once it has decrypted them.
- **Threads** work as before: the server still sees which one a message is in.
- **`pnpm chat:read`** stays the same. The Worker decrypts for it, so its key still opens everything that Claude can read.
- **Friends who join later** see earlier messages if the app that invites them passes on the keys. achat does. Which Element versions do, I haven't looked up.

## How the move would go

**The room that's there can be encrypted, but not back.** Old messages stay readable, for matrix.org too. The server takes an attempt to turn it off (tried), but [the library our engine is built on ignores it](https://github.com/matrix-org/matrix-rust-sdk/blob/main/crates/matrix-sdk-base/src/room/room_info.rs) (read in its current source). **Nobody should switch it on to see what happens:** today's Claude would stop hearing people, without a word. The server still calls our Worker (tried), which drops what it can't read (read in the code).

**So take a new room**, and keep the old one to go back to:

1. Try A at Cloudflare, with a test account and a test room.
2. Make the encrypted room. The owner invites Claude and each friend, and everybody compares keys with Claude once.
3. Let sessions finish, and merge or close every open pull request that Claude has posted. Threads don't come along, and Claude can't answer in the old ones from the new room. Then point it there. The room's extension is put in anew, and everyone turns it on again.
4. Going back takes step 3 the other way round. What was said in the new room stays there.
