// New messages stop arriving: because the engine is stuck, or because the server refuses. The first
// achat gets out of by itself. The second it can only wait out, gently.
import assert from 'node:assert/strict'
import {assertStill, inConversation, openRoom, PATIENCE, plainText, rowsInSight, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'that achat hears of it, starts the engine again or says so has fast tests (syncBrake.test.ts, stuckEngine.test.ts, App.test.tsx)'

const isSync = path => /\/sync\?/.test(path)

/** In the engine's worker. */
const collectGarbage = page => Promise.all(page.workers().map(worker => worker.evaluate(async () => {
  for (let i = 0; i < 12; i++) {
    Array.from({length: 60}, () => [new Uint8Array(2e6).fill(1), Array.from({length: 2e4}, () => ({}))])
    await new Promise(resolve => setTimeout(resolve, 50)) // eslint-disable-line tests/no-waiting -- the browser needs a moment to collect it
  }
})))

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
  await page.goto(app)
  await signIn()
  await unlock()

  let unanswered = null
  gate.meddle = ({path, body, ended}) => {
    if (unanswered || !isSync(path) || !/timeout=[1-9]/.test(path) || !body.includes('"conn_id":"room-list"')) return
    unanswered = {isOver: false}
    ended.then(() => { unanswered.isOver = true })
    return {before: () => new Promise(() => {})}
  }
  await plainText(bob, other, 'so that it asks anew')
  await until('the engine to wait for news', () => unanswered)
  await collectGarbage(page)
  assert.equal(unanswered.isOver, false, 'nothing had it give that up so far')
  gate.meddle = request => bringsKeys(request) && {before: () => keys}
  await openRoom(page, /Secret plans/)
  await until('it to give that up, to ask for the conversation', () => unanswered.isOver)
  step('opening a conversation gives up the request that waits for news, however long that has waited')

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

  // As Synapse does with news about one's own keys, such as after verifying a friend, for as long as it writes somebody else's (#398).
  const REPEATS = 7 // two more than it takes to be called stuck
  let same = 0
  gate.meddle = ({path, body}) => {
    if (!isSync(path) || !body.includes('"conn_id":"encryption"') || same === REPEATS) return
    const pos = new URL(path, app).searchParams.get('pos')
    if (!pos) return
    same++
    return {status: 200, json: {pos, lists: {}, rooms: {}, extensions: {e2ee: {device_lists: {changed: [alice.getUserId()], left: []}, device_one_time_keys_count: {signed_curve25519: 50}}}}}
  }
  await bob.sendToDevice('org.example.wake', new Map([[alice.getUserId(), new Map([['*', {}]])]])) // ends the sync that waits for news
  await until('the same news about keys, again and again', () => same === REPEATS, 20_000)
  assert.equal(restarts, 0, 'a fresh engine doesn’t help against a server that needs a moment')
  gate.meddle = null
  await sendInThread(bob, roomId, root, 'an answer after that')
  await thread.getByText('an answer after that').waitFor()
  step('waits for a server that says the same about keys for a while')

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
  // Until achat knows where the chat opens, nobody was away from it, and the line would be above the first unread message, not the first missed one.
  await until('what’s on the screen to be read', () => bob.getRoom(other).getReadReceiptForUserId(alice.getUserId(), true, 'm.read'))
  const reading = inConversation(page, 'line 15.')
  await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
  const timeline = page.locator('.conversation .timeline')
  const before = await rowsInSight(timeline)
  const isStill = async when => assertStill(before, await rowsInSight(timeline), when)

  const notice = page.getByText('New messages aren’t arriving')
  assert.equal(await notice.count(), 0)
  syncs = 0
  let refusesRooms = false
  gate.meddle = ({path, body}) => {
    if (!isSync(path)) return
    syncs++
    refusesRooms ||= body.includes('"conn_id":"room-list"')
    return {status: 429, json: {errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests'}}
  }
  // The request that already waits for news isn't refused any more. It would bring what's said next, which then wasn't missed.
  await plainText(bob, roomId, 'so that it asks anew')
  await until('the server to refuse', () => refusesRooms)
  await plainText(bob, other, 'said while the server refuses')
  await notice.waitFor({timeout: 60_000}) // 30 s of that, and a few more
  await isStill('when the notice came')
  assert.equal(await inConversation(page, 'said while the server refuses').count(), 0, 'it came although the server refused')
  await shot('notice')
  assert.ok(syncs < 30, `the server was asked ${syncs} times`)
  gate.meddle = null
  await plainText(bob, other, 'said after that')
  await inConversation(page, 'said while the server refuses').waitFor({timeout: 40_000})
  await isStill('when what was missed came')
  await inConversation(page, 'said after that').waitFor({timeout: 40_000})
  await notice.waitFor({state: 'detached', timeout: 40_000})
  await isStill('when the notice went')
  await until('achat to say what’s new', () => timeline.locator('.unread-line + .message', {hasText: 'said while the server refuses'}).count())
  await isStill('when the line moved')
  step('asks a server that refuses less and less often, and says so meanwhile, without moving what’s being read')
}
