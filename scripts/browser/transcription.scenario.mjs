// Turning voice messages into text on the device. CI has no graphics chip for the real model, so a
// stand-in takes its place there. With the real one, on a computer that can, after `pnpm speech:fetch`:
//   say -o /tmp/speech.aiff "…" && ffmpeg -i /tmp/speech.aiff -c:a libopus -ac 1 /tmp/speech.ogg
//   REAL_SPEECH=/tmp/speech.ogg node scripts/browser-test.mjs chromium --only transcription
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import {basename, join} from 'node:path'
import {SPEECH_DIR, SPEECH_PATH} from '../speech-fetch.mjs'
import {menuOf, openRoom, openSettings, sendVoice, signOut, until} from './fixture.mjs'
import {prepare as prepareMicrophone} from './voice-recording.scenario.mjs'

export const everyFewHours = 'an extra that nobody depends on for hours'

const REAL = process.env.REAL_SPEECH

const STAND_IN = `
  let stored = localStorage.testModel === 'stored'
  export const checkSupport = async () => ({supported: true, executionProfile: {precision: 'fp16'}, audioDecoding: {available: true}})
  export const getModelCacheInfo = async () => ({assetCount: stored ? 33 : 0, sizeBytes: stored ? 405_363_502 : 0})
  export const deleteCachedModels = async () => { stored = false; delete localStorage.testModel }
  export const createTranscriber = ({modelUrls, onLoadProgress}) => ({
    loadCachedModel: async () => { window.testLoads = (window.testLoads ?? 0) + 1; return stored },
    transcribe: async (sound, {onProgress} = {}) => {
      if (!stored) onLoadProgress({phase: 'weights', loadedBytes: 1, totalBytes: 2})
      await window.testDownload
      stored = true
      localStorage.testModel = 'stored'
      onProgress?.({metrics: {processedAudioSeconds: 8}})
      return {text: sound.type === 'audio/wav' ? '' : 'Words from ' + sound.size + ' bytes.'}
    },
    dispose: () => {},
  })`

export const prepare = async context => {
  // Requests that pass through a service worker can't be answered from here.
  await context.addInitScript(() => delete Navigator.prototype.serviceWorker)
  await prepareMicrophone(context)
  if (REAL) return context.route(`**${SPEECH_PATH}/*`, route => route.fulfill({path: join(SPEECH_DIR, basename(route.request().url()))}))
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', {value: {}, configurable: true}))
  const isPackage = file => file.endsWith('.js') && /\bas createTranscriber\b/.test(readFileSync(join('dist/assets', file), 'utf8'))
  const [chunk, ...others] = readdirSync('dist/assets').filter(isPackage)
  assert.ok(chunk && !others.length, 'the package must be in one file of its own')
  await context.route(`**/assets/${chunk}`, route => route.fulfill({contentType: 'text/javascript', body: STAND_IN}))
}

