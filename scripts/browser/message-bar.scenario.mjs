// The bar at a message under a mouse: a few emoji, more of them, an answer, one in a thread, and the menu.
import assert from 'node:assert/strict'
import {inConversation, openRoom, until} from './fixture.mjs'

export const everyFewHours = 'the same is in the menu'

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
  /** Whether a click on the button for the menu gets there. */
  const isMenuInReach = () => bar.locator('.more').evaluate(more => {
    const {x, y, width, height} = more.getBoundingClientRect()
    return [2, width - 2].every(at => document.elementFromPoint(x + at, y + height / 2) === more)
  })
  const away = () => page.mouse.move(5, 5)
  await page.evaluate(() => {
    window.heard = []
    addEventListener('pointermove', ({pointerType, buttons, screenX, screenY, target}) => {
      window.heard = [...window.heard.slice(-7), `${pointerType} ${buttons} at ${screenX},${screenY} on ${target.closest('.message') ? 'a message' : target.className || target.localName}`]
    }, true)
  })
  /** Like a hand, which goes on moving. A single move can come while the messages are on their way to another place, such as right after
   *  the window's size changed, and what only comes to be under a still mouse gets no bar. */
  const pointAt = async text => {
    const [message, tried] = [inConversation(page, text).first(), []]
    await until(`the bar at “${text}”`, async () => {
      const x = 5 + tried.length % 2
      await message.hover({position: {x, y: 5}})
      tried.push(x)
      return messageOf(text).first().locator('.message-bar').waitFor({timeout: 500}).then(() => true, () => false)
    }).catch(async error => { throw new Error(`${error.message}. The page heard of the mouse: ${await page.evaluate(() => window.heard.join(', '))}`) })
    if (tried.length > 1) step(`(the bar at “${text}” took ${tried.length} moves)`)
  }

  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme})
    for (const [name, width, height] of [['wide', 1200, 760], ['narrow', 390, 844]]) {
      await page.setViewportSize({width, height})
      for (const [whose, text] of [['theirs', 'the old map'], ['mine', 'behind the mill']]) {
        await pointAt(text)
        await shot(`${name}-${colorScheme}-${whose}`)
        await away()
      }
    }
  }
  await page.emulateMedia({colorScheme: 'light'})
  for (const text of ['the old map', 'behind the mill']) {
    await pointAt(text)
    await bar.locator('.tools').evaluate(tools => { for (let i = 0; i < 9; i++) tools.append(tools.lastElementChild.cloneNode(true)) })
    assert.ok(await isMenuInReach(), 'the menu stays in reach, whatever extensions add')
    assert.equal(await page.locator('.timeline').evaluate(all => all.scrollWidth - all.clientWidth), 0)
    await shot(`many-${text.replaceAll(' ', '-')}`)
    await away()
  }
  await page.setViewportSize({width: 390, height: 260})
  await until('the message to be right under the day', () => messageOf('the old map').evaluate(message => {
    const [timeline, day] = [message.closest('.timeline'), document.querySelector('.day')]
    const away = message.getBoundingClientRect().top - day.getBoundingClientRect().bottom
    timeline.scrollTop += away
    return Math.abs(away) < 2
  }))
  await pointAt('the old map')
  await shot('under-the-day')
  assert.ok(await isMenuInReach(), 'over the day that stays at the top')
  await away()
  step('it stays inside the conversation, and over the day at its top')
  await page.setViewportSize({width: 1200, height: 760})
  await until('no bar without the mouse', async () => await bar.count() === 0)
  await pointAt('the old map')
  assert.deepEqual(await bar.getByRole('button').evaluateAll(all => all.map(each => each.getAttribute('aria-label'))),
    ['React with 👍', 'React with ❤️', 'React with 😂', 'React', 'Reply', 'Reply in a thread', 'Message options'])
  const box = page.getByLabel('Message', {exact: true})
  await box.fill('')
  await page.keyboard.type('Can you')
  await bar.getByRole('button', {name: 'React with ❤️'}).click()
  await messageOf('the old map').getByRole('button', {name: '❤️ 1'}).waitFor()
  await until('Bob to get it', () => bob.getRoom(roomId).relations.getChildEventsForEvent(map, 'm.annotation', 'm.reaction')?.getRelations().length === 1)
  await bar.locator('[aria-pressed=true]').waitFor()
  await page.keyboard.type(' bring it?')
  assert.equal(await box.inputValue(), 'Can you bring it?', 'what someone is typing goes on')
  await box.fill('')
  await bar.locator('[aria-pressed=true]').click()
  await messageOf('the old map').getByRole('button', {name: '❤️ 1'}).waitFor({state: 'detached'})
  await until('the bar to go with its message', async () => await bar.count() === 0)
  await page.mouse.down()
  await page.mouse.up()
  step('one click on an emoji reacts, and another takes that back. What moves under the mouse then gets no bar, or a double click would be for two messages')

  /** After the fast ones, another reaction is clicked once. When Bob has that, he has what was sent before it. */
  const trials = [[2, 0, '🍎'], [4, 40, '🍐'], [3, 60, '🍊'], [2, 90, '🍋'], [4, 20, '🍇'], [2, 40, '🍓']]
  for (const key of ['😂', ...trials.map(([,, marker]) => marker)]) await bob.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: map, key}})
  const chipOf = key => messageOf('the old map').locator('.reactions .chip', {hasText: key})
  await chipOf('🍓').waitFor()
  const forBob = key => bob.getRoom(roomId).relations.getChildEventsForEvent(map, 'm.annotation', 'm.reaction')?.getRelations()
    .filter(({event}) => event.content['m.relates_to']?.key === key && !event.unsigned?.redacted_because).length
  let isMine = false
  for (const [clicks, pause, marker] of trials) {
    await chipOf('😂').evaluate(async (element, [clicks, pause]) => {
      for (let i = 0; i < clicks; i++) {
        element.click()
        await new Promise(resolve => setTimeout(resolve, pause)) // eslint-disable-line tests/no-waiting -- as fast as somebody clicks
      }
    }, [clicks, pause])
    if (clicks % 2) isMine = !isMine
    await chipOf(marker).click()
    await until('Bob to get the reaction after those', () => forBob(marker) === 2)
    await until(`Bob to see ${isMine ? 'both' : 'only his own'} after ${clicks} clicks`, () => forBob('😂') === (isMine ? 2 : 1))
    await messageOf('the old map').getByRole('button', {name: `😂 ${isMine ? 2 : 1}`}).waitFor()
  }
  step('after very fast clicks on a reaction, the last one counts, here and for others')

  await pointAt('the old map')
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
  await pointAt('the old map')
  await bar.getByRole('button', {name: 'Reply', exact: true}).click()
  await page.getByText(/^Replying to/).waitFor()
  await page.keyboard.type('Bring it!')
  await page.getByRole('button', {name: 'Send'}).click()
  await messageOf('Bring it!').getByText('the old map').waitFor()
  step('all emoji and an answer are one click away, and typing goes on in the text box')

  await pointAt('the old map')
  await bar.getByRole('button', {name: 'Reply in a thread'}).dblclick({delay: 20})
  const thread = page.getByRole('region', {name: 'Thread'})
  await thread.locator('textarea:focus').waitFor()
  assert.equal(await box.inputValue(), '')
  await page.keyboard.type('Is it readable?')
  await thread.getByRole('button', {name: 'Send'}).click()
  await thread.locator('.message.mine[data-status=sent]', {hasText: 'Is it readable?'}).hover()
  await thread.getByRole('button', {name: 'Reply', exact: true}).waitFor()
  assert.equal(await thread.getByRole('button', {name: 'Reply in a thread'}).count(), 0, 'it’s in one already')
  await shot('in-thread')
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  await thread.waitFor({state: 'detached'})
  await pointAt('the old map')
  await bar.locator('.more').click()
  await page.getByRole('dialog', {name: 'Message options'}).getByRole('button', {name: 'Reply in a thread'}).dblclick({delay: 20})
  await thread.locator('textarea:focus').waitFor()
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  await messageOf('the old map').getByText('1 reply').waitFor()
  step('so is an answer in a thread, where typing goes on, also after a double click, and which has no threads of its own')

  await pointAt('the old map')
  await bar.getByRole('button', {name: 'Message options'}).click()
  await page.getByRole('dialog', {name: 'Message options'}).getByRole('button', {name: 'Reply', exact: true}).waitFor()
  await page.keyboard.press('Escape')
  await away()
  await until('it to go with the mouse', async () => await bar.count() === 0)
  await inConversation(page, 'behind the mill').tap()
  assert.equal(await bar.count(), 0, 'a finger has the menu')
  step('the rest is in the menu, and a finger sees no bar')
}
