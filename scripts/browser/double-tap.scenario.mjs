// Tapping a message twice reacts with the default emoji, and again takes that back. Which one that is gets chosen in Settings.
import assert from 'node:assert/strict'
import {onScreen, openRoom, openSettings, sendInThread, sky, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, roomId, browserName, signIn, unlock, step, shot}) => {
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
  await page.evaluate(() => {
    Object.assign(window, {taps: [], popped: []})
    addEventListener('pointerdown', ({timeStamp, pointerType}) => window.taps.push({timeStamp, pointerType}), true)
    new MutationObserver(() => document.querySelectorAll('.popped').forEach(({textContent}) => { if (window.popped.at(-1) !== textContent) window.popped.push(textContent) }))
      .observe(document.body, {subtree: true, childList: true})
  })
  /** WebKit makes no pointer events of Playwright's touches. */
  const tapAt = (x, y) => (browserName === 'chromium' ? page.touchscreen.tap(x, y) : page.evaluate(([clientX, clientY]) => {
    for (const type of ['pointerdown', 'pointerup']) document.elementFromPoint(clientX, clientY).dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, isPrimary: true, pointerId: 9, pointerType: 'touch', clientX, clientY}))
  }, [x, y]))
  /** Again if this computer was too slow for a double tap, which then did nothing. */
  const tapTwice = async where => {
    await onScreen(where)
    await until('two taps, one soon after the other', async () => {
      const {x, y, width, height} = await where.boundingBox()
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 450))) // eslint-disable-line tests/no-waiting -- only time ends the row of taps before
      await Promise.all([tapAt(x + width / 2, y + height / 2), tapAt(x + width / 2, y + height / 2)])
      const [first, second] = await page.evaluate(() => window.taps.slice(-2))
      assert.deepEqual([first.pointerType, second.pointerType], ['touch', 'touch'])
      return second.timeStamp - first.timeStamp < 350
    })
  }
  const text = row.getByText('I passed the exam')

  await tapTwice(text)
  await chip('❤️').waitFor()
  await until('Bob to see the heart', () => reactions().includes('❤️'))
  assert.deepEqual(await page.evaluate(() => window.popped), ['❤️'])
  assert.equal(await page.evaluate(() => getSelection().toString()), '')
  await page.locator('.popped').waitFor({state: 'detached'})
  await shot('heart')
  await tapTwice(text)
  await chip('❤️').waitFor({state: 'detached'})
  await until('the heart to go', () => !reactions().length)
  assert.deepEqual(await page.evaluate(() => window.popped), ['❤️'], 'nothing pops up when it’s taken back')
  step('a double tap reacts with a heart, and another one takes it back')

  await tapTwice(page.getByRole('button', {name: 'Open lake.png'}))
  assert.equal(await page.locator('.conversation .message .chip.mine').count(), 0)
  await page.goto(`${app}/#/`)
  step('a picture keeps its taps')

  const settings = await openSettings(page)
  const section = settings.getByRole('region', {name: 'Default reaction'})
  await section.scrollIntoViewIfNeeded()
  await shot('setting')
  await section.getByRole('button', {name: 'Change'}).click()
  const picker = page.getByRole('dialog', {name: 'Default reaction'})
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
  await page.evaluate(() => { window.taps ??= []; addEventListener('pointerdown', ({timeStamp, pointerType}) => window.taps.push({timeStamp, pointerType}), true) })
  await tapTwice(answer.getByText('With a B, even'))
  await chip('👍', answer).waitFor()
  step('also in a thread')

  await page.setViewportSize({width: 1280, height: 800})
  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  await text.dblclick()
  assert.equal(await chip('👍').count(), 0, 'a mouse selects a word that way')
  await page.getByLabel('Message', {exact: true}).first().focus()
  await page.keyboard.press('ArrowUp')
  await until('that message to be selected', async () => {
    if (await row.evaluate(element => element.contains(document.activeElement) || element === document.activeElement)) return true
    await page.keyboard.press('ArrowUp')
    return false
  })
  await page.keyboard.press('Shift+R')
  await until('Bob to see the thumb', () => reactions().includes('👍'))
  step('with a keyboard it’s ⇧R, and a mouse has two clicks for selecting words')

  await openSettings(page)
  await section.getByRole('button', {name: 'Turn off'}).click()
  await section.getByText('does nothing').waitFor()
  await shot('off')
  step('it can be turned off')
}