export const run = async ({page, app, alice, bob, roomId, signIn, unlock, step, shot}) => {
  if (REAL) page.setDefaultTimeout(60_000)
  const sound = REAL ? readFileSync(REAL) : undefined
  const words = /\w+ \w+ \w+/
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const heardBy = async (client, eventId) => (await client.getRoom(roomId).findEventById(eventId))?.getContent()

  await sendVoice(bob, roomId, sound)
  const message = n => page.locator('.message:has(.voice)').nth(n)
  await message(0).getByRole('button', {name: 'Transcribe'}).click()
  await message(0).getByText('This needs a download of 405 MB').waitFor()
  await shot('download')
  await message(0).getByRole('button', {name: 'Download'}).click()
  await message(0).locator('p.transcript.text').waitFor()
  const text = await message(0).locator('p.transcript.text').innerText()
  assert.match(text, words)
  await shot('received')
  step(`a received voice message becomes text${REAL ? `: ${text}` : ''}`)

  const {event_id: mine} = await sendVoice(alice, roomId, sound)
  const offer = page.getByRole('region', {name: 'Automatic transcripts'})
  await offer.waitFor()
  await shot('offer')
  await offer.getByRole('button', {name: 'No thanks'}).click()
  await message(1).getByRole('button', {name: 'Add transcript'}).waitFor()
  await shot('button')
  step('the first voice message you send comes with an offer to do it automatically')
  await message(1).getByRole('button', {name: 'Add transcript'}).click()
  const content = await until('Bob to get the text', async () => {
    const now = await heardBy(bob, mine)
    return now?.filename && now.body !== now.filename && now
  })
  assert.match(content.body, words)
  assert.ok(content['org.matrix.msc3245.voice'] && content.url, 'it must still be a voice message')
  assert.equal(content['org.matrix.msc1767.audio']?.duration, 8000)
  await until('it to show as text of the message', async () => (await message(1).locator('.text:not(.transcript)').count()) === 1)
  await shot('attached')
  step('that of your own message goes to everyone')

  const menu = await menuOf(page, 'edited')
  page.once('dialog', dialog => dialog.accept())
  await menu.getByRole('button', {name: 'Remove text'}).click()
  await until('Bob to have no text', async () => {
    const now = await heardBy(bob, mine)
    return (now.filename ?? now.body) === now.body
  })
  step('and can be taken away again')

  await sendVoice(alice, roomId, sound) // stays without text, to see that automatic leaves it alone
  await message(2).getByRole('button', {name: 'Add transcript'}).waitFor()
  assert.equal(await offer.count(), 0, 'nobody is asked twice')
  await page.reload()
  await message(0).locator('p.transcript.text', {hasText: text}).waitFor()
  step('what was transcribed is still there after a restart')

  const settings = async () => {
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    return (await openSettings(page)).getByRole('region', {name: 'Voice messages as text'})
  }
  const panel = await settings()
  await panel.getByRole('button', {name: 'Transcribe automatically'}).click()
  await panel.getByRole('button', {name: 'Only when I tap'}).waitFor()
  await shot('settings')
  await page.goBack()
  await openRoom(page, /Secret plans/)
  await sendVoice(bob, roomId, sound)
  await message(3).locator('p.transcript.text').waitFor()
  assert.ok(await message(2).getByRole('button', {name: 'Add transcript'}).isVisible(), 'your older messages must not change by themselves')
  step('new ones are transcribed without a tap, but your older ones aren’t changed')

  const canRecord = !REAL && await page.evaluate(() => globalThis.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus'))
  const record = async () => {
    await page.getByRole('button', {name: 'Record a voice message'}).click()
    await page.getByRole('timer').getByText('0:01').waitFor()
    await page.getByRole('button', {name: 'Send voice message'}).click()
  }
  if (canRecord) {
    await page.reload()
    await message(3).locator('p.transcript.text').waitFor()
    assert.equal(await page.evaluate(() => window.testLoads), undefined, 'opening a room with nothing to transcribe must not load the model')
    await page.getByRole('button', {name: 'Record a voice message'}).click()
    await page.waitForFunction(() => window.testLoads === 1)
    await page.getByRole('timer').waitFor()
    await page.getByRole('button', {name: 'Delete recording'}).click()
    step('the model is loaded while you still record')
    await record()
    await until('Bob to get its text', () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(e => e.getContent())
      .some(({filename, body, file}) => file && filename && body !== filename && words.test(body)))
    step('one sent from here gets its text by itself')
  }

  // Leaving normally clears it, so it has to be put there afterwards.
  await page.addInitScript(() => localStorage.setItem('achat.transcription-loaded', '1'))
  await page.reload()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('complementary').getByText('achat ended while it was transcribing').waitFor()
  await shot('crash-notice')
  await openSettings(page)
  await panel.getByText('achat ended while it was transcribing').waitFor()
  await panel.getByRole('button', {name: 'Transcribe automatically'}).waitFor()
  await shot('crashed')
  await panel.getByRole('button', {name: 'Remove the download'}).click()
  await panel.getByText('This needs a download of 405 MB').waitFor()
  await page.goBack()
  step('after a crash it stops doing that by itself, and the model can be removed')

  await page.evaluate(() => {
    localStorage.removeItem('achat.transcription')
    localStorage.removeItem('achat.transcription-loaded')
  })
  // Runs after the one above, which would make this look like a crash again.
  await page.addInitScript(() => localStorage.removeItem('achat.transcription-loaded'))
  await page.reload()
  await openRoom(page, /Secret plans/)
  const heard = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(e => e.getContent()).filter(({msgtype}) => msgtype === 'm.audio')
  const before = heard().length
  await (canRecord ? record() : sendVoice(alice, roomId, sound))
  await offer.getByText('This needs a download of 405 MB').waitFor()
  await page.emulateMedia({colorScheme: 'dark'})
  await shot('offer-with-download')
  await page.evaluate(() => { window.testDownload = new Promise(resolve => { window.testDownloaded = resolve }) })
  await offer.getByRole('button', {name: 'Add automatically'}).click()
  await offer.getByRole('status').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await offer.waitFor({state: 'hidden'})
  await page.evaluate(() => window.testDownloaded())
  await until('Bob to get its text', () => {
    const {filename, body} = heard()[before] ?? {}
    return filename && body !== filename
  })
  await openRoom(page, /Secret plans/)
  await message(2).getByRole('button', {name: 'Add transcript'}).waitFor()
  step('accepting the offer adds text to that message, even after leaving the room, and leaves older ones alone')
  await page.getByRole('link', {name: 'Back to rooms'}).click()

  const databases = () => page.evaluate(async () => (await indexedDB.databases()).map(({name}) => name))
  assert.ok((await databases()).includes('achat-transcripts'))
  await signOut(page)
  assert.ok(!(await databases()).includes('achat-transcripts'))
  step('signing out erases the transcripts')
}
