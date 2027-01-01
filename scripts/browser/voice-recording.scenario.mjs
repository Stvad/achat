// Voice messages: listening to them, with speed, seeking, going on to the next one and leaving the room, and recording them, with a humming sound in
// place of the microphone.
import assert from 'node:assert/strict'
import {hold, menuOf, openRoom, sendVoice, signOut, until} from './fixture.mjs'

export const everyFewHours = 'playing voice messages loses nothing, and a recording that doesn’t begin says so'

/** Keeps hold of the one audio element, which is never in the page, and of the microphone. */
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

const listen = async ({browserName, page, context, bob, roomId, step, shot}) => {
  await sendVoice(bob, roomId)
  await bob.sendTextMessage(roomId, 'and one more thing')
  await sendVoice(bob, roomId)
  const voices = page.locator('.voice')
  await until('both voice messages', async () => (await voices.count()) === 2)
  const [first, second] = [voices.nth(0), voices.nth(1)]
  const audio = expression => page.evaluate(`(audio => ${expression})(window.testAudio)`)
  assert.equal(await first.locator('.voice-time').innerText(), '0:08')
  await shot('waiting')

  await first.getByRole('button', {name: 'Play'}).click()
  await first.getByRole('button', {name: 'Pause'}).waitFor()
  await until('sound', () => audio('audio.currentTime > 0.2'))
  assert.match(await first.locator('.voice-time').innerText(), /^0:0\d\s*−0:0\d$/)
  step('a voice message plays, and shows how much is left')

  const speed = first.locator('.speed')
  const speedNow = async () => [await speed.innerText(), await audio('audio.playbackRate')]
  await speed.click()
  assert.deepEqual(await speedNow(), ['1.5×', 1.5])
  const {x, y, width, height} = await speed.boundingBox()
  const [cx, cy] = [x + width / 2, y + height / 2]
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + 30, cy, {steps: 4})
  await page.mouse.move(cx + 56, cy + 3, {steps: 4})
  assert.deepEqual(await speedNow().then(([, rate]) => rate), 2.2)
  await shot('dragging')
  assert.equal(await page.locator('.speed-readout b').innerText(), '2.2×')
  await page.mouse.up()
  await page.locator('.speed-readout').waitFor({state: 'detached'})
  assert.deepEqual(await speedNow(), ['2.2×', 2.2], 'letting go must not count as a tap')
  await speed.click()
  assert.deepEqual(await speedNow(), ['3×', 3])
  await speed.click()
  assert.deepEqual(await speedNow(), ['1×', 1])
  const slider = first.getByRole('slider', {name: 'Playback speed'})
  await slider.press('ArrowRight')
  assert.deepEqual(await speedNow(), ['1.1×', 1.1])
  await slider.press('Enter')
  assert.deepEqual(await speedNow(), ['1.5×', 1.5])
  assert.equal(await second.locator('.speed').innerText(), '1.5×')
  step('tapping steps through common speeds, dragging and arrow keys set any other')

  if (browserName === 'chromium') {
    const touch = await context.newCDPSession(page)
    const finger = (type, at) => touch.send('Input.dispatchTouchEvent', {type, touchPoints: at ? [{x: at[0], y: at[1]}] : []})
    await finger('touchStart', [cx, cy])
    for (let i = 1; i <= 8; i++) await finger('touchMove', [cx - i * 4, cy])
    await finger('touchEnd')
    assert.deepEqual(await speedNow(), ['1.1×', 1.1])
    await finger('touchStart', [cx, cy])
    await page.waitForTimeout(700) // eslint-disable-line tests/no-waiting -- longer than a long press
    assert.equal(await page.getByRole('dialog').count(), 0, 'holding the speed must not open the message’s menu')
    await finger('touchMove', [cx + 16, cy])
    await finger('touchEnd')
    assert.deepEqual(await speedNow(), ['1.3×', 1.3])
    const wave = await first.locator('.waveform').boundingBox()
    const spot = [wave.x + wave.width / 2, wave.y + wave.height / 2]
    await finger('touchStart', spot)
    await page.getByRole('dialog').getByRole('button', {name: 'Save'}).waitFor()
    await finger('touchEnd')
    await page.keyboard.press('Escape')
    await until('the menu to close', async () => (await page.getByRole('dialog').count()) === 0)
    await finger('touchStart', spot)
    await finger('touchMove', [spot[0] + 8, spot[1]])
    await page.waitForTimeout(700) // eslint-disable-line tests/no-waiting -- longer than a long press
    assert.equal(await page.getByRole('dialog').count(), 0, 'pointing slowly at a place must not open the menu')
    await finger('touchEnd')
    step('works with a finger; only a still press on the waveform opens the message’s menu')
  }

  const waveform = first.locator('.waveform')
  const box = await waveform.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  assert.ok(Math.abs(await audio('audio.currentTime') - 4) < 0.8)
  await page.mouse.move(box.x + box.width / 2, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.8, box.y + 10, {steps: 5})
  await shot('seeking')
  assert.ok(await audio('audio.currentTime') < 6, 'it moves only once let go')
  await page.mouse.up()
  await until('the new place', () => audio('audio.currentTime >= 6.3'))
  step('a tap or a drag on the waveform goes there')

  await slider.press('End')
  await second.getByRole('button', {name: 'Pause'}).waitFor()
  assert.equal(await audio('audio.playbackRate'), 3)
  assert.equal(await first.locator('.voice-time').innerText(), '0:08')
  step('goes on to the next voice message at the same speed')

  await second.getByRole('slider', {name: 'Playback speed'}).press('Home')
  const bar = page.getByRole('region', {name: 'Now playing'})
  assert.equal(await bar.count(), 0, 'the message itself is enough while it’s in view')
  const {event_id: aside} = await bob.sendTextMessage(roomId, 'about something else')
  await page.evaluate(ids => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, aside])
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const inThread = thread.getByRole('region', {name: 'Now playing'})
  await inThread.getByRole('button', {name: 'Pause'}).click()
  await shot('thread')
  await inThread.getByRole('button', {name: 'Play', exact: true}).click()
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  await second.getByRole('button', {name: 'Pause'}).waitFor()
  await until('the bar to go', async () => (await bar.count()) === 0)
  step('and with controls in a thread that opens over it')
  await page.evaluate(id => { location.hash = `#/room/${encodeURIComponent(id)}/threads` }, roomId)
  const threads = page.getByRole('region', {name: 'Threads', exact: true})
  await threads.waitFor()
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))))
  assert.equal(await bar.count(), 0, 'the controls would lie over what a panel shows first')
  await threads.getByRole('button', {name: 'Back to the conversation'}).click()
  await threads.waitFor({state: 'detached'})
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  const inList = page.locator('nav').getByRole('region', {name: 'Now playing'})
  await inList.waitFor()
  await shot('list')
  const before = await audio('audio.currentTime')
  await openRoom(page, /Elsewhere/)
  const inRoom = page.locator('main').getByRole('region', {name: 'Now playing'})
  await inRoom.waitFor()
  await shot('elsewhere')
  await until('it to play on', () => audio(`!audio.paused && audio.currentTime > ${before}`))
  await inRoom.getByRole('button', {name: 'Pause'}).click()
  assert.equal(await audio('audio.paused'), true)
  await inRoom.getByRole('link').click()
  await second.getByRole('button', {name: 'Play'}).waitFor()
  await until('the bar to go', async () => (await bar.count()) === 0)
  step('keeps playing outside the room, with controls there')

  const lockScreen = await page.evaluate(() => [navigator.mediaSession.metadata?.title, navigator.mediaSession.playbackState])
  assert.equal(lockScreen[1], 'paused')
  assert.match(lockScreen[0], /^bob/)
  step('the lock screen names the sender')
}

