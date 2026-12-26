# 15. Merging with a passkey

2026-12-26. **Accepted** by the owner: a button that merges, on the phone and the Mac, which only their fingerprint, face or code can press. **Not in use yet:** where the page lives is still open, and nothing leads to it until then.

A ✅ in the group chat can be forged by the homeserver, because the room isn't encrypted. So it merges only some changes ([decision 8](0008-deploying.md)), and the rest needed the owner's Mac. A passkey can't be forged: the phone signs one change, after a look at the owner's face.

## How it works

- **The page** (`merge/page/`) shows a pull request: what it touches, what it says about itself, its files. All of that is from our database, where the last look at the pull request put it, because anyone can open the page.
- **What gets signed** names one action and what it's for: the commit, a fingerprint of what merging it changes, and one of its title and description. It comes from the server, counts once, and for five minutes. `merge/door.ts` does what was signed, whatever else the page says.
- **Then the Worker looks everything up again**, with the same code as for a ✅ (`seeIfSame` in `worker/claude/results.ts`): did the checks pass, does merging it still change exactly that. If not, it merges nothing and says why.
- **Nothing is hidden from a reader on GitHub.** Its page of a pull request compares branches, which can leave out part of what a merge brings. So the Worker compares both, and neither the button nor a ✅ merges it if that changes something that the page doesn't show. Bringing the branch up to date with `main` puts that right. The link goes to the commit that gets merged, and the page says so if there's another one since it was last read.
- **The chat says so**, and notifies the owner: when something was merged that was approved with the passkey, and when a device is added or removed. It's told before a device gets in.
- **No library.** Only one kind of key is taken, ES256, which Apple's, Google's and hardware keys have, and nobody has to prove who made the device. What's left is about a hundred lines (`merge/passkey.ts`), tested with answers recorded from Chromium.

## Devices

`pnpm merge:device` on the owner's Mac prints a link that lets in one device, once, within ten minutes. A device that's in can make such a link too. Removing one, on the page or with `--remove`, also takes back all links that weren't used. The Mac needs only its own login at Cloudflare, which could change everything here anyway.

Where the page lives is for the owner to decide. An address of its own would be safer: within achat, any code in achat's page could ask for the passkey with another change than it shows.

## What it may merge

Whatever passed its checks, except how checks and deploys run (`.github/`): GitHub refuses that to our app. The owner agreed on 2026-12-26 to give the app that permission once the button has merged something. `whyNoButton` in `worker/claude/touched.ts` is the line to change then. A ✅ is refused it by our own code already, whatever GitHub allows.

## What's left

- Whoever has the owner's unlocked phone and its code can merge. So can whoever uses the Mac's account.
- The page says which parts a change touches, not whether it's meant well.
- Whoever takes over Cloudflare, GitHub, or the sync of the owner's passkeys.
- As long as a ✅ can change the Worker, a forged one can still get around this: all of `worker/` and `shared/` runs beside the key to GitHub and the table of passkeys.
