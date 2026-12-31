// Recording voice messages, with a humming sound in place of the microphone.
import assert from 'node:assert/strict'
import {hold, menuOf, openRoom, until} from './fixture.mjs'

export const everyFewHours = 'a recording that doesn’t begin says so'

export const prepare = context => context.addInitScript(() => {
  const {play} = HTMLMediaElement.prototype
  HTMLMediaElement.prototype.play = function () {
    window.testAudio = this
    return play.call(this)
  }
  MediaDevices.prototype.getUserMedia = async () => {
    if (window.testRefuse) throw new DOMException('no', 'NotAllowedError')
    const audio = new AudioContext()
    await audio.resume()
    const [hum, wobble, out] = [audio.createOscillator(), audio.createGain(), audio.createMediaStreamDestination()]
    hum.connect(wobble).connect(out)
    wobble.gain.setValueCurveAtTime(Float32Array.from({length: 60}, (_, i) => Math.abs(Math.sin(i / 3)) / 3), 0, 6)
    hum.start()
    window.testStream = out.stream
    if (window.testSlow) await new Promise(resolve => { window.testAllow = resolve })
    return out.stream
  }
})

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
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
  await microphone.waitFor({state: 'hidden'})
  await page.getByRole('button', {name: 'Send', exact: true}).waitFor()
  await shot('text')
  await page.getByLabel('Message', {exact: true}).fill('an old message')
  await page.getByRole('button', {name: 'Send', exact: true}).dblclick()
  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'an old message'}).count())
  assert.equal(await bar.count(), 0, 'the second tap must not reach the microphone that takes the button’s place')

  await until('the microphone to take taps again', async () => {
    await microphone.click()
    return await bar.count()
  })
  await recordedFor(2)
  await shot('recording')
  await page.getByRole('button', {name: 'Stop and listen'}).click()
  await bar.getByRole('button', {name: 'Play'}).click()
  await bar.getByRole('button', {name: 'Pause'}).waitFor()
  await until('its sound to end', () => bar.getByRole('button', {name: 'Play'}).count())
  const speed = bar.locator('.speed')
  await speed.click()
  assert.equal(await speed.innerText(), '1.5×')
  await bar.getByRole('button', {name: 'Play'}).click()
  await until('it to play faster', () => page.evaluate(() => window.testAudio?.playbackRate === 1.5 && !window.testAudio.paused))
  const spot = await speed.boundingBox()
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2)
  await page.mouse.down()
  await page.mouse.move(spot.x + spot.width / 2 + 40, spot.y + spot.height / 2, {steps: 4})
  await shot('review-speed')
  await page.mouse.up()
  assert.equal(await speed.innerText(), '2×')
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
  // Watching from before the click, because it's over in a second.
  await Promise.all([mine.getByRole('button', {name: 'Pause'}).waitFor(), mine.getByRole('button', {name: 'Play'}).click()])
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

  const own = page.locator('.message.mine', {has: page.locator('.voice')}).last()
  /** Sends one that stays on its way until the answer is called. */
  const recordHeld = async () => {
    const letGo = hold(gate, 'sendsHeld')
    await microphone.click()
    await recordedFor(4)
    await send.click()
    await until('it to be on its way', async () => (await own.getAttribute('data-status')) === 'sending')
    return letGo
  }
  const leaveRoom = () => page.getByRole('link', {name: 'Back to rooms'}).or(page.getByRole('link', {name: '‹'})).first().click()
  const letGo = await recordHeld()
  await own.getByRole('button', {name: 'Play'}).click()
  await own.getByRole('button', {name: 'Pause'}).waitFor()
  // Every change of the button from here on, however short.
  await own.locator('.play').evaluate(button => {
    window.testStates = []
    new MutationObserver(() => window.testStates.push(button.dataset.state)).observe(button, {attributes: true, attributeFilter: ['data-state']})
  })
  letGo()
  await page.locator('.message.mine[data-status=sent] .voice').nth(2).waitFor()
  assert.deepEqual(await page.evaluate(() => window.testStates.filter(state => state === 'idle')), [], 'the button must go on saying that it plays')
  await own.getByRole('button', {name: 'Pause'}).click()
  await until('it to pause', () => page.evaluate(() => window.testAudio.paused))
  await own.getByRole('button', {name: 'Play'}).waitFor()
  step('a message that is sent while it plays goes on playing, and its button knows')

  const letAnotherGo = await recordHeld()
  await own.getByRole('button', {name: 'Play'}).click()
  await own.locator('.play[data-state=playing]').waitFor() // before that, pausing calls it off
  await own.getByRole('button', {name: 'Pause'}).click()
  await leaveRoom()
  letAnotherGo()
  await until('Bob to get the fourth', () => received().length === 4)
  await openRoom(page, /Secret plans/)
  await page.locator('.message.mine[data-status=sent] .voice').nth(3).waitFor()
  await until('its button to know that it was paused', async () => (await own.locator('.play').getAttribute('data-state')) === 'paused')
  step('so it does when the room was closed meanwhile')

  // Held, but let go before the microphone was there.
  await page.evaluate(() => { window.testSlow = true })
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.getByText('Waiting for the microphone').waitFor()
  await page.waitForTimeout(450) // eslint-disable-line tests/no-waiting -- a hold rather than a tap
  await page.mouse.up()
  await page.getByText('Nothing was recorded yet').waitFor()
  await page.evaluate(() => { window.testSlow = false; window.testAllow() })
  await until('the microphone to go off', () => page.evaluate(() => window.testStream.getTracks().every(track => track.readyState === 'ended')))
  step('letting go too early leaves nothing on')

  await microphone.press('Enter')
  await recordedFor(1)
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Stop and listen', 'the focus goes along')
  await leaveRoom()
  await openRoom(page, /Secret plans/)
  await bar.getByRole('button', {name: 'Play'}).waitFor()
  await (await menuOf(page, 'an old message')).getByRole('button', {name: 'Edit'}).click()
  assert.equal(await page.getByLabel('Message', {exact: true}).isVisible(), true, 'editing must be possible while a recording waits')
  await shot('editing-beside')
  await page.getByRole('button', {name: 'Cancel'}).click()
  await page.getByRole('button', {name: 'Delete recording'}).click()
  await microphone.waitFor()
  assert.equal(received().length, 4)
  step('leaving the room keeps the recording, unsent')

  // As when the phone's speaker doesn't start, which the clock of an AudioContext waits for.
  await page.evaluate(() => { AnalyserNode.prototype.getFloatTimeDomainData = samples => void samples.fill(0) })
  if (await page.evaluate(() => 'MediaStreamTrackProcessor' in window)) {
    await microphone.click()
    await recordedFor(1)
    await until('the wave to move', () => page.evaluate(() => document.querySelector('.live-levels path').getBBox().height > 5))
    await shot('wave-without-speaker')
    await page.getByRole('button', {name: 'Delete recording'}).click()
    await microphone.waitFor()
    await page.evaluate(() => { delete window.MediaStreamTrackProcessor })
  }
  await microphone.click()
  await recordedFor(2)
  assert.ok(await page.evaluate(() => document.querySelector('.live-levels path').getBBox().height < 1), 'this one must be flat while recording')
  await page.getByRole('button', {name: 'Stop and listen'}).click()
  await bar.getByRole('button', {name: 'Play'}).waitFor()
  await shot('wave-from-the-sound')
  await send.click()
  await until('Bob to get the fifth', () => received().length === 5)
  const measured = received().at(-1)['org.matrix.msc1767.audio'].waveform
  assert.ok(Math.max(...measured) > 900 && Math.min(...measured) < 700, `waveform ${measured}`)
  step('the wave is there although the speaker doesn’t start')

  await page.evaluate(() => { window.testRefuse = true })
  await microphone.click()
  await page.getByText('achat may not use the microphone').waitFor()
  await shot('refused')
  step('says so when the microphone isn’t allowed')
}
