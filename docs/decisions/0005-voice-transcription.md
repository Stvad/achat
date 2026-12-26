# 5. Transcribing voice messages

2026-12-25. **Proposed**, with two points decided by the owner: transcribe on the device if the phone can do it, and let the sender's app attach the transcript. Nothing is wired in. The core is a tested prototype with fake models (`src/features/transcription`).

What shaped it: only English matters, download size doesn't, and it must be able to run by itself.

## How it works

1. You send a voice message. It goes out at once, without waiting for the text.
2. Your achat transcribes it on your device, and cleans it up with Claude if you set that up for the chat.
3. It then attaches the text by editing the message to add a caption. You can correct or remove it.

**Why the sender:** it's your own voice, so nobody else's consent is needed. It's done once, and everyone gets the same text on every device.

**Why an edit:** captions are standard since Matrix 1.10 and clients must show them. Element Web's code does. By default an edit doesn't notify anyone, while any other encrypted follow-up looks like a new message to the homeserver and would. Beeper has an event of its own for transcripts, which Element wouldn't show.

**Friends on Element** send voice messages without text. For those, a Transcribe button makes a transcript that stays on your device. It uses the same code, so it's a small second step.

Each chat can be set to do this on a tap or automatically. For received messages, automatic means as they come near the screen, one at a time, and only while achat is open: a web app can't work in the background.

## On the device

Nothing leaves the encrypted chat: no company, no key, no bill. It runs on the owner's M1 iPad. The open question is phones: that iPad has a laptop's chip, so it says little about them.

Errors per 100 words of English, lower is better:

| | Open ASR Leaderboard, 7 sets | Artificial Analysis | In a browser |
|---|---|---|---|
| **Cohere Transcribe 2 Nano** | 5.2 | not listed; its predecessor 4.5 | 286 MB |
| **Parakeet TDT 0.6B v3** | 6.4 | 4.5 | v2, English only, 405 MB |
| ElevenLabs Scribe v3 | 5.4 | 1.9 | – |
| OpenAI `gpt-transcribe` | 6.4 | 3.3 | – |

So probably good enough, though the best paid service may be clearly better. The first column is from Cohere's own page, and Cohere measured the ElevenLabs figure itself. The browser version of Nano is compressed; its check against the original covered 28 clips in 14 languages, which says almost nothing about English.

