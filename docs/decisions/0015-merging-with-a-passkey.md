# 15. Merging with a passkey

2026-12-26. **Accepted** by the owner: a button that merges, on the phone and the Mac, which only their fingerprint, face or code can press. At first a ✅ went on merging ordinary changes, and the button was at achat's own address. Later that day the owner chose their fingerprint for everything that needs them, and an address of its own for the button.

A ✅ in the group chat can be forged by the homeserver, because the room isn't encrypted. So it merges nothing. A passkey can't be forged: the phone signs one change, after a look at the owner's face.

## How it works

- **The page** (`merge/page/`) shows a pull request: what it touches, what it says about itself, its files. All of that is from our database, where the last look at the pull request put it, because anyone can open the page. Once it's merged, the page still shows all of that and says so, without the button. If another commit or description was merged than the last look saw, it says only that it's merged. The files are those of the last look, so they can differ if it was merged elsewhere right after `main` had moved.
- **The button waits until the change can be seen.** Its number, title and sensitive parts stand right at the button, a long title cut after three lines, and of the parts only their number if the names don't fit. It works once all of that has been in view for a second, in the window that's in use. A tap before that brings it into view. If a window is too small for that, the page says so and shows no button.
- **What gets signed** names one action and what it's for: the commit, a fingerprint of what merging it changes, and one of its title and description. It comes from the server, counts once, and for five minutes. `merge/door.ts` does what was signed, whatever else the page says.
- **Then the Worker looks everything up again** (`seeIfSame` in `worker/claude/results.ts`): did the checks pass, does merging it still change exactly that. If not, it merges nothing and says why. Right before merging it asks once more whether `main` is still the same and whether the device may still merge. If the checks still run and the chat has asked about it, the approval is kept until they've passed ([decision 8](0008-deploying.md)).
- **It goes on without the page**, since 2026-12-28 ([below](#it-goes-on-without-the-page)).
- **Nothing is hidden from a reader on GitHub.** Its page of a pull request compares branches, which can leave out part of what a merge brings. So the Worker compares both, and doesn't merge it if that changes something that the page doesn't show, or shows between other lines. Bringing the branch up to date with `main` puts that right. The link goes to the commit that gets merged, and the page says so if there's another one since it was last read.
- **The chat shows it.** What was merged with the passkey gets Claude's 🔀 on the first message of its thread, like any other merge, and the message about the change then says on which device it was approved. Neither notifies anybody. Several calls can change that message at once, so Claude looks at it once more when the change is live, and puts it right if the device isn't in it. Only if one of the two messages was deleted, Claude says it in a message to the owner. Until 2026-12-28 the owner got a message for each. The price is that they notice less easily if somebody else has approved with their device, and they knew that when they decided: "currently everything requires approval and so no differentiation here, I think just emoji is fine tbh". What still notifies is 🚀 when the change is live, for whoever asked for it ([decision 24](0024-reactions-that-notify.md)).
- **The chat says when a device is added or removed**, in a message that notifies the owner, and before the device gets in. If they see one there that they didn't expect, or a merge, they cancel the deploy, revert the change, and take out all devices with `pnpm merge:device --remove`.
- **No library.** Only one kind of key is taken, ES256, which Apple's, Google's and hardware keys have, and nobody has to prove who made the device. What's left is about a hundred lines (`merge/passkey.ts`), tested with answers recorded from Chromium.

## It goes on without the page

The owner closed the page right after the fingerprint, and the merge seemed to stop. It could: all of it happened while the page waited for its answer, and Cloudflare may stop that when nobody waits any more.

- **The approval is noted first** (`merge/orders.ts`), in the same step as that its signature is used. Then the page gets its answer, says that it can be closed, and asks each second how it goes on. The same call goes on merging, for which Cloudflare gives it half a minute.
- **The look of every minute goes on with what was cut off**, for five minutes from when the approval came. Each try looks everything up again, and only one at a time has an approval. The last question before merging is whether it still has it, and whether the device is still in.
- **A later try merges nothing if somebody may have objected.** Merging at once leaves no time for a no, but a minute does. So it stops if something was written in the thread since, if the message that asked was taken back or replaced, or if nobody noted how the chat was. The homeserver can stop a later try by that, but not the first.
- **If nothing was merged, the chat says why**, to the owner, once, in the thread about it. Not if they've just read it on the page, have approved it again, or it's merged by then. If the chat doesn't take it, it's tried again for a day. If it can't be approved again by then, the owner hears later when it can. If it was merged, the chat shows no more than before.
- **While its checks run, it's kept as before.** That ends the note in the same step. Otherwise a note that was left could bring back an approval that the chat has taken back meanwhile.
- **That a device was removed is noted the same way**, so the chat hears of it also if it didn't answer right then. That's tried for as long as it takes, and before anything else, because it's how the owner notices that it wasn't them.

Not chosen: keeping every approval where those that wait for their checks are (`claude_signed`). Those belong to a message that has asked early, which most pull requests never get.

## Devices

`pnpm merge:device` on the owner's Mac shows a link that lets in one device, once, within ten minutes, and a QR code of it, so that it needn't go through a chat to get to a phone. A device that's in can make such a link too. Removing one, on the page or with `--remove`, also takes back all links that weren't used. The Mac needs only its own login at Cloudflare, which could change everything here anyway. That's also the way back in when no device is left, from any computer with that login ([how](../asking-claude.md#merging-with-a-fingerprint)). Nothing in the chat can make such a link: neither Claude nor a session has a way to.

## At an address of its own

A passkey belongs to an address, and any page at that address may ask for it. So the page for merging has one where nothing else is: `achat-merge.vlad-ccc.workers.dev`.

At first it was at achat's address, below `/merge/`, because the owner wanted the button inside achat. The price was that code running in achat, such as an extension of a room, could open an empty window or one that it had put together itself, and ask for the passkey from there. No header of ours prevents that. On 2026-12-26 the owner agreed to move it: "I thought it would be like an actual button that does the merge inside the chat, but right now, it is, practically speaking, a separate page already. So, moving it is fine, probably. Let's give it a try anyway."

- **What's there is a second Worker** of a few lines (`merge/host.ts`). It has no key and no database, and passes everything on to achat's Worker over a connection inside Cloudflare. The page, its rules and all keys are still there (`merge/serve.ts`, `merge/door.ts`).
- **It asks only for what's below `/merge/`,** and achat's Worker answers that only for the page's own address. So none of achat's files is at that address, and the page isn't at achat's.
- **The browser keeps the passkey from everything else.** From achat's page, from an empty window, from one with a page that it put together, and from frames, asking for it fails, and so does calling the page's server. `scripts/merge-test.mjs` tries that in Chromium.
- **Nothing that achat's own address answers may ask for a passkey**: neither its files (`public/_headers`), nor any other answer (`withHeaders` in `worker/index.ts`), nor what the service worker hands out. An empty window can still ask, but only for one that's worthless here.
- **Passkeys are bound to the whole name.** Both addresses end in `vlad-ccc.workers.dev`, and a browser lets either ask for a passkey of that ending. One like that opens nothing here: `merge/passkey.ts` takes only those of the page's own name. A site can also publish a list of others that may use its passkeys (`/.well-known/webauthn`). There's none.
- **A link in one of Claude's messages opens the page on top of achat**, and closing it leads back to where the owner was.
- **It isn't put live by itself.** `merge/host.ts` hardly ever changes, and only the owner's Mac deploys it ([how](../asking-claude.md#merging-with-a-fingerprint)). The page itself goes live with achat.

What code in achat can still do is show a page that looks like this one, or open the real one. A fingerprint given to a copy signs nothing that counts here, and the real one shows the real change, and when its code last changed. It also says so if there's something new since it was last open on that device, but opening it is enough to use that up. Another window can lie on top of it and cover the title, and no page can notice that. So look at the whole window before confirming. **A question for the fingerprint is still only right on that page**, and the page says so.

## What it may merge

Whatever passed its checks, except what's in `.github/` beside the workflows, such as the steps that they share, and more files than GitHub lists. Those need the owner's Mac (`whyNoButton` in `worker/claude/touched.ts`).

**Workflows too, since 2026-12-27.** Those are the files that GitHub runs (`.github/workflows/`). The owner gave our app the permission for them, and said "go for it" to merging them with the button. What holds for them:

- **Only with the passkey**, whatever else may merge by itself one day. `sensitiveParts` makes any change in `.github/` wait, and `merge` in `worker/claude/github.ts` doesn't even try one without the owner's approval.
- **The Worker's everyday token leaves the permission out**, so that GitHub should refuse to merge such a pull request with it, whatever goes wrong here. (It can put a workflow on a branch of its own, to see what a merge changes. That worked before the app had the permission, too.) Only merging what the owner approved asks for a token that has it: for a change to a workflow, and when GitHub takes something else for one, because the main branch has changed a workflow since that branch began. Both open only this repository. That doesn't help against somebody who has taken over the Worker, because the app's key can ask for more.
- **The page says it twice**, at the top and in the box that has to be in view before the button works: that this changes what GitHub runs, which files, and that such a file can get at the secrets for deploying. Only if the names don't fit into the box is their number there instead.
- **"All checks passed" says less here.** A pull request is checked by the workflow that it brings, so one that changes `check.yml` can make itself pass. The page says that, too. Read such files on GitHub before merging.
- **It can't get at the key for deploying before it's merged.** That opens only for `main` ([decision 8](0008-deploying.md#how-main-goes-live)).
- **If GitHub refuses after all**, the page says which permission is missing.

## What's left

- Whoever has the owner's unlocked phone and its code can merge. So can whoever uses the Mac's account.
- The page says which parts a change touches, not whether it's meant well.
- Whoever takes over Cloudflare, GitHub, or the sync of the owner's passkeys.
