// The header of a chat: it says so when the chat isn't encrypted, and otherwise nothing about that.
import assert from 'node:assert/strict'
import {encryption, openRoom, plainText, sendInThread} from './fixture.mjs'

const LONG = 'Everybody who helps with the garden behind the old school on weekends'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const me = alice.getUserId()
  const {room_id: openId} = await bob.createRoom({name: LONG, invite: [me]})
  await alice.joinRoom(openId)
  const {event_id: rootId} = await (await plainText(bob, openId, 'who brings the rake?')).json()
  await sendInThread(bob, openId, rootId, 'I do')
  await page.goto(app)
  await signIn()
  await unlock()

  const header = page.locator('.conversation > header')
  const warning = header.getByText('Not encrypted')
  const isWhole = async (what, within) => {
    await what.waitFor()
    const [box, around, needs] = await Promise.all([what.boundingBox(), within.boundingBox(), what.evaluate(element => element.scrollWidth)])
    return box.x >= around.x && box.x + box.width <= around.x + around.width && needs <= Math.ceil(box.width)
  }
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()

  await openRoom(page, /Secret plans/)
  await page.getByText('written before achat existed').last().waitFor()
  assert.equal((await header.innerText()).trim().split('\n').at(-1), 'Secret plans')
  await shot('encrypted')
  await header.getByRole('link', {name: 'Secret plans'}).click()
  await page.getByText('Encrypted: only the people in this chat').waitFor()
  await shot('about-encrypted')
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await back()
  step('the header of an encrypted chat is only its name, and its page says who can read it')

  await openRoom(page, new RegExp(LONG))
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({width, height: 844})
    await shot(`open-${width}`)
    assert.ok(await isWhole(warning, header), `at ${width} px a long name must leave the warning whole`)
    assert.ok((await header.getByRole('link', {name: LONG}).boundingBox()).width > 60, `at ${width} px the name must still be there`)
  }
  await page.setViewportSize({width: 390, height: 844})
  await warning.click()
  await page.getByText('Not encrypted: whoever runs the servers').waitFor()
  await shot('about-open')
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  step('that a chat isn’t encrypted is never pushed out by its name, and a tap says what it means')

  await page.getByRole('link', {name: /1 reply/}).click()
  const thread = page.getByRole('region', {name: 'Thread'})
  const above = thread.locator('header')
  assert.ok(await isWhole(above.getByText('Not encrypted'), above))
  await shot('thread')
  await above.getByText('Not encrypted').click()
  await page.getByText('Not encrypted: whoever runs the servers').waitFor()
  await page.getByRole('button', {name: 'Back to the conversation'}).last().click()
  await thread.getByText('I do').waitFor()
  await thread.getByRole('button', {name: 'Back to the conversation'}).click()
  step('a thread that covers the chat says it too')

  // Each word that was ever there, because a wrong one would be gone again a moment later.
  await page.evaluate(() => {
    window.said = new Set()
    const read = () => document.querySelectorAll('.conversation > header').forEach(header => window.said.add(header.textContent))
    new MutationObserver(read).observe(document.body, {subtree: true, childList: true, characterData: true})
  })
  await back()
  await bob.createRoom({name: 'New and secret', invite: [me], initial_state: [encryption]})
  await openRoom(page, /New and secret/)
  await page.getByRole('button', {name: 'Accept'}).click()
  await page.getByRole('textbox', {name: 'Message'}).waitFor()
  await header.getByRole('link', {name: 'New and secret'}).click()
  await page.getByText('Encrypted: only the people in this chat').waitFor()
  const said = await page.evaluate(() => [...window.said].filter(words => words.includes('New and secret')))
  assert.ok(said.length > 0 && said.every(words => !words.includes('ncrypted')), `It said ${said}`)
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await back()
  step('an encrypted chat is at no moment called not encrypted, also right after joining')

  await openRoom(page, new RegExp(LONG))
  await warning.waitFor()
  await bob.sendStateEvent(openId, encryption.type, encryption.content, '')
  await warning.waitFor({state: 'detached'})
  step('the warning goes once somebody turns encryption on')
}
