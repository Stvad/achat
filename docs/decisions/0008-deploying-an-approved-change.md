# 8. Deploying an approved change

2026-12-25. **Accepted** by the owner: a ✅ in the group chat also puts the change live. Built and tested locally, not set up yet: [what it needs](../asking-claude.md#putting-changes-live).

## The problem

The cloud session works on GitHub as the owner. It can push to `main`, merge, and change and start this repository's workflows, which can read its secrets. So neither of these is safe:

- deploying whenever `main` changes, including Cloudflare's own connection to GitHub
- keeping the key that deploys among this repository's secrets

Nor should the Worker hold that key: it takes calls from anyone, and it's part of what gets changed.

## Choice

A second private repository, `achat-deploy`, which the sessions have no access to. It holds the Cloudflare key and one job. `deploy/` here is a copy to set it up from. After a merge the Worker starts the job, and that's all it does. The job finds out the rest:

1. **It reads the ✅s from the chat** with a Matrix login of its own, and checks them against its own list of admins.
2. **It goes through everything new on `main`** since the version that's live. Each step has to be exactly what merging an approved commit gives, on top of what that commit was compared with when it was described. It redoes the merge to see that, because anyone who can push can make a commit that only looks like one, or move the main branch to hide something.
3. **If there's more**, such as something merged by hand, it lists that in the chat and waits for a ✅ on the list.
4. **It tests and builds** on a machine without the Cloudflare key, and uploads from another one that runs none of achat's code.

Deploying by hand is the same two steps, `pnpm release` and `deploy/upload.mjs`, so that nothing can be forgotten in one of them. A test fails if they differ. The speech model (405 MB) doesn't pass between the machines, because GitHub's free plan has 500 MB for all stored files. The build only lists its files with their hashes, and the uploading machine gets them from the live app, or from where they come from.

It leaves these to a deploy by hand: changes to the database (`worker/migrations`), to `wrangler.jsonc`, which says how achat runs on Cloudflare, and to `deploy/` itself, of which `achat-deploy` has only a copy.

Names of commits and files are chosen by whoever pushes, and GitHub's runner obeys commands it finds in a log. So the scripts log no such text, the workflow turns those commands off, and the build goes on only with something that looks like a commit. The one key the build needs, for downloading the engine, is used before any of achat's code runs.

## What remains

- matrix.org could forge a ✅, because the room isn't encrypted. If that's ever too much trust, the approval has to come from the app, signed with a key on the owner's phone.
- The Worker writes with Claude's account, and so does the job. If somebody took the Worker over, they could show the admin something else than what the ✅ covers. The job takes only plain messages that weren't edited, and compares the text of its own question, but a message could be edited and the edit deleted again. A separate account for the job would close this for the question, not for the results.
- A ✅ is worth as much as the look that came before it.

## Rejected

- **A second ✅ in GitHub before a deploy** (a protected environment): GitHub offers it for private repositories only on its Enterprise plan, and the session acts with the account that would approve.
- **The Worker deploys by itself** through Cloudflare's API: then every bug in it is a way to deploy.
- **Branch rules** (GitHub Pro): a rule alone doesn't stop the session, because it has the owner's rights.
