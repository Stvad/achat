// A room with more threads that have something new than the server lists at once, and far back, so that the room
// hasn't loaded what they're about either.
import assert from 'node:assert/strict'
import {openRoom, plainText, post, sendInThread, until} from './fixture.mjs'

/** As many as the engine asks for at a time. */
const A_PAGE = 50
const FURTHER = 10
const THREADS = A_PAGE + FURTHER
const MORE_THAN_THE_ROOM_LOADS = 300

const tenAtOnce = async (count, send) => {
  for (let sent = 0; sent < count; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => send(sent + i)))
}

export const run = async ({page, app, gate, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Busy', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const roots = []
  await tenAtOnce(THREADS, async i => { roots[i] = (await (await plainText(bob, roomId, `topic ${i}.`)).json()).event_id })
  await tenAtOnce(MORE_THAN_THE_ROOM_LOADS, i => plainText(bob, roomId, `filler ${i}.`))
  /** Or the room would load all of it, to show where the new messages begin. */
  const readAll = async lastWords => {
    const {event_id: last} = await (await plainText(bob, roomId, lastWords)).json()
    await post(`${alice.baseUrl}/_matrix/client/v3/rooms/${roomId}/receipt/m.read/${encodeURIComponent(last)}`, alice.getAccessToken(), {thread_id: 'main'})
  }
  await readAll('so far.')
  await page.goto(app)
  await signIn()
  await unlock()
  const answer = i => sendInThread(bob, roomId, roots[i], `answer ${i}.`)
  await tenAtOnce(FURTHER, answer)
  await page.getByRole('link', {name: /Busy/}).getByText(`${FURTHER}`, {exact: true}).waitFor() // a sync that skips some would never tell of them
  await tenAtOnce(A_PAGE, i => answer(FURTHER + i))
  await tenAtOnce(40, i => plainText(bob, roomId, `more filler ${i}.`))
  await readAll('the end.')
  await page.getByRole('link', {name: /Busy.*new in threads/is}).waitFor()

  let isHeld = true
  gate.meddle = ({path}) => isHeld && /\/threads\?.*from=/.test(path) && {status: 500}
  await openRoom(page, /Busy/)
  await page.getByRole('button', {name: /^Threads, /}).click()
  const list = page.getByRole('region', {name: 'Threads'})
  const rows = async () => (await list.locator('li').allInnerTexts()).map(text => /topic \d+\./.exec(text)?.[0] ?? text)
  await list.getByRole('alert').waitFor()
  const before = await rows()
  assert.ok(before.length > A_PAGE && before.slice(0, A_PAGE).every(text => text.startsWith('topic')) && before.slice(A_PAGE).every(text => text.startsWith('Another thread')), before.join('\n'))
  await shot('refused')
  step('older threads that can’t be fetched come after the newer ones')

  isHeld = false
  await list.getByRole('button', {name: 'Older threads'}).click()
  await until('every thread to say what it’s about', async () => {
    const now = await rows()
    return now.length === THREADS && now.every(text => text.startsWith('topic'))
  })
  assert.equal(new Set(await rows()).size, THREADS)
  await shot('all')
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await page.getByRole('button', {name: /^Threads, /}).click()
  await until('them to be there by themselves', async () => (await rows()).length === THREADS && !(await list.getByText(/Another thread|Loading/).count()))
  step('and all with something new are there without asking')
}
