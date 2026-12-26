// Listening to voice messages: speed, seeking, going on to the next one and leaving the room.
import assert from 'node:assert/strict'
import {openRoom, sendVoice, until} from './fixture.mjs'

/** Keeps hold of the one audio element, which is never in the page. */
export const prepare = context => context.addInitScript(() => {
  const {play} = HTMLMediaElement.prototype
  HTMLMediaElement.prototype.play = function () {
    window.testAudio = this
    return play.call(this)
  }
})

export const run = async ({browserName, page, context, app, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: other} = await alice.createRoom({name: 'Elsewhere'})
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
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
  assert.equal(await page.locator('.speed-readout').count(), 0)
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
    await page.waitForTimeout(700) // longer than a long press
    assert.equal(await page.getByRole('dialog').count(), 0, 'holding the speed must not open the message’s menu')
    await finger('touchMove', [cx + 16, cy])
    await finger('touchEnd')
    assert.deepEqual(await speedNow(), ['1.3×', 1.3])
    step('works with a finger, without opening the message’s menu')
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
  assert.ok(other)

  const lockScreen = await page.evaluate(() => [navigator.mediaSession.metadata?.title, navigator.mediaSession.playbackState])
  assert.equal(lockScreen[1], 'paused')
  assert.match(lockScreen[0], /^bob/)
  await second.getByRole('button', {name: 'Play'}).click()
  await second.getByRole('button', {name: 'Pause'}).waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Sign out'}).click()
  await page.getByLabel('Server').waitFor()
  assert.equal(await audio('audio.paused'), true)
  step('the lock screen names the sender, and signing out ends the sound')
}
