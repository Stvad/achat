# 34. The engine is uploaded compressed

2027-01-01. **Built**, not live yet: that waits for the owner.

Cloudflare takes no file over 25 MiB (26,214,400 bytes), whatever the plan. The engine had 24,970,683 bytes on 26 December 2026 and 25,201,589 on 1 January, and the next one has 25,497,978. Every day brings what's new from Sable ([decision 23](0023-the-engine-every-day.md)), so there were one or two weeks left.

## What happens

- **The build compresses it with Brotli** and leaves only that: `sable_wasm_bg-….wasm.br`, 7,061,576 bytes (`packEngine` in `vite.config.ts`, `scripts/packed.mjs`).
- **The Worker answers the usual address with it** and says `Content-Encoding: br` (`worker/packed.ts`). The browser unpacks it while it comes in. Pages and service workers, also those of earlier versions, get the same bytes under the same address as before. So nothing about them had to change, and a device that has this engine doesn't load it again.
- **Every build looks at the size of each file** (`scripts/sizes.mjs`). Over 25 MiB it fails, and from 20 MiB on it warns, on GitHub as a note on the run.
- **After an upload, the engine is loaded from the live address and compared with what was built** (`findMissing` in `scripts/upload.mjs`), because only Cloudflare itself shows what it does with it. If that fails, the deploy does, but the new version is live by then: revert it.

At this size there's room until the engine has about 90 MB, if what's added compresses as well.

## What was compared

| | Bytes to upload | |
|---|---|---|
| As it was | 25,201,589 | devices load 8,669,985 (Brotli) or 8,493,573 (zstd), which Cloudflare makes of it |
| `wasm-opt -Oz` on the finished file | 23,016,334 | a few weeks' room, maybe slower (not measured), and it takes a new engine. `-Os` saves nothing. There are no names or debug data left to take out |
| **Brotli 9** | **7,061,576** | 3 seconds for each build |
| Brotli 11 | 6,195,585 | almost a minute for each build and deploy. It's one number in `scripts/packed.mjs` |
| gzip, unpacked by our own code | 9,175,153 | the service worker would have to do it, and devices would load more than now. Chromium can't unpack Brotli that way |
| Several parts, put together by our own code | | the same, and a download that breaks off has more ways to go wrong |
| R2, Cloudflare's store for large files | | not tried: another service, and nothing that this doesn't have |

Only setting the header in `public/_headers` doesn't work: Cloudflare [compresses it once more](https://github.com/cloudflare/workers-sdk/issues/17879). The Worker can say that it's done already (`encodeBody: 'manual'`). That gets lost when somebody makes a new response of this one, and then nothing starts. `pnpm test:push` has the real Worker send it and compares what comes out.

## What was tried

On a Mac, in Playwright's Chromium 156 and WebKit 27.2, with the engine of 1 January:

- **The download is a sixth smaller.** On a first visit the engine is loaded as often as before.
- **A first start at 20 Mbit/s took 3.4 seconds instead of 4.6 in Chromium**, and 4.6 instead of 4.9 in WebKit, in the middle of three. Other work on that computer made the numbers jump.
- **Later starts are as fast as before**, in turns with the old way: 131 ms against 130 in Chromium (15 starts each) and 591 against 593 in WebKit (20 each), until the sign-in page is there. What the service worker keeps is the same as before.
- **From the version before to this one, back, and on again**, each with another engine and with one login (`pnpm test:stored-login`): all messages and keys stay, and both can write. With the same engine in both, nothing is loaded again.
- **Downloads that end halfway**, with an error or without: nothing of them is kept, and the next start loads it anew.

Not tried: a real phone, and our own Worker at Cloudflare. Two public sites do the same there. For browsers, what they uploaded arrives unchanged, and who can't read Brotli gets it unpacked.

## What to know

- **Going back to a version from before this** works only while the engine is under 25 MiB as it is. After that, an engine that's small enough has to come back with it.
- **Each download of the engine is a request to the Worker**, of which the free plan has 100,000 a day.
- **When the warning comes**, Brotli 11 is the first thing to try, and then `-Oz`.
