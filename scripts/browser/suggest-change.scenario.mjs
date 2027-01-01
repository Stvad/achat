// Somebody suggests a change to an extension that their conversation has: Claude gets it with the code, and the answer,
// from the same sender as the version before, updates it there.
import assert from 'node:assert/strict'
import {markOfRoom} from '../../shared/workshop.ts'
import {encryption, openRoom, until} from './fixture.mjs'

export const everyFewHours = 'that exactly what’s shown is sent, and where to, has fast tests (pointing.test.tsx)'

const cake = words => `/**
 * @name Birthday cake
 * @description Shows a small cake below every message.
 */
export default ({messageExtrasFacet, React: {createElement: h}}) => messageExtrasFacet.of({
  id: 'birthday-cake/cake',
  place: 'below',
  Component: () => h('small', null, '${words}'),
})
// End`

export const run = async ({page, app, alice, bob, signIn, unlock, answers, step, shot}) => {
  const {room_id: requests} = await bob.createRoom({name: 'Requests', invite: [alice.getUserId()]})
  await alice.joinRoom(requests)
  answers.set('/claude/workshop', JSON.stringify({room: await markOfRoom(requests)}))
  const {room_id: garden} = await alice.createRoom({name: 'Garden club', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(garden)
  await page.goto(app)
  await signIn()
  await unlock()
  const write = (words, code) => bob.sendTextMessage(requests, `${words}\n\n\`\`\`\n${code}\n\`\`\``)
  const mine = page.getByRole('region', {name: 'Your extensions'})
  const panel = page.getByRole('region', {name: 'Extensions', exact: true})
  await write('A cake.', cake('🎂 a cake'))
  await openRoom(page, /Requests/)
  await page.getByRole('button', {name: 'Look at this extension'}).click()
  await mine.getByLabel('For everybody in a conversation').check()
  await mine.getByRole('button', {name: 'Another conversation'}).click()
  await page.getByRole('button', {name: /Garden club/}).last().click()
  await page.locator('[data-settling]').waitFor({state: 'detached'})
  await mine.getByRole('button', {name: 'Offer it'}).click()
  await panel.getByRole('status').getByText('On.', {exact: true}).waitFor()

  const suggest = panel.getByRole('button', {name: 'Suggest a change'})
  await suggest.scrollIntoViewIfNeeded()
  await shot('button')
  await suggest.click()
  const sheet = page.getByRole('dialog', {name: 'Suggest a change'})
  await sheet.getByText('This is sent to “Requests”').waitFor()
  await sheet.getByLabel('What should be different?').fill('candles on it')
  await shot('suggesting')
  const request = await sheet.locator('pre').innerText()
  assert.ok(request.includes(cake('🎂 a cake')), request)
  assert.ok(!request.includes('Garden club'), request)
  await page.keyboard.press('Escape')
  await sheet.waitFor({state: 'detached'})
  await suggest.click()
  assert.equal(await sheet.getByLabel('What should be different?').inputValue(), 'candles on it', 'what was written is still there')
  await sheet.locator('[data-settling]').waitFor({state: 'detached'})
  await sheet.getByRole('button', {name: 'Send'}).click()
  await until('the request to arrive', async () => bob.getRoom(requests).getLiveTimeline().getEvents().some(sent => sent.getContent().body?.trim() === request.trim()))
  await page.locator('.message.mine', {hasText: 'candles on it'}).waitFor()
  await shot('sent')
  step('the wish goes to Claude with the code of the extension, exactly as shown')

  await write('Now with candles.', cake('🕯️ with candles'))
  const update = page.getByRole('button', {name: 'Update “Birthday cake” in “Garden club”'})
  await update.waitFor()
  await update.scrollIntoViewIfNeeded()
  await shot('answer')
  await update.click()
  await mine.getByText('It takes the place of the one with this name that’s there').waitFor()
  await page.locator('[data-settling]').waitFor({state: 'detached'})
  await mine.getByRole('button', {name: 'Update', exact: true}).click()
  await panel.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await until('the new version to be there', async () => (await panel.locator('pre').allInnerTexts()).some(code => code.includes('with candles')))
  step('the answer updates it in the conversation')
}
