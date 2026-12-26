// "Change this": point at something, ask Claude, get an extension back, turn it on, and offer it to a conversation.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'

const CODE = `/**
 * @name No reactions
 * @description Hides the reactions under messages.
 */
export default ({change, messageExtrasFacet}) => change(messageExtrasFacet, 'reactions', () => null)
// End`
/** As worker/claude/words.ts quotes what a session says. */
const quoted = text => text.replace(/^/gm, '│ ')

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const [{room_id: workshop}, {room_id: requests}] = await Promise.all(['Workshop', 'Requests'].map(name => bob.createRoom({name, invite: [alice.getUserId()]})))
  await Promise.all([workshop, requests].map(id => alice.joinRoom(id)))
  const {event_id: event} = await bob.sendTextMessage(workshop, 'a secret plan')
  await bob.sendEvent(workshop, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: event, key: '👍'}})
  await page.goto(app)
  await signIn()
  await unlock()
  await page.goto(`${app}/#/screen/settings`)
  await page.getByRole('button', {name: 'Change something'}).click()
  await openRoom(page, /Workshop/)
  const reactions = page.locator('.message', {hasText: 'a secret plan'}).getByRole('button', {name: /👍/})
  await reactions.waitFor()
  await page.getByRole('button', {name: 'I’m there'}).click()
  await shot('pointing')
  await reactions.click()
  const sheet = page.getByRole('dialog', {name: 'Change this'})
  await sheet.getByRole('button', {name: /Requests/}).click()
  await sheet.getByLabel('What should be different?').fill('hide these')
  const request = await sheet.locator('pre').innerText()
  assert.match(request, /^@Claude Please change this only for me\. Answer with an extension\.\n\nI pointed at `.*\.reactions.*` in a conversation, in version \S+ of achat\.\n\nhide these$/)
  assert.ok(!/secret|👍|Workshop/.test(request), request)
  await shot('asking')
  await page.reload()
  await page.goto(`${app}/#/screen/settings`)
  await page.getByRole('button', {name: 'Change something'}).click()
  await openRoom(page, /Workshop/)
  await reactions.waitFor()
  await page.getByRole('button', {name: 'I’m there'}).click()
  await reactions.click()
  assert.equal(await sheet.locator('pre').innerText(), request, 'what was written is still there after closing achat')
  await sheet.getByRole('button', {name: 'Send'}).click()
  await until('the request to arrive', async () => bob.getRoom(requests).getLiveTimeline().getEvents().some(sent => sent.getContent().body === request))
  await page.locator('.message.mine', {hasText: '@Claude Please'}).waitFor()
  step('pointing at something and asking sends exactly what was shown, and nothing that was said')

  await bob.sendTextMessage(requests, `Here it is. I didn’t try it on a phone.\n\n${quoted(`It hides them.\n\n\`\`\`\n${CODE}\n\`\`\``)}`)
  await page.getByRole('button', {name: 'Look at this extension'}).click()
  const mine = page.getByRole('region', {name: 'Your extensions'})
  await mine.getByRole('button', {name: 'Next'}).click()
  assert.equal((await mine.locator('pre').innerText()).trim(), CODE)
  await mine.getByText('That conversation isn’t encrypted').waitFor()
  await mine.getByRole('button', {name: 'Turn on'}).click()
  await mine.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await mine.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Workshop/)
  await page.locator('.message', {hasText: 'a secret plan'}).waitFor()
  await until('the reactions to go', async () => await reactions.count() === 0)
  await shot('done')
  step('the answer leads to the extension, and it does what was asked for')

  await page.goto(`${app}/#/screen/extensions`)
  page.once('dialog', dialog => dialog.accept())
  await mine.getByRole('button', {name: 'Offer it to a conversation'}).click()
  await page.getByRole('dialog', {name: 'Offer it to a conversation'}).getByRole('button', {name: /Requests/}).click()
  await mine.getByRole('alert').getByText('Only someone who may change “Requests”').waitFor()
  await bob.setPowerLevel(requests, alice.getUserId(), 50)
  page.once('dialog', dialog => dialog.accept())
  await mine.getByRole('button', {name: 'Offer it to a conversation'}).click()
  await page.getByRole('dialog', {name: 'Offer it to a conversation'}).getByRole('button', {name: /Requests/}).click()
  await until('it to be offered there', async () => (await bob.roomState(requests)).some(({type}) => type === 'dev.achat.room.extension'))
  step('it can be offered to a conversation afterwards, by someone who may change that')
}
