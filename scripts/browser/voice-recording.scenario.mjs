// Recording voice messages, with a humming sound in place of the microphone.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'

export const prepare = context => context.addInitScript(() => {
  MediaDevices.prototype.getUserMedia = async () => {
    if (window.testRefuse) throw new DOMException('no', 'NotAllowedError')
    const audio = new AudioContext()
    await audio.resume()
    const [hum, wobble, out] = [audio.createOscillator(), audio.createGain(), audio.createMediaStreamDestination()]
    hum.connect(wobble).connect(out)
    wobble.gain.setValueCurveAtTime(Float32Array.from({length: 60}, (_, i) => Math.abs(Math.sin(i / 3)) / 3), 0, 6)
    hum.start()
    window.testStream = out.stream
    return out.stream
  }
})

export const run = async ({page, app, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  if (!await page.evaluate(() => globalThis.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus')))
    return step('this build can’t record, so nothing is tested here')
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const microphone = page.getByRole('button', {name: 'Record a voice message'})
  const send = page.getByRole('button', {name: 'Send voice message'})
  const bar = page.getByRole('group', {name: 'Voice message'})
  const received = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(e => e.getContent()).filter(content => content.msgtype === 'm.audio')
  const recordedFor = seconds => until(`${seconds}s of recording`, async () => (await bar.getByRole('timer').innerText().catch(() => '')) >= `0:0${seconds}`)
  await microphone.waitFor()
  assert.equal(await page.getByRole('button', {name: 'Send', exact: true}).count(), 0, 'with nothing written there’s nothing to send')
  await page.getByLabel('Message', {exact: true}).fill('some text')
  assert.equal(await microphone.isVisible(), false)
  await page.getByRole('button', {name: 'Send', exact: true}).waitFor()
  await shot('text')
  await page.getByLabel('Message', {exact: true}).fill('')

  await microphone.click()
  await recordedFor(2)
  await shot('recording')
  await page.getByRole('button', {name: 'Stop and listen'}).click()
  await bar.getByRole('button', {name: 'Play'}).click()
  await bar.getByRole('button', {name: 'Pause'}).waitFor()
  await until('its sound to end', () => bar.getByRole('button', {name: 'Play'}).count())
  await shot('review')
  assert.equal(received().length, 0, 'nothing may be sent before asking')
  assert.ok(await page.evaluate(() => window.testStream.getTracks().every(track => track.readyState === 'ended')), 'the microphone must be off')
  await send.click()
  const [content] = await until('Bob to get it', () => received().length === 1 && received())
  assert.equal(content.info.mimetype, 'audio/ogg')
  assert.ok(content['org.matrix.msc3245.voice'])
  assert.ok(content.file?.key, 'it must be encrypted')
  const {duration, waveform} = content['org.matrix.msc1767.audio']
  assert.ok(duration >= 1500 && duration < 6000, `took ${duration} ms`)
  assert.ok(waveform.length > 10 && Math.max(...waveform) > 900 && Math.min(...waveform) < 700, `waveform ${waveform}`)
  const mine = page.locator('.message.mine .voice')
  await mine.getByRole('button', {name: 'Play'}).click()
  await mine.getByRole('button', {name: 'Pause'}).waitFor()
  step('a recording can be listened to first, and arrives as an encrypted voice message with a waveform')

  const {x, y, width, height} = await microphone.boundingBox()
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await recordedFor(1)
  await shot('holding')
  await page.mouse.up()
  await until('the second one', () => received().length === 2)
  await microphone.waitFor()
  await page.mouse.down()
  await recordedFor(1)
  await page.mouse.move(x - 100, y + height / 2, {steps: 5})
  await until('the recording to go', async () => (await bar.count()) === 0)
  await page.mouse.up()
  step('holding sends on letting go, and sliding away cancels')

  await microphone.press('Enter')
  await recordedFor(1)
  await page.getByRole('link', {name: 'Back to rooms'}).or(page.getByRole('link', {name: '‹'})).first().click()
  await openRoom(page, /Secret plans/)
  await bar.getByRole('button', {name: 'Play'}).waitFor()
  await page.getByRole('button', {name: 'Delete recording'}).click()
  await microphone.waitFor()
  assert.equal(received().length, 2)
  step('leaving the room keeps the recording, unsent')

  await page.evaluate(() => { window.testRefuse = true })
  await microphone.click()
  await page.getByText('achat may not use the microphone').waitFor()
  await shot('refused')
  step('says so when the microphone isn’t allowed')
}
