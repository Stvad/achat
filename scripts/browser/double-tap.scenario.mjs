// Tapping a message twice reacts with the default emoji, and again takes that back. Which one that is gets chosen in Settings.
// And a finger that stays.
import assert from 'node:assert/strict'
import {onScreen, openRoom, openSettings, sendInThread, sky, until} from './fixture.mjs'

export const everyFewHours = 'a reaction too many can be taken back, and what a held finger opens shows at once'

export const run = async ({page, app, alice, bob, roomId, browserName, signIn, unlock, step, shot}) => {
  // Playwright's WebKit doesn't say that it can be touched, as Safari does on a phone.
  if (browserName === 'webkit') await page.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', {value: 5}))
  await page.addInitScript(() => {
    Object.assign(window, {taps: [], popped: []})
    for (const type of ['pointerdown', 'pointerup']) addEventListener(type, ({timeStamp, pointerType}) => window.taps.push({type, timeStamp, pointerType}), true)
    new MutationObserver(changes => changes.forEach(({addedNodes}) => addedNodes.forEach(node => { if (node.className === 'popped') window.popped.push(node.textContent) })))
      .observe(document, {subtree: true, childList: true})
  })
  await page.goto(app)
  await signIn()
  await unlock()
  const {event_id: id} = await bob.sendTextMessage(roomId, 'I passed the exam')
  const {content_uri: url} = await bob.uploadContent(await sky(page, 200), {type: 'image/png', name: 'lake.png'})
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: 'lake.png', url, info: {w: 400, h: 300, mimetype: 'image/png'}})
  await sendInThread(bob, roomId, id, 'With a B, even')
  await openRoom(page, /Secret plans/)
  const reactions = (to = id) => bob.getRoom(roomId).relations.getChildEventsForEvent(to, 'm.annotation', 'm.reaction')?.getRelations()
    .filter(event => !event.isRedacted() && event.getSender() === alice.getUserId()).map(event => event.getRelation().key) ?? []
  const row = page.locator('.conversation .message', {hasText: 'I passed the exam'})
  const chip = (key, where = row) => where.getByRole('button', {name: new RegExp(`^${key} \\d`)})
  /** WebKit makes no pointer events of Playwright's touches. */
  const tapAt = (x, y) => (browserName === 'chromium' ? page.touchscreen.tap(x, y) : page.evaluate(([clientX, clientY]) => {
    for (const type of ['pointerdown', 'pointerup']) document.elementFromPoint(clientX, clientY).dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, isPrimary: true, pointerId: 9, pointerType: 'touch', clientX, clientY}))
  }, [x, y]))
  /** Again if this computer was too slow for quick taps, which then did nothing. */
  const tapQuickly = async (where, times = 2, share = .5) => {
    await onScreen(where)
    await until(`${times} taps, one soon after the other`, async () => {
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 450))) // eslint-disable-line tests/no-waiting -- only time ends the row of taps before
      const before = await page.evaluate(() => window.taps.length)
      const {x, y, width, height} = await where.boundingBox()
      for (let i = 0; i < times; i++) await tapAt(x + width * share, y + height / 2)
      const taps = await page.evaluate(before => window.taps.slice(before), before)
      assert.deepEqual(taps.map(({type, pointerType}) => `${pointerType} ${type}`), Array.from({length: times}, () => ['touch pointerdown', 'touch pointerup']).flat())
      const waits = taps.flatMap(({timeStamp}, i) => (i > 0 && i % 2 === 0 ? [timeStamp - taps[i - 1].timeStamp] : []))
      return waits.every(ms => ms < 400)
    })
  }
  const text = row.getByText('I passed the exam')
  // What's still to come moves the text, and then the taps would hit the picture below it.
  await page.getByRole('button', {name: 'Open lake.png'}).waitFor()
  await row.getByRole('link', {name: /1 reply/}).waitFor()

  await tapQuickly(text)
  await chip('❤️').waitFor()
  await until('Bob to see the heart', () => reactions().includes('❤️'))
  assert.deepEqual(await page.evaluate(() => window.popped), ['❤️'])
  assert.equal(await page.evaluate(() => getSelection().toString()), '')
  await page.locator('.popped').waitFor({state: 'detached'})
  await shot('heart')
  await tapQuickly(text)
  await chip('❤️').waitFor({state: 'detached'})
  await until('the heart to go', () => !reactions().length)
  assert.deepEqual(await page.evaluate(() => window.popped), ['❤️'], 'nothing pops up when it’s taken back')
  step('a double tap reacts with a heart, and another one takes it back')

  await tapQuickly(page.getByRole('button', {name: 'Open lake.png'}))
  assert.equal(await page.locator('.conversation .message .chip.mine').count(), 0)
  await page.goto(`${app}/#/`)
  step('a picture keeps its taps')

  const settings = await openSettings(page)
  const section = settings.getByRole('region', {name: 'Default reaction'})
  await section.scrollIntoViewIfNeeded()
  await shot('setting')
  await section.getByRole('button', {name: 'Change'}).click()
  const picker = page.getByRole('dialog', {name: 'Default reaction'})
  await picker.getByLabel('Search emoji').waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.localName), 'div', 'the search has the focus only when somebody taps it, or a phone shows its keyboard')
  await picker.getByLabel('Search emoji').fill('thumbs up')
  await shot('choosing')
  await picker.getByRole('button', {name: 'thumbs up', exact: true}).click()
  await section.getByText('react with 👍').waitFor()
  await page.reload()
  await section.getByText('react with 👍').waitFor()
  step('another emoji can be chosen, and stays')

  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  await row.getByRole('link', {name: /1 reply/}).click()
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const answer = thread.locator('.message', {hasText: 'With a B, even'})
  await tapQuickly(answer.getByText('With a B, even'))
  await chip('👍', answer).waitFor()
  step('also in a thread')

  await page.goto(`${app}/#/`)
  const {event_id: short} = await bob.sendTextMessage(roomId, 'ok')
  await openRoom(page, /Secret plans/)
  const newest = page.locator(`.conversation .message[data-event="${short}"]`)
  await tapQuickly(newest.getByText('ok'), 5)
  await chip('👍', newest).waitFor()
  await until('Bob to see it', () => reactions(short).includes('👍'))
  await text.dblclick()
  await tapQuickly(newest.getByText('ok'))
  await until('it to go', () => !reactions(short).length)
  assert.deepEqual(reactions(), [], 'a mouse selects a word that way')
  step('more quick taps change nothing, though the reaction comes under the finger, and nor do two clicks')

  await page.goto(`${app}/#/`)
  await openSettings(page)
  await section.getByRole('button', {name: 'Turn off'}).click()
  await section.getByText('does nothing').waitFor()
  await shot('off')
  step('it can be turned off')

  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  await bob.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '👏'}})
  await onScreen(chip('👏'))
  await chip('👏').click()
  await until('Bob to see the applause', () => reactions().includes('👏'))
  await chip('👏').hover()
  const tip = page.getByRole('tooltip')
  await tip.getByText(/^bob-\S+, You$/).waitFor()
  const [names, view] = [await tip.boundingBox(), page.viewportSize()]
  assert.ok(names.x >= 0 && names.y >= 0 && names.x + names.width <= view.width && names.y + names.height <= view.height, 'the names must fit the screen')
  await text.hover()
  await tip.waitFor({state: 'detached'})
  step('a pointer over a reaction shows who it’s from')

  if (browserName !== 'chromium') return // the only one that lets a test hold a real finger on the screen, which also makes the browser send a click when it lifts
  const devtools = await page.context().newCDPSession(page)
  /** Until `opened` is there, and what the browser makes of the lifted finger has happened. */
  const holdFinger = async (on, opened) => {
    await onScreen(on)
    const {x, y, width, height} = await on.boundingBox()
    await devtools.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x + Math.min(width / 2, 100), y: y + Math.min(height / 2, 20)}]})
    await opened.waitFor()
    await devtools.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.ok(await opened.isVisible(), 'lifting the finger must not close the menu')
  }
  const closes = async sheet => {
    await page.keyboard.press('Escape')
    await sheet.waitFor({state: 'detached'})
  }
  await page.goto(`${app}/#/`)
  const ofRoom = page.getByRole('dialog', {name: 'Room options'})
  await holdFinger(page.getByRole('link', {name: /Secret plans/}), ofRoom)
  assert.ok(!page.url().includes('room'), 'a long press must not open the room')
  await closes(ofRoom)

  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.location', body: 'Big Ben', geo_uri: 'geo:51.5007,-0.1246;u=35'})
  await openRoom(page, /Secret plans/)
  const ofMessage = page.getByRole('dialog', {name: 'Message options'})
  await holdFinger(text, ofMessage)
  assert.deepEqual(reactions(), ['👏'], 'nor press what appeared under it')
  await closes(ofMessage)
  const who = page.getByRole('dialog', {name: 'Who reacted'})
  await holdFinger(chip('👏'), who)
  await who.getByText(/👏\s*bob-\S+, You/).waitFor()
  assert.deepEqual(reactions(), ['👏'], 'nor take the reaction back')
  await closes(who)
  const place = page.locator('.message a.place')
  await holdFinger(place, ofMessage)
  await ofMessage.getByRole('button', {name: 'Copy coordinates'}).waitFor()
  assert.equal(page.context().pages().length, 1, 'holding a place must not open the map')
  step('holding a finger on a room, a message, a reaction or a place shows what there is to it, and lifting it does nothing more')
}
