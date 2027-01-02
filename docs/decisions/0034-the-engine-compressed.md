# 34. The engine is uploaded compressed

2027-01-01. **Approved by the owner** on 2027-01-01.

Cloudflare takes no file over 25 MiB (26,214,400 bytes), whatever the plan. The engine had 24,970,683 bytes on 26 December 2026 and 25,201,589 on 1 January, and the next one has 25,497,978. Every day brings what's new from Sable ([decision 23](0023-the-engine-every-day.md)), so there were one or two weeks left.

## What happens

- **The build compresses it with Brotli** and leaves only that: `sable_wasm_bg-….wasm.br`, 7,061,576 bytes (`packEngine` in `vite.config.ts`, `scripts/packed.mjs`).
- **The Worker answers the usual address with it** and says `Content-Encoding: br` (`worker/packed.ts`). The browser unpacks it while it comes in. Pages and service workers, also those of earlier versions, get the same bytes under the same address as before. So nothing about them had to change, and a device that has this engine doesn't load it again.
- **Every build looks at the size of each file** (`scripts/sizes.mjs`). Over 25 MiB it fails, and from 20 MiB on it warns. GitHub shows that with the run, which passes all the same, so somebody has to look.
- **After an upload, the engine is loaded from the live address and compared with what was built** (`findMissing` in `scripts/upload.mjs`), because only Cloudflare itself shows what it does with it. If that fails, the deploy does, but the new version is live by then: revert it.

At this size there's room until the engine has about 90 MB, if what's added compresses as well.

## What was compared

| | Bytes to upload | |
|---|---|---|
| As it was | 25,201,589 | devices load 8,669,985 (Brotli) or 8,493,573 (zstd), which Cloudflare makes of it |
| `wasm-opt -Oz` on the finished file | 23,016,334 | a few weeks' room, maybe slower (not measured), and it takes a new engine. It doesn't help beside Brotli: compressed it has 7,152,987 bytes, more than now. `-Os` saves nothing. There are no names or debug data left to take out |
| **Brotli 9** | **7,061,576** | 3 seconds for each build |
| Brotli 11 | 6,195,585 | almost a minute for each build and deploy. It's one number in `scripts/packed.mjs` |
| gzip, unpacked by our own code | 9,175,153 | the service worker would have to do it, and devices would load more than now. Chromium can't unpack Brotli that way |
| Several parts, put together by our own code | | the same, and a download that breaks off has more ways to go wrong |
| R2, Cloudflare's store for large files | | not tried: another service, and nothing that this doesn't have |

Only setting the header in `public/_headers` doesn't work: Cloudflare [compresses it once more](https://github.com/cloudflare/workers-sdk/issues/17879). The Worker can say that it's done already (`encodeBody: 'manual'`). That gets lost when somebody makes a new response of this one, and then nothing starts. `pnpm test:push` has the real Worker send it and compares what comes out. That asks for Brotli alone: for what browsers ask, `wrangler dev` makes gzip of it, which Cloudflare doesn't.

## What was tried

On a Mac, in Playwright's Chromium 156 and WebKit 27.2, with the engine of 1 January:

- **The download is a sixth smaller**, compared with zstd, which most browsers get today. On a first visit the engine is loaded as often as before: once in Chromium, and twice in WebKit ([1171](https://github.com/Stvad/achat/issues/1171)).
- **A first start at 20 Mbit/s took 3.4 seconds instead of 3.9 in Chromium**, in the middle of seven each, and all of that is the download. In WebKit it was 4.6 instead of 4.9 in the middle of three, which jumped too much to say more than that it isn't slower.
- **Later starts are as fast as before**, in turns with the old way: 131 ms against 130 in Chromium (15 starts each) and 591 against 593 in WebKit (20 each), until the sign-in page is there. What the service worker keeps is the same as before.
- **From the version before to this one, back, and on again**, each with another engine and with one login (`pnpm test:stored-login`): all messages and keys stay, and both can write. With the same engine in both, nothing is loaded again.
- **Downloads that end halfway**, with an error or without: nothing of them is kept, and the next start loads it anew.
- **The browser's own cache** may have the engine from before under the same address. Between the old way and the new one, in both directions, each browser got the right bytes.

Not tried: a real phone, and our own Worker at Cloudflare. [Others do the same there](https://github.com/Hum2a/postmark-valley/blob/main/deploy/worker.js). From two such sites, one of them at workers.dev, browsers get exactly what was uploaded, and who can't read Brotli gets it unpacked. It goes live without a trial at Cloudflare before, because that risks little as long as the engine stays the same: devices have it and don't load it again, so only a first visit could fail until it's reverted. Instead, the deploy compares the engine that comes with the one that was built, and right after it the lead session looks at the live address with Brotli, gzip, zstd and none of them, and whether its ETag is a new one. How much memory a start takes wasn't measured either.

## What to know

- **Going back to a version from before this** works only while the engine is under 25 MiB as it is. After that, an engine that's small enough has to come back with it.
- **Each download of the engine is a request to the Worker**, of which the free plan has 100,000 a day. Before, files came without it. When the Worker can't answer, because of that limit or an error, a device that has achat goes on with the version it has, keeps nothing of the answer, and takes the new one at the first start after the Worker answers again. Tried with 429, 500 and a page instead of the engine. What doesn't work until then: a first visit, and a device whose engine may not open any more. achat says there that the engine didn't start.
- **Nothing in achat goes by the length that the server names.** How far a download is, and which of two has more in it, is counted in unpacked bytes, as before. What's kept is unpacked too, so it takes as much room as before (`/no-room`, `hasMadeRoom` in `public/sw.js`).
- **Only the engine goes through there.** The address has to be exactly `/assets/sable_wasm_bg-….wasm`, with only letters, digits, `-` and `_` in the middle, so it can't lead to another file.
- **When the warning comes**, Brotli 11 is the first thing to try: an eighth smaller. After that it takes several parts, or R2.
