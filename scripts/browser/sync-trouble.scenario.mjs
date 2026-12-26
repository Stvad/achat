// New messages stop arriving: because the engine got stuck over what it has stored, or because the
// server refuses. The first achat gets out of by itself. The second it can only wait out, gently.
import assert from 'node:assert/strict'
import {openRoom, plainText, sendInThread, until} from './fixture.mjs'

const isSync = path => /\/sync\?/.test(path)

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: other} = await alice.createRoom({name: 'Other room', invite: [bob.getUserId()]})
  await bob.joinRoom(other)
  /** What brings keys: the engine's own sync for them, and the key backup. */
  let keys = null
  const holdKeys = () => {
    let letGo
    keys = new Promise(resolve => { letGo = resolve })
    return () => {
      keys = null
      letGo()
    }
  }
  const bringsKeys = ({path, body}) => /\/room_keys\/keys/.test(path) || (isSync(path) && body.includes('"conn_id":"encryption"'))
  gate.meddle = request => bringsKeys(request) && {before: () => keys}
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const {event_id: root} = await bob.sendTextMessage(roomId, 'what is this about?')
  await page.getByRole('main').getByRole('listitem').getByText('what is this about?').waitFor()

  // The engine loses track of a thread that has just been opened, when a key arrives late
  // (https://github.com/Stvad/achat/issues/108). The next answer in the thread then stops every sync.
  const letGo = holdKeys()
  await bob.getCrypto().forceDiscardSession(roomId)
  await page.evaluate(ids => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, root])
  await bob.sendTextMessage(roomId, 'its key comes late')
  await page.getByText('Can’t decrypt this yet').first().waitFor()
  letGo()
  await page.getByRole('main').getByText('its key comes late').first().waitFor({state: 'attached'})
  const thread = page.getByRole('region', {name: 'Thread'})
  await thread.getByText('Start of the thread').waitFor()
  await page.getByLabel('Reply in the thread', {exact: true}).fill('half a thought')
  let syncs = 0
  gate.meddle = ({path}) => void (isSync(path) && syncs++)
  let restarts = 0
  page.on('console', message => /Syncing is stuck/.test(message.text()) && restarts++)
  await sendInThread(bob, roomId, root, 'an answer in the thread')
  await until('the sync that fails', () => syncs)
  await plainText(bob, other, 'said meanwhile')
  await thread.getByText('an answer in the thread').waitFor({timeout: 20_000})
  assert.equal(await page.getByLabel('Reply in the thread', {exact: true}).inputValue(), 'half a thought')
  await page.evaluate(() => { location.hash = '#/' })
  await page.getByRole('link', {name: /Other room.*said meanwhile/s}).waitFor()
  assert.equal(restarts, 1, 'the engine must have been stuck, or this tests nothing')
  assert.ok(syncs < 40, `the server was asked ${syncs} times`)
  step('goes on by itself after a thread got the engine stuck')

  const notice = page.getByText('New messages aren’t arriving')
  assert.equal(await notice.count(), 0)
  syncs = 0
  gate.meddle = ({path}) => {
    if (!isSync(path)) return
    syncs++
    return {status: 429, json: {errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests'}}
  }
  await plainText(bob, other, 'said while the server refuses')
  await notice.waitFor({timeout: 20_000})
  await shot('notice')
  assert.ok(syncs < 30, `the server was asked ${syncs} times`)
  gate.meddle = null
  await plainText(bob, other, 'said after that')
  await page.getByRole('link', {name: /Other room.*said after that/s}).waitFor({timeout: 40_000})
  await notice.waitFor({state: 'detached', timeout: 40_000})
  step('asks a server that refuses less and less often, and says so meanwhile')
}