const record = async ({page, gate, alice, bob, roomId, step, shot}) => {
  const microphone = page.getByRole('button', {name: 'Record a voice message'})
  const send = page.getByRole('button', {name: 'Send voice message'})
  const bar = page.getByRole('group', {name: 'Voice message'})
  /** From here. Bob sent two of his own. */
  const received = () => bob.getRoom(roomId).getLiveTimeline().getEvents().filter(event => event.getSender() === alice.getUserId()).map(event => event.getContent()).filter(content => content.msgtype === 'm.audio')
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
  const speed = bar.locator('.speed')
  await speed.click()
  assert.equal(await speed.innerText(), '1×')
  await bar.getByRole('button', {name: 'Play'}).click()
  await bar.getByRole('button', {name: 'Pause'}).waitFor()
  await until('its sound to end', () => bar.getByRole('button', {name: 'Play'}).count())
  await bar.getByRole('button', {name: 'Play'}).click()
  await until('it to play again', () => page.evaluate(() => !window.testAudio.paused))
  const spot = await speed.boundingBox()
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2)
  await page.mouse.down()
  await page.mouse.move(spot.x + spot.width / 2 + 40, spot.y + spot.height / 2, {steps: 4})
  await shot('review-speed')
  await page.mouse.up()
  assert.deepEqual([await speed.innerText(), await page.evaluate(() => window.testAudio.playbackRate)], ['1.5×', 1.5])
  await shot('review')
  assert.equal(received().length, 0, 'nothing may be sent before asking')
  assert.ok(await page.evaluate(() => window.testStream.getTracks().every(track => track.readyState === 'ended')), 'the microphone must be off')
  await send.click()
  const [content] = await until('Bob to get it', () => received().length === 1 && received())
  assert.equal(content.info.mimetype, 'audio/ogg')
  assert.ok(content['org.matrix.msc3245.voice'])
  assert.ok(content.file?.key, 'it must be encrypted')
  const {duration, waveform} = content['org.matrix.msc1767.audio']
  assert.ok(duration >= 1200 && duration < 6000, `took ${duration} ms`) // 0:02 stands there from 1.5 seconds on, and the first tenth may be missing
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
  await own.getByRole('slider', {name: 'Playback speed'}).press('Home') // so that the next ones sound for twice as long as it takes to record them
  /** Sends one that stays on its way until the answer is called. */
  const recordHeld = async () => {
    const letGo = hold(gate, 'sendsHeld')
    await microphone.click()
    await recordedFor(2)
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

export const run = async world => {
  const {browserName, page, app, alice, signIn, unlock, step} = world
  await alice.createRoom({name: 'Elsewhere'})
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  await listen(world)
  // WebKit can't on Linux.
  if (await page.evaluate(() => globalThis.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus'))) await record(world)
  else assert.notEqual(browserName, 'chromium')

  const last = page.locator('.message:not(.mine) .voice').last()
  await last.getByRole('button', {name: 'Play'}).click()
  await last.getByRole('button', {name: 'Pause'}).waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await signOut(page)
  assert.equal(await page.evaluate(() => window.testAudio.paused), true)
  step('signing out ends the sound')
}
