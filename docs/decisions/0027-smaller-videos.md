# 27. Videos get smaller before they're sent

2026-12-29. **Built.** Tried in Chromium and WebKit on a Mac. The way it's done was tried on an Android phone and an iPad before ([764](https://github.com/Stvad/achat/issues/764)), the feature itself not yet.

Phones write 10 to 70 MB for ten seconds, and the server takes 100. So achat makes videos smaller on the device.

**The owner chose:** 1080p by default, other sizes to choose from in Settings and before sending, the original for whoever wants it and if the server takes it, and an offer to make it smaller if it's too large. "It's cheap to experiment with things when we have settings."

| Choice | Bits for the picture | A minute |
|---|---|---|
| 1080p | 5 Mbit/s | about 40 MB |
| 720p, which came out like WhatsApp's HD | 2.5 Mbit/s | about 20 MB |
| Original | | |

- **Never larger, more pictures or more bits than there were,** and at most 30 pictures a second. What wouldn't get at least a fifth smaller goes as it is.
- **A long one gets fewer bits, so that it fits.** Below 2 Mbit/s, 1080p becomes 720p, and below 1 Mbit/s 480p. That's after about six and eleven minutes. After about 25 there's no size that fits. These limits are reasoned, not tried.
- **It begins when the video is picked,** so that it's often done before the caption is written. After Send, a long one goes on out of the way, with a line above the text box. What's written meanwhile goes out first. The alternative was to begin only with Send, which saves work for what's taken out again but has people wait.
- **What can go wrong never holds back a video.** If the device can't do it, the original goes, as before. Only if that's too large is there an error. It counts as failed after two tries in a row, or when nothing moves for 30 seconds.
- **Safari takes the decoder away when another tab is in front.** achat waits until it's looked at again and begins anew. That doesn't count as a failure. Tried with a stand-in, not yet on an iPad.
- **The original stays on the device until it's sent,** as any file does ([decision 12](0012-keeping-what-isnt-sent.md)). If achat closes, it begins again at the next start, but not a third time by itself: the video may be what ends achat.
- **The place goes along into the smaller video, and is taken out as from any other file** ([decision 6](0006-voice-and-media.md)). So there's one place in the code that decides. Nothing else that the camera wrote goes along, except the date.
- **MP4 and MOV only.** Phones write nothing else, and each more kind makes the library larger.

**How:** [Mediabunny](https://github.com/Vanilagy/mediabunny) takes the file apart and puts it together, in a worker that loads only for a video and may reach no address (`src/features/media/smaller`). The browser's own decoder and encoder do the rest, mostly with the phone's video chip. The encoder scales the pictures: over a canvas, as the library does it, takes up to 17 times as long in WebKit. Sound stays as it is, unless it isn't AAC.

**Rejected:** ffmpeg as wasm (about 12 MB, and it can't use the video chip), mp4box.js (its users write all workarounds for browsers themselves), and playing the video while recording it (takes as long as the video).

**In Safari** achat uses the simplest kind of H.264, because better ones hang in version 27.0 and it doesn't say which one it is. The same size looks a little worse there.
