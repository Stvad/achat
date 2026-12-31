# 31. Photos get smaller before they're sent

2026-12-31. **Built.** Not tried on a real phone.

The owner asked for what videos have ([decision 27](0027-smaller-videos.md)): made smaller before they're sent, in fairly high quality unless somebody chooses otherwise, with sizes to choose from in Settings and before sending.

| Choice | Pixels, at most | Ten photos from phones, in the middle | Share of the original |
|---|---|---|---|
| High quality | 4096 × 3072, all that most phone cameras write | 1.4 MB | 37% |
| Smaller | 2048 × 1536 | 0.46 MB | 11% |
| Original | | 4.4 MB | |

- **How that was chosen.** Ten photos as they came from phones (8 to 16 million pixels, 1.9 to 23 MB) were made smaller in Chromium with five numbers of pixels and four JPEG qualities, compared with the original in numbers (SSIM), and four of them by eye in full size. At quality 0.8 with all pixels no difference could be seen there. With 7 million pixels a photo is a third smaller again, and fine things such as cloth and needles get soft when you zoom in. The owner wanted the better one.
- **The number of pixels counts, not the longer side,** or little would be left of a panorama.
- **Never larger, and as it is where little is gained:** up to 500 KB, or if it wouldn't get at least a fifth smaller. So a photo that achat made smaller stays the same when it's sent on: made again, it comes out equally large.
- **Screenshots and drawings (PNG) mostly stay.** With words on them, a JPEG isn't smaller. If it's less than half as large, there's a photo in it, and it becomes a JPEG of better quality (0.92). One with anything transparent stays.
- **GIF, WebP, AVIF, moving PNG and raw photos stay.** Cameras write JPEG and HEIC.
- **HEIC always becomes a JPEG,** as before, because Android and most browsers can't show it, and it may get larger. “Original” is one with as many pixels as in high quality, at JPEG quality 0.9. Its size isn't known before, so achat gives none.
- **It takes about half a second for each photo** in Chromium and one and a half in WebKit, on GitHub's machines.
- **Both sizes are made at once, when the photo is picked,** so that the list gives real sizes and choosing takes no time. The smaller one is made from the larger, which takes little on top. Send waits for them, in the dialog, unless the original is chosen. A size chosen for some goes along to a new room when the old one is closed, but not over a restart.
- **What a photo says:** only when and where it was taken. The place goes along into the smaller one, and is taken out as from any other file ([decision 6](0006-voice-and-media.md)), so there's still one place in the code that decides. A place that stands only in XMP, as after some editing, is lost, also where the chat keeps places.
- **Lost:** the brighter lights of HDR photos, and the short video in a motion photo. A JPEG sent as “Original” keeps both. The wide colours of iPhones stay in Chromium. WebKit on Linux can't even read them, and Safari wasn't tried.
- **What can go wrong never holds back a photo.** If the browser can't read or draw it, or takes over 20 seconds, it goes as it is. Safari draws nothing, without a word, when it has no memory left for that. So a few pixels of each are compared with the original's. If achat closes twice while it makes one, it doesn't try a third time by itself: the photo may be what ends achat.

**How:** the browser's own decoder, a canvas and its JPEG encoder (`src/chat/smallerPhotos.ts`), as for HEIC before, all on the page itself and not in a worker. No package was needed. It's in the chat and not in the feature, because that's where places in files are.

**Rejected, without trying them:** WebP and AVIF, which are smaller for the same look, but Safari can't write them, and what people save should open everywhere. An encoder of our own (MozJPEG or AVIF as wasm) would be a package more, and slower than the browser's.
