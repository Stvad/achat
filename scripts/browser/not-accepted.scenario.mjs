// A chat with somebody who hasn't accepted it yet, or who has gone, and people with the same name in the search for them.
import assert from 'node:assert/strict'
import {inConversation, until} from './fixture.mjs'

export const run = async ({page, app, gate, bob, signIn, unlock, step, shot}) => {
  const bobId = bob.getUserId()
  const box = page.getByLabel('Message', {exact: true})
  const inBothColours = async name => {
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({colorScheme})
      await shot(`${name}-${colorScheme}`)
    }
  }
  const startWith = async (words, id) => {
    await page.goto(`${app}/#/`)
    await page.getByRole('link', {name: 'New chat'}).click()
    await page.getByLabel('Find a person').fill(words)
    if (id) await page.locator('.person-row').filter({hasText: id}).click()
  }
  await page.goto(app)
  await signIn()
  await unlock()

  const servers = ['a-server-with-quite-a-long-name.example.org', 'example.net', 'example.com']
  const kims = [['kim.old', 0], ['kimberly', 1], ['kim', 2], ['kim', 0]].map(([name, server]) => ({user_id: `@${name}:${servers[server]}`, display_name: 'Kim', avatar_url: null}))
  gate.meddle = async ({path}) => /\/user_directory\/search/.test(path) ? {status: 200, json: {limited: false, results: kims}} : undefined
  await startWith('kim')
  const found = page.locator('.person-row').filter({hasText: 'Kim'})
  await until('all of them', async () => await found.count() === 4)
  assert.deepEqual(await found.locator('small').allInnerTexts(), [kims[2], kims[3], kims[0], kims[1]].map(({user_id: id}) => id))
  assert.ok(await found.locator('small').evaluateAll(all => all.every(each => each.scrollWidth <= each.clientWidth)), 'each address shows whole')
  await inBothColours('same-name')
  gate.meddle = null
  step('of people with the same name, whose address is what was typed comes first, and each address shows whole')

  const notYet = page.getByText(`${bobId} hasn’t accepted the invitation yet.`)
  const gone = page.getByText(`${bobId} isn’t in this chat.`)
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
  step('it says when they left or declined')
}
