// An extension that a friend sent: what it is comes first, with room to read it, and one question says for whom it is.
import assert from 'node:assert/strict'
import {encryption, inConversation, isBesideRooms, openRoom, until} from './fixture.mjs'

const CODE = `/**
 * @name Birthday cake
 * @description Shows a small cake below every message that says happy birthday.
 */
export default ({messageExtrasFacet, React: {createElement: h}}) => [
  messageExtrasFacet.of({
    id: 'birthday-cake/cake',
    place: 'below',
    Component: ({message}) => {
      const isWish = /happy birthday/i.test(message.body)
      return isWish ? h('small', null, '🎂 cake for everyone') : null
    },
  }),
]
// End`
const WIDE = {width: 1440, height: 900}
const NARROW = {width: 390, height: 844}

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Robin')
  const [{room_id: garden}, {room_id: picnic}] = [
    await bob.createRoom({name: 'Garden club', invite: [alice.getUserId()], initial_state: [encryption]}), await alice.createRoom({name: 'Picnic', invite: [bob.getUserId()]}),
  ]
  await alice.joinRoom(garden)
  await bob.joinRoom(picnic)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Garden club/)
  await bob.sendTextMessage(garden, 'happy birthday, June!')
  await inConversation(page, 'happy birthday, June!').waitFor()
  await bob.sendTextMessage(garden, `Here is the one with the cake.\n\n\`\`\`\n${CODE}\n\`\`\``)
  const look = page.getByRole('button', {name: 'Look at this extension'})
  await look.waitFor()
  const mine = page.getByRole('region', {name: 'Your extensions'})
  const turnOn = mine.getByRole('button', {name: 'Turn on'})
  const focused = () => page.evaluate(() => document.activeElement.textContent)
  const isUsable = () => until('what has just come to take taps', async () => await page.locator('[data-settling]').count() === 0)

  await page.setViewportSize(WIDE)
  await look.focus()
  await page.keyboard.press('Enter')
  await isBesideRooms(page, 'Your extensions')
  await until('the focus to be on its name', async () => await focused() === '“Birthday cake”')
  assert.equal(await page.getByText('Pick a room.').count(), 0)
  assert.equal(await mine.getByLabel('Its code').count(), 0)
  assert.equal((await mine.locator('pre').innerText()).trim(), CODE)
  assert.ok((await mine.locator('pre').boundingBox()).width > 700, 'its lines have room')
  await mine.getByText('Shows a small cake below every message').first().waitFor()
  await mine.getByText('You haven’t verified Robin.').waitFor()
  await mine.getByText('This code can do everything that you can do in achat').waitFor()
  for (const [size, viewport] of [['wide', WIDE], ['narrow', NARROW]]) {
    await page.setViewportSize(viewport)
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({colorScheme})
      await mine.getByRole('heading', {name: 'Birthday cake'}).scrollIntoViewIfNeeded()
      await shot(`${size}-${colorScheme}`)
      await turnOn.scrollIntoViewIfNeeded()
      await shot(`${size}-${colorScheme}-end`)
    }
  }
  await page.emulateMedia({colorScheme: 'light'})
  await page.setViewportSize(WIDE)
  await page.keyboard.press('Escape')
  await look.waitFor()
  step('a message leads with keys to what the extension is, with all of its code and room to read it, and Escape leads back')

  await look.click()
  await mine.getByRole('button', {name: 'Change the code'}).click()
  await mine.getByLabel('Its code').waitFor()
  await until('the focus to follow', async () => await focused() === 'Change the code')
  await isUsable()
  await shot('changing-the-code')
  await mine.getByRole('button', {name: 'Next'}).click()
  await turnOn.waitFor()
  await mine.getByRole('button', {name: 'Cancel'}).click()
  await look.waitFor()
  await page.goto(`${app}/#/screen/extensions`)
  await mine.getByText('You have none.').waitFor()
  step('its code can be changed first, and “Cancel” leads back to the conversation and forgets it')

  await page.goto(`${app}/#/room/${encodeURIComponent(garden)}`)
  await look.click()
  await mine.getByLabel('For me, in all of achat').waitFor()
  await isUsable()
  await mine.getByLabel('For me, in all of achat').press('ArrowDown')
  assert.ok(await mine.getByLabel('For me, in one conversation').isChecked())
  assert.ok(await turnOn.isDisabled(), 'not before it’s known where')
  assert.equal(await page.getByRole('dialog').count(), 0, 'arrow keys open nothing on their way')
  await mine.getByRole('button', {name: 'Choose a conversation'}).click()
  await page.getByRole('dialog', {name: 'In which conversation?'}).getByRole('button', {name: /Garden club/}).click()
  await mine.getByText('only in Garden club').waitFor()
  await isUsable()
  await shot('in-one-conversation')
  await turnOn.click()
  await mine.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await isUsable()
  await shot('added')
  await openRoom(page, /Garden club/)
  await page.locator('.message', {hasText: 'June'}).getByText('cake for everyone').waitFor()
  step('it can be for oneself in one conversation, and works there')

  await page.setViewportSize(NARROW)
  await look.click()
  await mine.getByLabel('For everybody in a conversation').check()
  assert.equal(await turnOn.count(), 0, 'nothing is turned on this way')
  await isUsable()
  await mine.getByText('For whom?').scrollIntoViewIfNeeded()
  await shot('for-everybody')
  await mine.getByRole('button', {name: 'Offer it…'}).click()
  const offering = page.getByRole('dialog', {name: 'Offer it to a conversation'})
  await offering.getByRole('button', {name: /Picnic/}).click()
  await offering.getByText('Everyone there can look at it').waitFor()
  await shot('offering')
  const offered = async () => (await bob.roomState(picnic)).filter(({type}) => type === 'dev.achat.room.extension').length
  assert.equal(await offered(), 0, 'nothing is sent before she says so')
  await offering.getByRole('button', {name: 'Offer it', exact: true}).click()
  const there = page.getByRole('region', {name: 'Extensions', exact: true})
  await there.getByRole('heading', {name: 'Birthday cake'}).waitFor()
  await there.getByRole('button', {name: 'Turn on'}).waitFor()
  assert.equal(await offered(), 1)
  await page.goto(`${app}/#/screen/extensions`)
  await mine.getByRole('button', {name: 'Add an extension'}).waitFor()
  step('it can go to everybody in a conversation right from there, and is on for nobody by that')
}
