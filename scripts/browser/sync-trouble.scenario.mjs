// New messages stop arriving: because the engine is stuck, or because the server refuses. The first
// achat gets out of by itself. The second it can only wait out, gently.
import assert from 'node:assert/strict'
import {inConversation, openRoom, PATIENCE, plainText, sendInThread} from './fixture.mjs'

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
  await inConversation(page, 'what is this about?').waitFor()

  let restarts = 0
  page.on('console', message => /Syncing is stuck/.test(message.text()) && restarts++)
  // A key that arrived late made the engine lose track of a thread that had just been opened, and the
  // next answer in the thread then stopped every sync. engine/patches/matrix-rust-sdk prevents it.
  const letGo = holdKeys()
  let answerThread
  const threadHeld = new Promise(resolve => { answerThread = resolve })
  gate.meddle = request => {
    if (/\/relations\//.test(request.path)) return {before: () => threadHeld}
    return bringsKeys(request) && {before: () => keys}
  }
  await bob.getCrypto().forceDiscardSession(roomId)
  await page.evaluate(ids => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, root])
  await bob.sendTextMessage(roomId, 'its key comes late')
  await page.getByText('Can’t decrypt this yet').first().waitFor()
  letGo()
  await page.getByRole('main').getByText('its key comes late').first().waitFor({state: 'attached'})
  answerThread()
  const thread = page.getByRole('region', {name: 'Thread'})
  await thread.getByText('Start of the thread').waitFor()
  await sendInThread(bob, roomId, root, 'an answer in the thread')
  await thread.getByText('an answer in the thread').waitFor()
  await sendInThread(bob, roomId, root, 'another answer')
  await thread.getByText('another answer').waitFor()
  assert.equal(restarts, 0, 'the engine got stuck')
  step('a key that comes late doesn’t get the engine stuck over a thread')

  // Whatever else may get it stuck: here it can't read the answers, until it starts again.
  await page.getByLabel('Reply in the thread', {exact: true}).fill('half a thought')
  let syncs = 0
  let isFresh = false
  page.on('worker', () => { isFresh = true })
  gate.meddle = ({path}) => {
    if (!isSync(path)) return
    syncs++
    if (!isFresh) return {status: 200, json: {pos: 1}}
  }
  await sendInThread(bob, roomId, root, 'an answer while it’s stuck')
  await plainText(bob, other, 'said meanwhile')
  await thread.getByText('an answer while it’s stuck').waitFor({timeout: 20_000 * PATIENCE})
  assert.equal(await page.getByLabel('Reply in the thread', {exact: true}).inputValue(), 'half a thought')
  await page.evaluate(() => { location.hash = '#/' })
  await page.getByRole('link', {name: /Other room.*said meanwhile/s}).waitFor()
  assert.equal(restarts, 1)
  assert.ok(syncs < 40, `the server was asked ${syncs} times`)
  step('goes on by itself after the engine got stuck')

  for (let i = 1; i <= 30; i++) await plainText(bob, other, `line ${i}.`)
  await openRoom(page, /Other room/)
  await inConversation(page, 'line 30.').waitFor()
  const reading = inConversation(page, 'line 15.')
  await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
  const place = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    return (await reading.boundingBox()).y
  }
  const before = await place()

  const notice = page.getByText('New messages aren’t arriving')
  assert.equal(await notice.count(), 0)
  syncs = 0
  gate.meddle = ({path}) => {
    if (!isSync(path)) return
    syncs++
    return {status: 429, json: {errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests'}}
  }
  await plainText(bob, other, 'said while the server refuses')
  await notice.waitFor({timeout: 70_000}) // 45 s without an answer, and a few more
  assert.ok(Math.abs(await place() - before) < 2, 'the notice must not move what’s being read')
  await shot('notice')
  assert.ok(syncs < 30, `the server was asked ${syncs} times`)
  gate.meddle = null
  await plainText(bob, other, 'said after that')
  await inConversation(page, 'said after that').waitFor({timeout: 40_000})
  await notice.waitFor({state: 'detached', timeout: 40_000})
  assert.ok(Math.abs(await place() - before) < 2, 'nor may it when it goes')
  step('asks a server that refuses less and less often, and says so meanwhile, without moving what’s being read')
}
