// Somebody has an extension on in two chats, and gets a new version of it in a third. One press gives it to them and to both chats.
import assert from 'node:assert/strict'
import {openRoom, press, until} from './fixture.mjs'
import * as texts from '../../src/features/extensions/texts.ts'

export const everyFewHours = 'each chat can still be updated on its own page, and what a press sends has fast tests (updating.test.tsx)'

const cake = words => `/** @name Birthday cake */
const words = '${words}'
export default ({messageExtrasFacet, React: {createElement: h}}) => messageExtrasFacet.of({id: 'birthday-cake/cake', place: 'below', Component: () => h('small', null, words)})
// End
`
const [BEFORE, NOW] = [cake('a slice'), cake('a cupcake')]

export const run = async ({page, app, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const makeRoom = async name => {
    const {room_id: id} = await alice.createRoom({name, invite: [bob.getUserId()]})
    await bob.joinRoom(id)
    await alice.sendTextMessage(id, `welcome to the ${name}`)
    const {event_id: event} = await alice.sendEvent(id, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: BEFORE}})
    await alice.sendStateEvent(id, 'dev.achat.room.extension', {event}, 'cake')
    return id
  }
  const rooms = new Map(await Promise.all(['Garden club', 'Harbour'].map(async name => [name, await makeRoom(name)])))
  const codesIn = id => bob.getRoom(id).getLiveTimeline().getEvents().flatMap(event => event.getContent()['dev.achat.extension']?.source ?? [])
  const shownIn = async (id, words) => {
    await page.goto(`${app}/#/room/${encodeURIComponent(id)}`)
    await page.locator('small').getByText(words, {exact: true}).first().waitFor()
  }

  await page.goto(app)
  await signIn()
  await unlock()
  for (const id of rooms.values()) {
    await page.goto(`${app}/#/room/${encodeURIComponent(id)}/extensions`)
    await press(page.getByRole('region', {name: texts.extensions, exact: true}).getByRole('button', {name: texts.turnOn}))
    await shownIn(id, 'a slice')
  }
  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  await bob.sendTextMessage(roomId, `With more cake:\n\n\`\`\`js\n${NOW}\`\`\``)
  const card = page.locator('.extension-card')
  await card.getByText(texts.youHaveAnother).waitFor()
  await shot('card')
  await card.getByRole('link', {name: texts.seeWhatChanged}).click()
  const looking = page.getByRole('region', {name: texts.update, exact: true})
  await looking.getByRole('heading', {name: texts.askUpdate('Birthday cake')}).waitFor()
  await looking.locator('ins', {hasText: 'a cupcake'}).waitFor()
  for (const name of rooms.keys()) await until(`${name} to be ticked`, () => looking.getByRole('checkbox', {name: new RegExp(name)}).isChecked())
  await shot('update')
  assert.deepEqual([...rooms.values()].map(codesIn), [[BEFORE], [BEFORE]], 'looking sends nothing')
  await press(looking.getByRole('button', {name: texts.update, exact: true}))
  await card.getByText(texts.youHaveIt.on).waitFor()
  await shot('done')
  step('a message with a new version says so, and leads to what changed, with both chats ticked')

  for (const id of rooms.values()) {
    await until('the chat to have it', () => {
      const event = bob.getRoom(id).currentState.getStateEvents('dev.achat.room.extension', 'cake')?.getContent().event
      return bob.getRoom(id).findEventById(event)?.getContent()['dev.achat.extension'].source === NOW
    })
    assert.deepEqual(codesIn(id), [BEFORE, NOW], 'in one message')
    await shownIn(id, 'a cupcake')
  }
  step('one press gives it to both chats, and there it runs for whoever pressed it')
}
