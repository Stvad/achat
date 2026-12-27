# 15. Merging with a passkey

2026-12-26. **Accepted** by the owner: a button that merges, on the phone and the Mac, which only their fingerprint, face or code can press. It's inside achat. At first a ✅ went on merging ordinary changes. Later that day the owner chose their fingerprint for everything that needs them.

A ✅ in the group chat can be forged by the homeserver, because the room isn't encrypted. So it merges nothing. A passkey can't be forged: the phone signs one change, after a look at the owner's face.

## How it works

- **The page** (`merge/page/`) shows a pull request: what it touches, what it says about itself, its files. All of that is from our database, where the last look at the pull request put it, because anyone can open the page.
- **What gets signed** names one action and what it's for: the commit, a fingerprint of what merging it changes, and one of its title and description. It comes from the server, counts once, and for five minutes. `merge/door.ts` does what was signed, whatever else the page says.
- **Then the Worker looks everything up again** (`seeIfSame` in `worker/claude/results.ts`): did the checks pass, does merging it still change exactly that. If not, it merges nothing and says why. Right before merging it asks once more whether `main` is still the same and whether the device may still merge. If the checks still run and the chat has asked about it, the approval is kept until they've passed ([decision 8](0008-deploying.md)).
- **Nothing is hidden from a reader on GitHub.** Its page of a pull request compares branches, which can leave out part of what a merge brings. So the Worker compares both, and doesn't merge it if that changes something that the page doesn't show. Bringing the branch up to date with `main` puts that right. The link goes to the commit that gets merged, and the page says so if there's another one since it was last read.
- **The chat says so**, and notifies the owner: when something was merged that was approved with the passkey, and when a device is added or removed. It's told before a device gets in.
- **No library.** Only one kind of key is taken, ES256, which Apple's, Google's and hardware keys have, and nobody has to prove who made the device. What's left is about a hundred lines (`merge/passkey.ts`), tested with answers recorded from Chromium.

## Devices

`pnpm merge:device` on the owner's Mac shows a link that lets in one device, once, within ten minutes, and a QR code of it, so that it needn't go through a chat to get to a phone. A device that's in can make such a link too. Removing one, on the page or with `--remove`, also takes back all links that weren't used. The Mac needs only its own login at Cloudflare, which could change everything here anyway. That's also the way back in when no device is left, from any computer with that login ([how](../asking-claude.md#merging-with-a-fingerprint)). Nothing in the chat can make such a link: neither Claude nor a session has a way to.

## Inside achat, but apart from the app

The page is at achat's address, below `/merge/`. The owner chose that over an address of its own, which would have kept achat's own code from ever asking for the passkey. A link in one of Claude's messages opens it in place of the app, and "back" leads to the conversation.

It isn't a screen of the app. The Worker sends it as it was written, with headers of its own (`merge/serve.ts`). None of the app's code runs beside it, and the service worker leaves it alone, so nothing kept on the device stands in for it.

**What that can't prevent:** a passkey belongs to the address, not to the page. So code that runs in achat, such as an extension of a room, can still try to get a fingerprint under some pretext, and have another change merged with it.

- achat's own page isn't allowed to ask for passkeys (`public/_headers`), and neither are frames in it. The page for merging can't be shown in a frame, or steered from a window that opened it. All of this is tried in `scripts/merge-test.mjs`.
- Nor may a window at another address of ours. Every answer of the Worker carries the same headers, whatever it is (`withHeaders` in `worker/index.ts`), and so does the code of extensions, which the service worker hands out. `scripts/push-test.mjs` tries windows and frames in Chromium, with the real Worker.
- An extension can also put a page into the cache that the app opens from without a network. The service worker (`public/sw.js`) gives whatever is there headers of its own, so it can't ask either, nor get hold of the page for merging. Reviewers had done both: a page that looked like the one for merging, address included, and one that could act in the real one.
- The page says when the change's code last changed. If another commit comes that looks the same, it also says so, but by a note on the device, which code in achat could change.
- What's left, seen in Chromium: such code can open an empty window at a tap, or one with a page that it has put together itself (`blob:`), and ask from there. The browser's question looks the same then. Neither can have the address of the page for merging. A file under `/assets/` that a browser has kept from before 26 December 2026, when these headers came, can also still be opened without them. That's from reading, not tried.
- So **a question for the fingerprint is only right on the page for merging**, right after pressing its button. The page says that, too.
- And the chat's message after each merge matters: it notifies the owner. If one comes that they didn't expect, they cancel the deploy, revert the change, and take out all devices with `pnpm merge:device --remove`.

## What it may merge

Whatever passed its checks, except how checks and deploys run (`.github/`): GitHub refuses that to our app. The owner agreed on 2026-12-26 to give the app that permission once the button has merged something. `whyNoButton` in `worker/claude/touched.ts` is the line to change then.

## What's left

- Whoever has the owner's unlocked phone and its code can merge. So can whoever uses the Mac's account.
- The page says which parts a change touches, not whether it's meant well.
- Whoever takes over Cloudflare, GitHub, or the sync of the owner's passkeys.
- Code that runs in achat, as described above.
