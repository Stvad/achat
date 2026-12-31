# 6. Voice messages and media

2026-12-25. **Built.** Tried in Chromium, WebKit and Safari on a simulated iPhone (iOS 27.3), not on real phones.

## Changing the speed

What others do. "Source" means read in their code; the rest is from help pages and reviews, not from using the apps.

| App | Speeds | How | Next one plays by itself |
|---|---|---|---|
| WhatsApp | 1, 1.5, 2 | tap steps through | not found |
| Telegram | 0.5 to 2.5 | tap goes to the next step (source, iPhone), long press opens a slider | yes |
| Signal | 0.5, 1, 1.5, 2 (source, iPhone) | tap | yes, after a sound (source) |
| iMessage | 1, 1.25, 1.5, 2 | hold the play button, pick from a menu | not found |
| Element X | 0.5, 1, 1.5, 2 (source, Android) | tap | not found |
| Apple Podcasts, iOS 26 | 0.5 to 3 by 0.1 | tap a preset, or drag across them for a dial | |
| Pocket Casts | 0.5 to 3 by 0.1 | slider | |

Nothing reliable found about Beeper, or about the gestures in Overcast.

**Chosen:** one button that shows the speed. A tap goes to the next of 1, 1.5, 2 and 3. Dragging it sideways changes it by 0.1, from 0.5 to 3, with the value in large type above the finger. No messenger we looked at combines the two on one button; Apple Podcasts comes closest.

- Tenths, not quarters: that's what podcast players settled on, and it still takes only a short drag (8 px a step).
- Telegram's long press needs a second step and hides the slider. Here, long presses are already the message menu.
- The button sits left of the middle, so a thumb has room to go both ways in either person's messages.
- Moving up or down from it still scrolls. For keyboards and screen readers it's a real slider: arrow keys change it by 0.1, Enter goes to the next step.

One speed applies everywhere and is remembered.

## Going on to the next

After someone else's voice message, the next one from someone else plays, past text and past your own. It stops before a message with a trust warning, because the warning may be out of sight, unless the one just played had the same warning about the same person.

## What recordings are sent as

Ogg with Opus. Element X on the iPhone refuses any other type (`VoiceMessageMediaManager.swift`). Neither Chrome nor Safari can record that, but both record the same sound in WebM, so `src/features/voice/oggOpus.ts` moves it over without encoding again. An iPhone needs iOS 18.4 to record this way and, by most reports, to play Ogg at all.

Not chosen: MP4, which both can record but Element X wouldn't play, and shipping an encoder, as Sable does, which is more code for a second encoding.

## Where a photo was taken

Phones write the place into photos and videos. achat takes it out before sending, and each chat can be set to keep it (decided by the owner). The choice shows when sending something that has a place, not in a settings screen, because that's when it matters.

- The place is overwritten inside the file (`src/chat/placeInFile.ts`). Everything else stays: quality, date, orientation. Redrawing the photo would be simpler and lose all of them.
- Checked by reading the results with macOS, ffprobe and ExifTool, on made-up files and on the shortened camera files that ExifTool tests with. Covered: JPEG, PNG, HEIC, WebP, AVIF, TIFF, raw photos (DNG, NEF, CR2, ARW, CR3, RAF, ORF, RW2), a video inside a photo, and MP4 and MOV.
- A PNG is the exception to overwriting: converters compress what the camera said, so that part is written anew (`src/chat/pngText.ts`). ImageMagick also adds a part for each GPS value, in plain words. Those go.
- **When in doubt, achat asks.** The dialog says so, and nothing goes out until someone ticks “Send anyway” for exactly these files. `attachments.send` refuses them too, so no other way of sending can forget it. A chat that keeps places doesn't ask. It asks about:
  - pictures it can't read: Photoshop, JPEG XL, JPEG 2000, raw photos from Sigma and Minolta, any kind it doesn't know, or data that makes no sense
  - videos with a track of its own for the place, as action cameras, dashcams, drones and some iPhones write, or with subtitles or chapters, because some drones write it as text
  - what some dashcams write between the pictures, and Insta360 at the end of a file
  - a value named after the place that says something else than coordinates
  - videos it can't look through, such as AVI, WMV, or what camcorders write (MTS)
- WebM is what browsers record the screen in, and neither it nor MKV is what cameras write, so achat asks only if one mentions a place or has compressed subtitles. Programs that make one from a phone's video copy the place into it in plain words (tried with ffmpeg). The same goes for the chapters of a sound (M4A).
- **All of an MP4 or MOV is searched, the pictures and sound too**, in pieces of 4 MB. Programs that save while they record leave the beginning of the file among them (tried with macOS). A quick look at the bytes comes first (`src/chat/placeMarks.ts`), because searching everything as text takes several times as long. 500 MB took 1.6 seconds on a fast computer, and 3.2 if there was a place, because then it's looked through again. With a processor slowed down to a sixth, it took 9 and 18. Not tried on a phone.
- **A file is looked through once**, when it's picked, and the result is kept as long as the file. Whether the chat still keeps places is asked again when it's sent. A file larger than the server takes isn't looked through: the dialog says so at once. While it takes longer than half a second, the dialog says “Checking…”, and until the first file goes out, everything can still be cancelled.
- JPEG, PNG, HEIC, WebP, raw photos, MP4, MOV, WebM, MKV, AVI, MTS, WMV, FLV and MPG are known by their beginning, also where neither the browser nor the name says what it is, or says it wrong. A sound in MP4 (M4A) is looked through like a video.
- Not covered, and nobody is asked: what's visible in the picture, and names of places, unless they stand where the coordinates should.
- HEIC photos and those that get smaller ([decision 31](0031-smaller-photos.md)) are drawn anew, which loses everything they said. achat writes the coordinates, the height and the date into the new JPEG, and nothing else. Where the chat doesn't keep the place, that's taken out as from any other. It takes them from EXIF, where phones write them: a place that stands only elsewhere, such as in XMP after editing, is lost although the dialog offers to keep it. One that this device can't read goes as it is, and then the rules above hold.
- If the data in a file makes no sense, achat makes it unreadable instead of guessing. It never writes outside it: a wrong number there must not cost the photo. In a raw photo that data is the photo, so there it asks instead.
- **What the dialog said counts.** The box comes once it's known whether the chat keeps places, and Send waits for that too. If it wasn't ticked when Send was pressed, no place goes out, also if the chat is set to keep them by then, or if that couldn't be found out. If it was ticked and another device has said no since, the place stays out too.
- The choice is stored with the room on the homeserver, so it reaches your other devices. The homeserver can see it, but not any place. If it can't be saved, the dialog says so.

## To check on real phones

- Whether “Photos and videos” under the plus still says where a photo was taken: Android's own picture picker may leave that out before achat gets the file, and then there's nothing to keep. “File” should still have it.
- That a photo and a video taken with the phone arrive without a place in the friend's photo app, and with it once a chat keeps it.

- Recording: the microphone question, the sound itself, and what a phone call or a locked screen does to it.
- Playing on with the screen locked, the controls there, and going on to the next message.
- That Element on both phones shows the waveform and plays it.
- Videos from an iPhone on Android, and the other way round.
- "Save", which opens the phone's share sheet.
