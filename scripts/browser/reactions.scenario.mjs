// Reacting to a message, taking it back, and seeing who reacted.
import assert from 'node:assert/strict'
import {addExtension, hold, menuOf, openRoom, pressLong, until} from './fixture.mjs'

/** Says what achat has heard of last, whether or not the conversation shows it already. */
const HEARS = `/** @name Hears */
export default ({roomStatusFacet, React: {createElement: h}, useChatData}) => roomStatusFacet.of({id: 'hears/last', Component: ({roomId}) =>
  h('p', {className: 'heard'}, useChatData(chat => chat.messages(roomId).at(-1)?.body, [roomId]))})`

export const run = async ({page, app, gate, refuseOnce, refusing, alice, bob, roomId, signIn, unlock, step, shot}) => {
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
  await menu.waitFor({state: 'detached'})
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

  // The menu shows what was known when it opened, so look again until the news is there.
  const quick = async () => {
    const buttons = (await menuOf(page, 'I passed the exam')).getByRole('button', {name: /^React with/})
    const shown = await buttons.allInnerTexts()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state: 'detached'})
    return shown.join(' ')
  }
  await until('the quick reactions to be those used last', async () => await quick() === '👍 ❤️ 😂 😮 👏 🎉')
  await menuOf(page, 'I passed the exam')
  await shot('menu-after')
  await page.keyboard.press('Escape')
  await page.reload()
  await row.waitFor()
  assert.equal(await quick(), '👍 ❤️ 😂 😮 👏 🎉')
  step('the quick reactions are those used last, and the others keep their places')

  // Some apps send the heart without the mark that asks for its coloured form.
  await bob.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key: '\u2764'}})
  await chip('\u2764').click()
  await until('Bob to see the other heart', () => reactions().includes('alice \u2764'))
  await row.getByRole('button', {name: /^\u2764 2/}).waitFor()
  await (await menuOf(page, 'I passed the exam')).getByRole('button', {name: 'React with ❤️', pressed: true}).click()
  await until('the other heart to go', () => !reactions().some(reaction => /^alice \u2764/.test(reaction)))
  step('a quick reaction takes back the same emoji in another form')

  const picker = async () => (await menuOf(page, 'I passed the exam')).getByRole('button', {name: 'More emoji'}).click()
  await picker()
  await page.getByRole('button', {name: /^Skin tone/}).click()
  await shot('skin-tones')
  await page.getByRole('group', {name: 'Skin tone'}).getByRole('button', {name: 'Medium', exact: true}).press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Skin tone: Medium', 'the keyboard goes on from there')
  await page.getByLabel('Search emoji').fill('waving')
  await page.getByRole('button', {name: 'waving hand'}).filter({hasText: '👋🏽'}).click()
  await until('Bob to see the wave', () => reactions().includes('alice 👋🏽'))
  await until('the quick reactions to have that tone', async () => /👍🏽.*👋🏽/u.test(await quick()))
  await menuOf(page, 'I passed the exam')
  await shot('menu-toned')
  await page.keyboard.press('Escape')
  await page.reload()
  await row.waitFor()
  await picker()
  await page.getByRole('button', {name: 'thumbs up', exact: true}).filter({hasText: '👍🏽'}).waitFor()
  await shot('picker-toned')
  // Alice's applause is from before she chose.
  await page.getByLabel('Search emoji').fill('clapping')
  await page.getByRole('button', {name: 'clapping hands', exact: true}).click()
  await until('the applause in that tone, instead of the one before', () => reactions().includes('alice 👏🏽') && !reactions().includes('alice 👏'))
  await chip('👏🏽').click()
  await until('it to go', () => !reactions().includes('alice 👏🏽'))
  await chip('👏').click()
  await until('the applause without a tone', () => reactions().includes('alice 👏'))
  step('a skin tone chosen once is used for every emoji that has one')

  await chip('👏').hover()
  const tip = page.getByRole('tooltip')
  await tip.getByText(/^bob-\S+, You$/).waitFor()
  await shot('who-tip')
  const isOnScreen = async () => {
    const [{x, y, width, height}, view] = [await tip.boundingBox(), page.viewportSize()]
    return x >= 0 && y >= 0 && x + width <= view.width && y + height <= view.height
  }
  assert.ok(await isOnScreen(), 'the names must fit the screen')
  await row.locator('.text').hover()
  await tip.waitFor({state: 'detached'})
  step('a pointer over a reaction shows who it’s from')

  await pressLong(page, chip('👏'))
  const who = page.getByRole('dialog', {name: 'Who reacted'})
  await who.getByText(/👏\s*bob-\S+, You/).waitFor()
  await shot('who')
  await page.keyboard.press('Escape')
  assert.ok(reactions().includes('alice 👏'), 'holding must not take the reaction back')
  step('holding a reaction shows who reacted')

  await addExtension(page, app, HEARS)
  await openRoom(page, /Secret plans/)
  await row.waitFor()
  const heard = text => page.locator('.heard', {hasText: text})
  const pressDuring = async text => {
    const letArrive = hold(gate, 'syncsHeld')
    await bob.sendTextMessage(roomId, text)
    await chip('👏').hover()
    await chip('👏').evaluate(button => {
      window.tapped = false
      button.addEventListener('click', () => { window.tapped = true }, {once: true})
    })
    await page.mouse.down()
    const since = Date.now()
    letArrive()
    await heard(text).waitFor()
    const drawn = await page.locator('.message', {hasText: text}).count()
    await page.mouse.up()
    const took = Date.now() - since
    await page.locator('.message', {hasText: text}).waitFor()
    return {drawn, took, tapped: await page.evaluate(() => window.tapped)}
  }
  let press
  for (let i = 1; !press || (press.took > 900 && i <= 5); i++) press = await pressDuring(`said during press ${i}`) // after a second it's no tap any more
  assert.ok(press.took <= 900, 'quick enough for a tap')
  assert.deepEqual([press.drawn, press.tapped], [0, true], 'what comes during a tap waits for its end')
  await until('the view to be at the end', () => page.locator('.timeline').evaluate(({scrollHeight, clientHeight, scrollTop}) => scrollHeight - clientHeight - scrollTop < 2))
  step('a tap counts also when a message comes during it')
}
