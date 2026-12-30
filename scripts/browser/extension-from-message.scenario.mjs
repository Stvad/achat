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
/** As in `tall-sheet`. */
const SMALL = [{width: 1200, height: 760}, {width: 1000, height: 420}, {width: 701, height: 500}, {width: 390, height: 500}]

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
  await mine.getByLabel('Only for me, in all of achat').waitFor()
  await isUsable()
  await mine.getByLabel('Only for me, in all of achat').press('ArrowDown')
  assert.ok(await mine.getByLabel('Only for me, in one conversation').isChecked())
  assert.equal(await page.getByRole('dialog').count(), 0, 'arrow keys open nothing on their way')
  await mine.getByText('only in Garden club').waitFor()
  assert.ok(await turnOn.isEnabled(), 'the conversation that she came from is taken first')
  await isUsable()
  await shot('in-one-conversation')
  await turnOn.click()
  await mine.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await isUsable()
  await shot('added')
  await openRoom(page, /Garden club/)
  await page.locator('.message', {hasText: 'June'}).getByText('cake for everyone').waitFor()
  step('it can be for oneself in one conversation, and works there')

  const LONG = `/** @name Long one\n * @description Has a hundred lines. */\nexport default () => [\n${Array.from({length: 100}, (_, i) => `  // line ${i + 1}`).join('\n')}\n]\n// End`
  await bob.sendTextMessage(garden, `\`\`\`\n${LONG}\n\`\`\``)
  await look.waitFor()
  const isInSight = where => where.evaluate(element => {
    const {top, bottom, left, right} = element.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight && element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
  })
  for (const {width, height} of [WIDE, NARROW, ...SMALL]) {
    const size = `${width} × ${height}`
    await page.setViewportSize({width, height})
    await look.press('Enter')
    await mine.getByRole('heading', {name: 'Long one'}).waitFor()
    await isUsable()
    const toTheEnd = mine.getByRole('button', {name: 'To the end'})
    assert.deepEqual([await isInSight(toTheEnd), await isInSight(turnOn.first())], [true, false], `what says that there’s something to decide is in sight, ${size}`)
    assert.equal((await mine.locator('pre').innerText()).trim(), LONG, 'and nothing of the code is hidden')
    await shot(`long-${width}-${height}`)
    const box = await toTheEnd.boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await until('the warnings to be in sight, the one about who sent it too', async () => {
      const [{y}, danger] = await Promise.all([mine.getByText('You haven’t verified Robin.').boundingBox(), mine.locator('.danger').first().boundingBox()])
      return y >= 0 && y < danger.y && danger.y < height
    })
    await shot(`long-${width}-${height}-end`)
    await mine.getByRole('button', {name: 'Cancel'}).focus() // as Tab does
    await until('the button to be in sight', () => isInSight(turnOn.first()))
    await mine.getByRole('button', {name: 'Cancel'}).click()
    await look.waitFor()
  }
  step('with long code, what there is to decide stays in sight, and one press leads there')

  await page.setViewportSize(NARROW)
  await bob.sendTextMessage(garden, `Now with candles.\n\n\`\`\`\n${CODE.replace('🎂 cake', '🎂🕯️ cake')}\n\`\`\``)
  await page.getByRole('button', {name: 'Update “Birthday cake”'}).press('Enter') // a tap right where “Cancel” was would count as its second half
  await mine.getByText('This takes the place of “Birthday cake”').waitFor()
  await mine.getByLabel('For everybody in a conversation').check()
  await mine.getByText('You may not change which extensions “Garden club” has.', {exact: false}).waitFor()
  const offer = mine.getByRole('button', {name: 'Offer it'})
  assert.ok(await offer.isDisabled())
  assert.equal(await turnOn.count(), 0)
  await mine.getByRole('button', {name: 'Another conversation'}).click()
  await page.getByRole('dialog', {name: 'In which conversation?'}).getByRole('button', {name: /Picnic/}).click()
  await mine.getByText('A line in the chat says that it’s there.').waitFor()
  await mine.getByText('For you it’s on at once').waitFor()
  await isUsable()
  await mine.getByText('For whom?').scrollIntoViewIfNeeded()
  await shot('for-everybody')
  await page.setViewportSize(WIDE)
  await shot('for-everybody-wide')
  const offered = async () => (await bob.roomState(picnic)).filter(({type}) => type === 'dev.achat.room.extension').length
  assert.equal(await offered(), 0, 'nothing is sent before she says so')
  await offer.click()
  const there = page.getByRole('region', {name: 'Extensions', exact: true})
  await there.getByRole('heading', {name: 'Birthday cake'}).waitFor()
  await there.getByRole('status').getByText('On.', {exact: true}).waitFor()
  assert.equal(await offered(), 1)
  await isUsable()
  await shot('offered')
  await bob.sendTextMessage(picnic, 'happy birthday, Max!')
  await until('it to work there, once', async () => await page.locator('.message', {hasText: 'Max'}).getByText('cake for everyone').count() === 1)
  assert.equal(await page.getByText('This conversation has an extension').count(), 0, 'nobody asks her about what she has just read')
  await page.goto(`${app}/#/screen/extensions`)
  await mine.getByText('For everybody in Picnic who turns it on').waitFor()
  await mine.getByRole('heading', {name: 'Birthday cake'}).first().waitFor()
  assert.equal(await mine.getByRole('heading', {name: 'Birthday cake'}).count(), 1, 'nothing of her own is left')
  await shot('the-list')
  step('it goes to everybody in a conversation right from there, is on for her at once, and nobody asks her again')
}
