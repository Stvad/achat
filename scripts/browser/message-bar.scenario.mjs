// The bar at a message under a mouse: a few emoji, more of them, an answer, and the menu.
import assert from 'node:assert/strict'
import {inConversation, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await bob.sendTextMessage(roomId, 'this is what we’re driving five hours for')
  const {event_id: map} = await bob.sendTextMessage(roomId, 'Also, I found the old map')
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'the old map').waitFor()
  await page.getByLabel('Message', {exact: true}).fill('It has the path behind the mill, which isn’t in any of the new ones. We could try that on Saturday if it’s dry')
  await page.getByRole('button', {name: 'Send'}).click()
  await page.locator('.message.mine[data-status=sent]').waitFor()
  const messageOf = text => page.locator('.message', {hasText: text})
  const bar = page.locator('.message-bar')
  const away = () => page.mouse.move(5, 5)

  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme})
    for (const [name, width, height] of [['wide', 1200, 760], ['narrow', 390, 844]]) {
      await page.setViewportSize({width, height})
      for (const [whose, text] of [['theirs', 'the old map'], ['mine', 'behind the mill']]) {
        await inConversation(page, text).hover()
        await shot(`${name}-${colorScheme}-${whose}`)
        await away()
      }
    }
  }
  await page.emulateMedia({colorScheme: 'light'})
  await page.setViewportSize({width: 1200, height: 760})

  await until('no bar without the mouse', async () => await bar.count() === 0)
  await inConversation(page, 'the old map').hover()
  await bar.waitFor()
  assert.deepEqual(await bar.getByRole('button').evaluateAll(all => all.map(each => each.getAttribute('aria-label'))),
    ['React with 👍', 'React with ❤️', 'React with 😂', 'React', 'Reply', 'Message options'])
  await bar.getByRole('button', {name: 'React with ❤️'}).click()
  await messageOf('the old map').getByRole('button', {name: '❤️ 1'}).waitFor()
  await until('Bob to get it', () => bob.getRoom(roomId).relations.getChildEventsForEvent(map, 'm.annotation', 'm.reaction')?.getRelations().length === 1)
  await bar.locator('[aria-pressed=true]').waitFor()
  await bar.locator('[aria-pressed=true]').click()
  await messageOf('the old map').getByRole('button', {name: '❤️ 1'}).waitFor({state: 'detached'})
  await until('the bar to go with its message', async () => await bar.count() === 0)
  await page.mouse.down()
  await page.mouse.up()
  step('one click on an emoji reacts, and another takes that back. What moves under the mouse then gets no bar, or a double click would be for two messages')

  await inConversation(page, 'the old map').hover()
  await bar.getByRole('button', {name: 'React', exact: true}).click()
  await page.locator('input:focus').waitFor()
  await page.keyboard.type('tada')
  await page.getByRole('dialog', {name: 'React'}).getByRole('button', {name: /🎉|party popper/i}).click()
  await messageOf('the old map').getByRole('button', {name: '🎉 1'}).waitFor()
  await messageOf('the old map').getByRole('button', {name: '🎉 1'}).hover()
  await page.getByRole('tooltip').waitFor()
  assert.equal(await bar.count(), 0, 'it would lie over who reacted')
  await page.getByRole('tooltip').evaluate(tip => Promise.all(tip.getAnimations().map(({finished}) => finished)).then(() => {}))
  await shot('who')
  await inConversation(page, 'the old map').hover()
  await bar.getByRole('button', {name: 'Reply'}).click()
  await page.getByText(/^Replying to/).waitFor()
  await page.keyboard.type('Bring it!')
  await page.getByRole('button', {name: 'Send'}).click()
  await messageOf('Bring it!').getByText('the old map').waitFor()
  step('all emoji and an answer are one click away, and typing goes on in the text box')

  await inConversation(page, 'the old map').first().hover()
  await bar.getByRole('button', {name: 'Message options'}).click()
  await page.getByRole('dialog', {name: 'Message options'}).getByRole('button', {name: 'Reply', exact: true}).waitFor()
  await page.keyboard.press('Escape')
  await away()
  await until('it to go with the mouse', async () => await bar.count() === 0)
  await inConversation(page, 'behind the mill').tap()
  assert.equal(await bar.count(), 0, 'a finger has the menu')
  step('the rest is in the menu, and a finger sees no bar')
}
