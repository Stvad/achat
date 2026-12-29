# Smaller videos: a test page

A person opens this page on their phone, picks a video, and sees how well the browser makes it smaller: size, time, formats, and the result beside the original ([issue 764](https://github.com/Stvad/achat/issues/764)). It's for measuring and isn't part of achat: it has its own packages, and nothing in achat uses it. Once the question is answered, the folder can go.

- `src/shrink.ts` and `src/quick.ts` do the work, in a worker, with [Mediabunny](https://mediabunny.dev). The **careful way** leaves everything to the library, which scales the pictures on a canvas in steps. In the **quick way** the encoder scales them, which is many times faster in Safari. HDR goes over a canvas there too, because it has to become ordinary colours. In Chrome on Android, Mediabunny copies every picture over a canvas in both ways, to get around a mistake in Chrome, so there the quick way isn't as quick as it could be.
- `src/plan.ts` has the steps to choose from, and gives long videos fewer bits, so that they fit the server's 100 MiB.
- The page can't send anything: its policy (`public/_headers`) forbids every connection. What it copies has no name of a file and no place, only whether there was one.

Here, in this folder:

```
pnpm install --ignore-workspace
pnpm test && pnpm typecheck && pnpm build
node check/videos.mjs <folder>              # makes test videos, 1.2 GB with the one of ten minutes (macOS, ffmpeg, Xcode)
node check/check.mjs <folder> webkit        # or chromium; --way library, --step 1080-high; the one of ten minutes only by name
```

`check.mjs` compares each result with its original: every picture has its number in it, and every second begins with a beep, so it sees whether something is missing, turned, or out of time, and that no place is left.

Live: `pnpm build && ../../node_modules/.bin/wrangler deploy`, and away again: `../../node_modules/.bin/wrangler delete`.
