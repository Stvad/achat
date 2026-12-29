# 27. Videos get smaller before they're sent

2026-12-29. **Built.** Tried in Chromium and WebKit on a Mac. The way it's done was tried on an Android phone and an iPad before ([764](https://github.com/Stvad/achat/issues/764)), the feature itself not yet.

Phones write 10 to 70 MB for ten seconds, and the server takes 100. So achat makes videos smaller on the device.

**The owner chose:** 720p by default, 1080p and the original to choose from in Settings and before sending, and an offer to make a video smaller if it's too large for the server. The default was to be 1080p, until it was measured that matrix.org takes files at about 3.5 Mbit/s, from a phone and a Mac alike: that's three quarters of a minute for each 20 MB. It's one line (`DEFAULT_SIZE` in `src/features/media/smaller/plan.ts`), and counts for everybody who hasn't chosen in Settings.

| Choice | Bits for the picture | A minute |
|---|---|---|
| 720p, which came out like WhatsApp's HD | 2.5 Mbit/s | about 20 MB |
| 1080p | 5 Mbit/s | about 40 MB |
| Original | | |

- **Never larger, more pictures or more bits than there were,** and at most 30 pictures a second. What wouldn't get at least a fifth smaller goes as it is.
- **A long one gets fewer bits, so that it fits.** Below 2 Mbit/s, 1080p becomes 720p, and below 1 Mbit/s 480p. That's after about six and eleven minutes. After about 25 there's no size that fits. These limits are reasoned, not tried. 480p is only a line in a table (`STEPS`), and without it a video of twelve minutes would be refused.
- **It begins when the video is picked,** so that it's often done before the caption is written. After Send, a long one goes on out of the way, with a line above the text box. What's written meanwhile goes out first. Other files picked meanwhile have to wait for it ([776](https://github.com/Stvad/achat/issues/776)). The alternative was to begin only with Send, which saves work for what's taken out again but has people wait.
- **What can go wrong never holds back a video.** If the device can't do it, the original goes, as before. Only if that's too large is there an error. It counts as failed after two tries in a row, the second without the video chip, or when nothing moves for 15 seconds.
- **Only a whole one goes out.** It has to be as long as the original, and to have sound if that had some. Otherwise it counts as failed.
- **Safari does nothing in the background.** On an iPad (Safari 27.3.1), with another app in front, it broke the work off with an error, let it stand still without a word, or threw the whole page out. So in Safari the work ends as soon as achat isn't in front, and begins anew when it is again. Other browsers go on. An interruption doesn't count as a failure.
- **Sometimes Safari's decoders and encoders are dead after that,** for every page, until Safari is closed completely ([775](https://github.com/Stvad/achat/issues/775)). A page can't bring them back. achat asks first and notices within three seconds, says what helps, and lets the original go. That can happen only to who leaves while it works: about 16 seconds for a video of three and a half minutes on that iPad.
- **The size is one quiet line under the video,** with a list behind it that comes up like achat's others. The owner found three buttons too prominent for something that most people never change.
- **The original stays on the device until it's sent,** as any file does ([decision 12](0012-keeping-what-isnt-sent.md)). If achat closes, it begins again at the next start, but not a third time by itself: the video may be what ends achat.
- **The place goes along into the smaller video, and is taken out as from any other file** ([decision 6](0006-voice-and-media.md)). So there's one place in the code that decides. Nothing else that the camera wrote goes along, except the date.
- **MP4 and MOV only.** Phones write nothing else, and each more kind makes the library larger.

**How:** [Mediabunny](https://github.com/Vanilagy/mediabunny) takes the file apart and puts it together, in a worker that loads only once somebody picks a video, from achat's own address, and may itself reach none (`src/features/media/smaller`). That's 110 KB compressed. It runs no other package's code, and its version is fixed. The browser's own decoder and encoder do the rest, mostly with the phone's video chip. The encoder scales the pictures: over a canvas, as the library does it, takes up to 17 times as long in WebKit. Sound stays as it is, unless it isn't AAC.

**Rejected:** ffmpeg as wasm (about 12 MB, and it can't use the video chip), mp4box.js (its users write all workarounds for browsers themselves), and playing the video while recording it (takes as long as the video).

**In Safari** achat uses the simplest kind of H.264, because better ones hang in version 27.0 and it doesn't say which one it is. The same size looks a little worse there.
