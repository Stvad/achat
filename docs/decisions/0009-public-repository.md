# 9. A public repository, and a locked main branch

2026-12-26. **Accepted** by the owner.

## Why public

Friends who use achat can read the code, have their own agents look at it, and send changes. The license entitles them to the source anyway. And GitHub offers rules for branches for free only on public repositories.

Before it went public, the whole history, all pull requests and some check logs were searched for keys, addresses, Matrix ids, names and places. That's now a standing rule: nothing private in commits, docs, tests or pull requests, because a deleted commit can still be read.

## How a change gets into main

The owner's approval gates the merge, and everything on `main` goes live. GitHub refuses anyone who isn't on a short list, the owner's account included, because cloud sessions act with that account. On the list:

- a deploy key on the owner's Mac, for what's approved there
- once it's set up, an app whose key only the Worker holds, for requests in the group chat ([decision 8](0008-deploying.md))

Tried on 2026-12-26 with the owner's account, admin rights included, and from a cloud session: GitHub refused every push and merge.

- **The list names deploy keys in general.** Any other deploy key that may write gets in too, so there must be only the one.
- **The owner's own login can change the rule**, and so can agents on the owner's Mac, which use it. They are trusted with that. A cloud session isn't able to: Anthropic's proxy stops it, and Claude's GitHub app is documented to only read these settings.

## Rejected

- **GitHub Pro**, which has the same rules for private repositories.
- **A second repository that checks approvals before each deploy.** It gates going live, not merging, and needs more keys.
