# 5. Transcribing voice messages

2026-12-25. **Accepted** for version 1: fully on the device, English, no cleaning up. Built in `src/features/transcription`.

## What it does

- Under a voice message without text there's a button. On someone else's it's **Transcribe**, and the text stays on your device. On your own it's **Add transcript**, and the text is added to the message for everyone.
- It can also happen by itself, for each device: other people's as they come near the screen, and your own if you send them while achat is open there with this on. Your older messages always wait for a tap, because adding text changes them for everyone. achat offers this under the first voice message you send on a device, and doesn't ask again after an answer. Turning it on covers that message too.
- Text you wrote yourself is never replaced: a transcript is added only if the message still has none (`addCaption`).
- The text is added word for word, as it was heard. If you call Claude at the start of it in the group chat, that can start a session ([asking Claude](../asking-claude.md#voice-messages)). The Worker decides that, and not the app, as the owner chose on 2026-12-31: whoever reads the messages for Claude should be the one to tell when it's called. Until then achat wrote a mention in place of the name.
- With this on, the model is loaded as soon as you start recording, because loading takes longer than transcribing a short message (see the measurements below). That holds the memory during recordings too, also of those never sent. If a phone ends the app for it, the recording is still on the device, up to its last second, unless there was no space to keep it.
- The first time asks before downloading the model, 405 MB. It can be removed again.

**Why the sender adds the text:** it's their own voice, so nobody else's consent is needed, it's done once, and everyone gets it, on Element too.

**Why as an edit that adds a caption:** captions are standard since Matrix 1.10, and by default an edit notifies nobody. Any other encrypted follow-up looks like a new message to the homeserver, so every phone would buzz. Beeper has an event of its own for transcripts, which Element wouldn't show.

## The model

[parakeet.wgsl](https://github.com/narcotic-sh/parakeet.wgsl) runs NVIDIA's Parakeet TDT 0.6B v2 on the graphics chip, through WebGPU. It needs Safari 26, or a recent Chrome or Firefox.

| | Measured |
|---|---|
| Owner's iPad (M1), the package's demo | 17 minutes of sound in 24 seconds |
| M2 Max, Chromium, inside achat, one spoken sentence of 7 seconds | every word right; 11 seconds the first time with loading, then under 1 |
| A friend's iPhone (model not known yet), the package's demo | the same 17 minutes in 43 seconds, so about 2.5 for a one-minute message |
| Any phone, inside achat beside our engine | not tried |
| Android | not tried |

On published English tests it makes 4.5 to 6.4 errors per 100 words (v3, its successor), against 1.9 to 5.4 for the best paid service, ElevenLabs Scribe v3.

**If it doesn't work out:** [Earshot](https://github.com/rjwittams/earshot) with Cohere Transcribe 2 Nano is smaller (286 MB), more accurate on paper, and one person had it running on an iPhone. We'd have to copy its engine. `SpeechModel` in `transcriber.ts` is all a replacement has to offer.

A company's service was the other option. The accurate ones cost $0.20 to $0.27 per hour of audio and take a voice out of the encrypted chat. That needs the consent of people who may not even use achat.

## What must not go wrong

- **Crashes.** The model needs hundreds of megabytes beside our own engine, and a phone may end the app for it. So achat leaves a note on the device while the model is in memory (`device.ts`). If the note is still there at the next start, it stops transcribing by itself. The model is unloaded after five minutes without work, or when achat goes to the background.
- **Keys.** A browser short of space clears a site's data as a whole, encryption keys included. If the browser hasn't promised to keep achat's data, the question before the download says so.
- **Huge recordings.** The package decodes a whole file to disk before anyone knows its length, 115 MB for each hour, and a third of a megabyte can hold an hour of silence. So `parakeet.ts` watches the space used and stops at 15 minutes of sound for what happens by itself, and 4 hours after a tap, plus 100 MB to spare.
- **What's left behind.** Transcripts are in a database named `achat-…`, so signing out erases it. They also go after 90 days, because achat doesn't hear when a message is deleted. If the app ends while it transcribes, decoded sound stays in the browser's private storage. achat removes that the next time it loads the model, and at sign-out. The model itself stays after signing out.

## The model's files

They aren't in git or in the build. `pnpm speech:fetch` puts them in `.local/speech/`, checked against the hashes in the manifest. The dev server serves them from there, and every deploy uploads them beside the app (`scripts/release.mjs` lists them, `scripts/upload.mjs` adds them). The browser checks the hashes again. They come from our own address, so the Content-Security-Policy didn't change.

Only the smaller of the package's two versions is hosted. Graphics chips without 16-bit numbers need the other one, and get no button.

## Hearing a name

When does “Claude …” call Claude, and when is it about Claude? `worker/claude/called.ts` decides from the text alone. It rests on what the model wrote when computer voices read 38 sentences on 2026-12-26: 28 of them by three English voices, and ten by an Irish, an Indian and four made for other languages, which are far worse than any person.

- The five English ones nearly always got the name right (once each it was “Cord” and “Clod”), and “cloud” always.
- The model writes a comma after a name that's called (“Claude, make …”, “Hey Claude, stop”), and none in “Claude said …”.
- “At Claude” came out as “Add Claude” or “But Claude” with two of the three.
- The others made clot, clod, cloud and more of the name.

On 2026-12-31, six English voices said 57 sentences without a greeting, each call once with a pause after the name and once without:

- Without a pause, the model writes no comma in 9 of 10 cases: “Claude make the dates bold”.
- What's said about Claude comes out nearly word for word: “makes”, “fixed”, “has”.
- “Claude fix the scrolling” came out as “Claude fixed the scrolling” with two of six voices, and “move the” as “moved the” with four.

**Whatever begins with the name is a call, unless it's surely something else** (since 2026-12-31). Before that, it had to be surely a call. That fitted while people said “hey” first. But the owner mostly just says “Claude”, and the rule is asked only in the chat where Claude takes requests. A request that isn't heard annoys each time, and `stop` ends a session that nobody wanted. So these are no calls:

- What says something about Claude: a verb in the third person or the past, directly or after a few words between commas (“Claude said …”, “Claude, by the way, has …”), or “Claude and Ann …”. Right after a pause, such a verb doesn't count: nobody says “Claude”, waits, and goes on with “fixed the search”. So “Claude, does it work offline?” is heard.
- Only thanks or praise.
- Other things of that name, such as Claude Code. And “Cloud”, unless a request follows.

Two are open. “Claude put the button back” and “Claude let …” can be either, and count as calls. “Claude fixed the scrolling” can be a “fix” that was misheard, and doesn't count, because that's what friends say about it most.

Tried on 460 ordinary sentences by a model that hadn't seen the rule, read as text with the comma and without it. These are the numbers from the first try. The rule in between, with some twenty lists of words for what a call looks like, is in the history of pull request 956.

| Taken for a call | Before | In between | Now |
|---|---|---|---|
| Said to Claude, with a pause (of 200) | 127 | 175 | 197 |
| Said to Claude, without a pause (of 200) | 5 | 115 | 197 |
| About Claude (of 200) | 3 | 2 | 18 |
| Remarks that ask for nothing, with a pause (of 60) | 18 | 23 | 35 |
| The same without a pause (of 60) | 0 | 10 | 35 |

A review then made it a little more open. On the same sentences, which it has seen by now, that's 200, 200, 17, 36 and 34.

**The known cost** is a session now and then that nobody wanted, mostly after a friendly remark (“Claude, I owe you a beer”). It also uses up one of that person's requests for the day. We took that on purpose, to see first whether it annoys anybody: such remarks are rare, and `stop` ends the session. No person's voice was tried.

If it does annoy, begin with the threads of changes that are done, because that's where people say such things. There, a voice message could need more than the name to start a session: “please”, “can you” or a verb like “make”, as the rule in between asked for everywhere (`called.ts` in the history of pull request 956). Without that, Claude would only say quietly that its session there has ended, as it does for a text without `@Claude`. In the room, and while a session is at work in the thread, nothing would change. The place for it is `ask` in `worker/claude/asking.ts`, which knows whether anybody is at work there.

**To change the rule**, put the sentence that it gets wrong into `called.test.ts` first. Then compare the old and the new rule on sentences that neither was made for: on those that led to a change, any rule looks good.

## Later

- **Cleaning up with Claude,** with instructions for each chat. That sends the text to Anthropic, so: off by default, allowed per chat, and a permission names one company and one kind of data. About 2¢ per hour of audio with Haiku 5.5. The design and a tested sketch are in this pull request's history (`a22067d`).
- **Your other devices** don't get transcripts of other people's messages. Sable's engine can encrypt account data (`setSealedData`), which could carry them.
- **Other languages.** Parakeet v3 knows more of them.

## Sources

Read on 2026-12-25.

- [Cohere's comparison](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) on the Open ASR Leaderboard, and [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming).
- [Captions](https://spec.matrix.org/latest/client-server-api/#media-captions), [notification rules](https://spec.matrix.org/latest/client-server-api/#predefined-rules), [Beeper's event](https://github.com/mautrix/go/blob/main/event/beeper.go).
- [WebKit on clearing storage](https://webkit.org/blog/14403/updates-to-storage-policy/), [Cloudflare's 25 MB limit](https://developers.cloudflare.com/workers/platform/limits/) for each file, which these fit.
- Prices of [OpenAI](https://developers.openai.com/api/docs/pricing) and [ElevenLabs](https://elevenlabs.io/pricing/api).