| | [parakeet.wgsl](https://github.com/narcotic-sh/parakeet.wgsl) | [Earshot](https://github.com/rjwittams/earshot) (Cohere Nano) |
|---|---|---|
| **For** | An npm package without dependencies. Reads Ogg Opus | Smaller, works without WebGPU, one first-hand report from an iPhone |
| **Against** | Needs WebGPU. Says nothing about phones or memory; not yet tried on one | An app, not a package: we'd copy its engine. Loads a runtime from another site, which our Content-Security-Policy blocks |
| **Speed on a Mac**, by its author | An hour in 8 seconds (M5 Max) | 25 seconds in 0.3 (M4) |
| **Speed on the owner's iPad** (M1) | 17 minutes in 24 seconds, so about 1.4 for a one-minute message | not tried |
| **Licence** | MIT; model CC BY 4.0 | Apache 2.0, model too |

If both work, use parakeet.wgsl. Its model comes in files small enough to deploy with the app. Nano's would need Cloudflare R2 and a route in the Worker, or splitting. Either way we host the files ourselves and the app checks their hashes.

### What must not go wrong

- **Keys.** When a browser runs short of space it clears a site's storage as a whole, encryption keys included. achat already asks for storage that isn't cleared. Don't download a model unless `navigator.storage.persisted()` says that was granted.
- **Crashes.** Nano needs 280–470 MB of graphics memory plus about 85 MB, beside our own engine. An earlier Earshot got its tab killed on an iPhone 15 Pro, and in achat that would take the messenger down, again and again if it runs automatically. So leave a note on the device before loading the model and before each run, and clear it afterwards, also on errors and when achat goes to the background. If it's there at the next start, switch automatic off until someone taps Transcribe.
- **Huge recordings.** A small file can hold hours of silence, and the length it states is written by its sender. Automatic limits file size and decoded length.
- **Audio on disk.** parakeet.wgsl briefly writes decoded audio to the browser's storage. Check that nothing stays behind.

If a phone can't do it, achat on your iPad or laptop can add the text later. That also covers friends whose phones are weaker than yours. Failing that, audio would go to a company, which needs its own permission for each chat.

## Cleaning up with Claude

Optional, off by default. Look at raw transcripts first: these models already add punctuation.

- **Cost:** about 2¢ per hour of audio with `claude-haiku-5-5` at low effort, 45¢ with Sonnet 5.6, 90¢ with Opus 5.6. This assumes 150 words a minute, one-minute messages and about 800 tokens of instructions each.
- **Retention:** Anthropic deletes API data within 30 days, and keeps flagged content for longer.
- **Permission** names one company and one kind of data. Agreeing that Anthropic gets a chat's text never lets audio out, or text to anyone else. The pipeline checks this itself.
- **Other people's words.** For received messages, the setting says: "The text of voice messages you transcribe here is sent to Anthropic. The people here can't see that, so tell them." With automatic on it adds that this includes every message you scroll past.
- **Speech that tries to give orders.** Instructions come only from you, and the transcript travels separately as JSON. Anthropic advises delivering it as a tool result; we'd also switch tool calls off. Claude sees nothing else from the chat, and its answer is shown as plain text. It can still be talked into a misleading summary of a received message, so the original stays one tap away. The prototype proves the separation, not how Claude behaves.
- **The key** sits in the Worker, which must not work for strangers. The app sends an identity token from matrix.org; the Worker checks it there (a fixed address, never one the caller names) against a list kept as a secret. Whoever holds such a token can pose as you to other services until it expires, so never log or store it. Add a daily limit per person and a spending limit at Anthropic, and log no text.
- **Or a key typed into the app,** for a trial by one person. Anthropic advises against it, and it opens the Content-Security-Policy to a host where a script that got in could send messages.

## Where things are kept

- **The attached text** is part of the message, encrypted like it.
- **On the device:** what was heard, the cleaned-up text, and the instructions behind it. Saved before cleanup starts, so a slow or failed cleanup loses nothing. New instructions rerun only Claude.
- **Erased** at sign-out, if the database's name starts with `achat` (`wipe` in `src/engine/device.ts`) and it's closed first. Settings live there too, so the next account doesn't inherit a permission. When a message is deleted, its transcript goes; check again before saving, and let old ones expire, because a deletion can be missed while offline.
- **A chat's settings** stay on the device at first. The homeserver can read ordinary account data and room state, so neither fits. Sable's engine can encrypt account data (the draft MSC4483), which could carry them to your other devices.
- **Instructions shared by a whole chat:** not planned. Each person's own achat prepares what they send.

## If audio ever goes to a company

| | Per hour | Keeps what you send |
|---|---|---|
| **OpenAI `gpt-transcribe`** | $0.27 | No, says its table of endpoints. Not used for training |
| **ElevenLabs Scribe v3** | $0.20 | Yes |
| **Groq, Whisper large v3** | $0.11 | No by default; errors and abuse can be logged for 30 days, and anyone can switch that off |
| **Cloudflare, Whisper turbo** | $0.03 | No. It already hosts achat |

ElevenLabs keeps data on ordinary accounts for "as long as necessary", and trains on it unless you switch that off. Deleting something removes its audio and text from the database; logs may still hold some, and backups last up to 30 days. That page speaks of "generations" and doesn't say whether transcripts count. Keeping nothing is for enterprise customers.

## How it plugs in

A feature like the others. Text on a received message goes below it (`messageExtrasFacet`), and settings are a panel opened from the room's header (`panelsFacet`, `roomActionsFacet`). Save under `message.eventId`; `message.id` doesn't outlive the app being open. Still missing:

- **Voice recording and captions,** both on the roadmap. Without recording in achat there's nothing to attach to, except voice messages you sent from Element.
- **Adding a caption to a sent message.** `changes.edit` covers text only. The engine can edit captions; its tests cover images, not audio.
- **Whether an audio message is a voice message, and its length.** The engine knows both.
- **Hearing that a message was deleted.** Today it just disappears.
- **Only for Claude:** `identityToken()`. The engine has the call.

## Trying it

parakeet.wgsl's demo worked on the owner's M1 iPad on 2026-12-25, by itself, without our engine beside it. Next, open [it](https://parakeet.narcotic.sh/) and, if it fails, [Earshot](https://huggingface.co/spaces/rjwittams/earshot) on the owner's phone, with a recording made for the test, never a real message. Both say the audio stays on the device; we didn't check. If one survives, build it into a development version beside our engine and watch the memory. No keys are needed.

## Sources

Read on 2026-12-25. The iPad's speed is the only measurement of ours; behaviour of the pieces together is reasoned.

- **Models:** [Cohere's card](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), [its browser version](https://huggingface.co/rjwittams/cohere-transcribe-2-nano-onnx-q4), [Artificial Analysis](https://artificialanalysis.ai/speech-to-text/non-streaming), [the iPhone report](https://x.com/simonw/status/2130396474257309968).
- **Browser and hosting:** [WebKit on storage](https://webkit.org/blog/14403/updates-to-storage-policy/), [Cloudflare's limits](https://developers.cloudflare.com/workers/platform/limits/).
- **Matrix:** [captions](https://spec.matrix.org/latest/client-server-api/#media-captions), [notification rules](https://spec.matrix.org/latest/client-server-api/#predefined-rules), [Beeper's event](https://github.com/mautrix/go/blob/main/event/beeper.go), [Element Web](https://github.com/element-hq/element-web/blob/develop/apps/web/src/components/views/messages/MessageEvent.tsx). No proposal for transcripts was found.
- **Prices:** [OpenAI](https://developers.openai.com/api/docs/pricing), [ElevenLabs](https://elevenlabs.io/pricing/api), [Groq](https://console.groq.com/docs/speech-to-text), [Cloudflare](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/), [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing).
- **Retention:** [OpenAI](https://developers.openai.com/api/docs/guides/your-data), ElevenLabs ([policy](https://elevenlabs.io/privacy-policy), [deleting and zero retention](https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode), [training](https://elevenlabs.io/docs/help-center/legal/is-my-data-used-to-improve-eleven-labs-ai-models)), [Groq](https://console.groq.com/docs/your-data), [Cloudflare](https://developers.cloudflare.com/workers-ai/platform/data-usage/), [Anthropic](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data).
- **Untrusted text and keys:** Anthropic on [injected instructions](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks) and [browser apps](https://platform.claude.com/docs/en/manage-claude/authentication#browser-based-applications).
