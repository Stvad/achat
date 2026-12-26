# 8. Deploying an approved change

2026-12-25. **Proposed.** Nothing here is built.

## The problem

A ✅ merges a change. Someone then runs `pnpm deploy` on a computer. Friends would expect the ✅ to be enough, and the owner is often on a phone.

But the cloud session works on GitHub as the owner. It can push to `rust-engine`, merge, and change and start this repository's workflows, which can read its secrets. So neither of these is safe:

- deploying whenever `rust-engine` changes, including Cloudflare's own connection to GitHub
- keeping the key that deploys among this repository's secrets

Nor should the Worker hold that key: it takes calls from anyone, and it's part of what gets changed.

## Proposal

**For now, by hand.** Before deploying, look at what's going out, not only at the last change: `git log --first-parent` since the version shown in the app. Do this until some ten requests have gone through.

**Then, a second private repository, `achat-deploy`.** The sessions have no access to it. It holds the Cloudflare key and one workflow:

1. The Worker starts it after a merge, naming the ✅. Its GitHub token may start workflows there, and nothing else.
2. The workflow believes none of that. With a Matrix login of its own, it reads Claude's message and the ✅ from the room, and checks the person against its own list of admins.
3. It checks that everything on `rust-engine` since the last deploy came from approved changes. If not, it stops and says what else is there, and that takes a second ✅.
4. It builds and tests in a job without the key. A second job, which runs no code from achat, uploads the result.

A bug or a break-in in the Worker or in a session then can't deploy anything that no admin approved. What remains is matrix.org, which could forge a ✅ in an unencrypted room. So for changes that say "Look closely", deploying by hand may be right for good. Otherwise the approval has to come from the app, signed with a key on the owner's phone.

## Also worth doing

GitHub Pro has branch rules for private repositories. A rule alone doesn't stop the session, because it has the owner's rights. It needs a separate GitHub account or app for the Worker, and `rust-engine` closed to everyone else, which also changes how the owner's own sessions merge. So: only when friends join.

## Rejected

- **A second ✅ in GitHub before a deploy** (a protected environment): GitHub offers it for private repositories only on its Enterprise plan, and the session acts with the account that would approve.
- **The Worker deploys by itself** through Cloudflare's API: then every bug in it is a way to deploy.
