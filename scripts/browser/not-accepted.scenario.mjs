// A chat with somebody who hasn't accepted it yet, or who has gone, and people with the same name in the search for them.
import assert from 'node:assert/strict'
import {inConversation, shotInBothColours, until} from './fixture.mjs'

export const run = async ({page, app, gate, bob, signIn, unlock, step, shot}) => {
  const bobId = bob.getUserId()
  const box = page.getByLabel('Message', {exact: true})
  const inBothColours = name => shotInBothColours(page, shot, name)
  const startWith = async (words, id) => {
    await page.goto(`${app}/#/`)
    await page.getByRole('link', {name: 'New chat'}).click()
    await page.getByLabel('Find a person').fill(words)
    if (id) await page.locator('.person-row').filter({hasText: id}).click()
  }
  await page.goto(app)
  await signIn()
  await unlock()

  const [old, kimberly, kim, kimFar] = ['@kim.old:a-server-with-quite-a-long-name.example.org', '@kimberly:example.net', '@kim:example.com', '@kim:a-server-with-quite-a-long-name.example.org']
  const kims = [old, kimberly, kim, kimFar].map(user_id => ({user_id, display_name: 'Kim', avatar_url: null}))
  gate.meddle = async ({path}) => /\/user_directory\/search/.test(path) ? {status: 200, json: {limited: false, results: kims}} : undefined
  await startWith('kim')
  const found = page.locator('.person-row').filter({hasText: 'Kim'})
  await until('all of them', async () => await found.count() === 4)
  assert.deepEqual(await found.locator('small').allInnerTexts(), [kim, kimFar, old, kimberly])
  assert.ok(await found.locator('small').evaluateAll(all => all.every(each => each.scrollWidth <= each.clientWidth)), 'each address shows whole')
  await inBothColours('same-name')
  gate.meddle = null
  step('of people with the same name, whose address is what was typed comes first, and each address shows whole')

  const notYet = page.getByText(`${bobId} hasn’t accepted the invitation yet.`)
  const gone = page.getByText(`${bobId} isn’t in this chat, so they don’t get`)
  const send = async words => {
    await box.fill(words)
    await page.getByRole('button', {name: 'Send'}).click()
    await inConversation(page, words).waitFor()
  }
  const invitation = () => until('Bob to be invited', () => bob.getRooms().find(room => room.getMyMembership() === 'invite'))
  await startWith(bobId, bobId)
  await box.waitFor()
  await notYet.waitFor()
  await send('Hello')
  await inBothColours('not-yet')
  const {roomId} = await invitation()
  await bob.joinRoom(roomId)
  await notYet.waitFor({state: 'detached'})
  await until('Bob to read what was written before', async () => {
    await bob.scrollback(bob.getRoom(roomId))
    return bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'Hello')
  })
  step('a chat says who hasn’t accepted yet, until they have, and then they can read what was written before')

  await bob.leave(roomId)
  await gone.waitFor()
  await inBothColours('gone')
  await startWith(bobId, bobId)
  await notYet.waitFor()
  await invitation()
  await bob.leave(roomId)
  await gone.waitFor()
  step('it says when they aren’t in it any more, whether they left or declined')
}
