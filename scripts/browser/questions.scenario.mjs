// What a browser does with a question of achat's (src/app/ask.tsx): where the focus goes, what closes it, and that nothing under it gets what was meant for it.
import assert from 'node:assert/strict'
import {answer, inConversation, menuOf, openRoom, shotInBothColours, until} from './fixture.mjs'

export const everyFewHours = 'what the browser does with a question: unit tests have the rest'

export const run = async ({page, app, alice, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const mine = page.locator('.bubble', {hasText: 'see you at eight'}) // and not the menu, which says it too
  const box = page.getByLabel('Message', {exact: true})
  await box.fill('see you at eight')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await mine.waitFor()
  await until('Alice to get it', () => alice.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'see you at eight'))

  const question = page.locator('.question')
  const focused = () => page.evaluate(() => document.activeElement.textContent)
  const ask = async () => {
    const menu = await menuOf(page, 'see you at eight')
    await menu.getByRole('button', {name: 'Delete for everyone'}).click()
    await page.locator('.question:not([data-settling])').waitFor() // until then it takes nothing, not even Enter
  }
  /** With the menu that it lay over. */
  const isGone = () => until('no sheet to be left', async () => await page.locator('dialog[open]').count() === 0)
  await ask()
  await shotInBothColours(page, shot, 'phone')
  assert.equal(await focused(), 'Cancel', 'what can’t be undone waits for a press of its own')
  await page.keyboard.press('Escape')
  await isGone()
  await ask()
  await until('a tap outside not to be the second half of the one before', async () => {
    await page.mouse.click(195, 30)
    return await question.count() === 0
  })
  await ask()
  await page.goBack()
  await isGone()
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  await openRoom(page, /Secret plans/)
  await mine.waitFor()
  step('Escape, a tap outside and going back are a no')

  await page.setViewportSize({width: 1280, height: 800})
  await box.click()
  await box.pressSequentially('half a')
  await page.keyboard.press('Shift+Escape') // mark all as read, which has nothing to ask while nothing is unread
  assert.equal(await question.count(), 0)
  await alice.sendTextMessage(roomId, 'and bring the tent')
  await inConversation(page, 'and bring the tent').waitFor()
  await ask()
  await shotInBothColours(page, shot, 'computer')
  await page.keyboard.press('Enter')
  await isGone()
  await mine.waitFor()
  await box.click()
  await box.press('End')
  await page.keyboard.type(' sentence')
  assert.equal(await box.inputValue(), 'half a sentence')
  step('Enter on “Cancel” deletes nothing')

  await page.setViewportSize({width: 320, height: 170})
  await ask()
  const [title, yes] = [question.getByRole('heading'), question.getByRole('button', {name: 'Delete for everyone'})]
  await until('the title and the buttons to be in sight, in a window too low for all of it', async () => {
    const [top, bottom] = [await title.boundingBox(), await yes.boundingBox()]
    return top.y >= 0 && bottom.y + bottom.height <= 170
  })
  await shot('low')
  await page.keyboard.press('Escape')
  await isGone()
  await page.setViewportSize({width: 1280, height: 800})
  step('a low window begins with what it’s about, and has the buttons in sight')

  await ask()
  assert.match(await answer(page, 'Delete for everyone'), /^Delete this message for everyone\?/)
  await isGone()
  await mine.waitFor({state: 'detached'})
  step('and its button does it')
}
