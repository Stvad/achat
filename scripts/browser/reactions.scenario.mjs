// Reacting to a message, taking it back, and seeing who reacted.
import assert from 'node:assert/strict'
import {menuOf, openRoom, pressLong, until} from './fixture.mjs'

export const run = async ({page, app, refuseOnce, refusing, alice, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const {event_id: id} = await bob.sendTextMessage(roomId, 'I passed the exam')
  const row = page.locator('.message', {hasText: 'I passed the exam'})
  await row.waitFor()
  const reactions = () => bob.getRoom(roomId).relations.getChildEventsForEvent(id, 'm.annotation', 'm.reaction')?.getRelations()
    .filter(event => !event.isRedacted()).map(event => `${event.getSender() === alice.getUserId() ? 'alice' : 'bob'} ${event.getRelation().key}`).sort() ?? []
  const chip = key => row.getByRole('button', {name: new RegExp(`^${key} \\d`)})

  const menu = await menuOf(page, 'I passed the exam')
  await shot('menu')
  await menu.getByRole('button', {name: 'React with ❤️'}).click()
  await until('Bob to see the heart', () => reactions().includes('alice ❤️'))
  await chip('❤️').waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  step('a quick reaction is two touches away')

  await until('the list of all emoji, before anyone asks for it', () => page.evaluate(() =>
    performance.getEntriesByType('resource').some(({name, responseEnd}) => name.includes('/EmojiPicker-') && responseEnd > 0)))
  refuseOnce('/EmojiPicker-') // as after a deploy, which takes the file away
  await (await menuOf(page, 'I passed the exam')).getByRole('button', {name: 'More emoji'}).click()
  await page.getByRole('button', {name: 'grinning face', exact: true}).waitFor()
  await shot('picker')
  await page.getByLabel('Search emoji').fill('party')
  await page.getByRole('button', {name: 'party popper'}).click()
  await until('Bob to see the party', () => reactions().includes('alice 🎉'))
  assert.ok(refusing(), 'the list must not be asked for again')
  refuseOnce(null)
  step('any emoji can be found by searching, also when a deploy took the list off the server')

  await bob.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '👏'}})
  await chip('👏').click()
  await until('Bob to see the applause', () => reactions().includes('alice 👏'))
  await chip('👏').and(page.getByRole('button', {name: '👏 2'})).waitFor()
  await chip('❤️').click()
  await until('the heart to go', () => !reactions().includes('alice ❤️'))
  await chip('❤️').waitFor({state: 'detached'})
  assert.deepEqual(reactions(), ['alice 🎉', 'alice 👏', 'bob 👏'].sort())
  step('tapping a reaction adds yours or takes it back')

  await pressLong(page, chip('👏'))
  const who = page.getByRole('dialog', {name: 'Who reacted'})
  await who.getByText(/👏\s*bob-\S+, You/).waitFor()
  await shot('who')
  await page.keyboard.press('Escape')
  assert.ok(reactions().includes('alice 👏'), 'holding must not take the reaction back')
  step('holding a reaction shows who reacted')
}
