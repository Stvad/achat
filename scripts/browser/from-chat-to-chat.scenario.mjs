// Going from chat to chat. For each, the engine gives up its sync and asks anew, about that chat too.
import assert from 'node:assert/strict'
import {openRoom, plainText} from './fixture.mjs'

const CHATS = ['Allotment', 'Boat', 'Choir', 'Dinner']
/** One for messages, one for keys. */
const SYNCS = 2

export const run = async ({page, app, gate, alice, bob, signIn, unlock, step}) => {
  // Enough in each that the browser tidies up its memory meanwhile, which is when WebKit forgot what was given up.
  for (const name of CHATS) {
    const {room_id: id} = await alice.createRoom({name, invite: [bob.getUserId()]})
    await bob.joinRoom(id)
    for (let n = 0; n < 60; n += 10) await Promise.all(Array.from({length: 10}, (_, i) => plainText(bob, id, `${name} ${n + i} ${'words '.repeat(40)}`)))
  }
  await page.goto(app)
  await signIn()
  await unlock()
  const open = []
  for (const name of CHATS) {
    await openRoom(page, new RegExp(name))
    await page.locator('.timeline:not([data-opening])').waitFor()
    await page.waitForTimeout(3000) // a sync that has ended is as good as one that never was, so there's nothing to wait for
    open.push(gate.syncsOpen)
    await page.getByRole('link', {name: 'Back to rooms'}).click()
  }
  assert.ok(open.every(count => count <= SYNCS), `Syncs that nobody waits for any more were still open: ${open}`)
  step('the syncs that the engine gives up end')
}
