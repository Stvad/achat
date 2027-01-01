// A chat that's open while nobody can look at it, or while nothing arrives: it stops at the first message that was missed, and nothing moves for who was reading.
// Every other order of that is in src/app (opening, unseen, steadyScroll.fuzz and keepPlace). What's here needs real heights, or the real engine together with the screen.
import assert from 'node:assert/strict'
import {assertStill, hold, inTens, inThread, onScreen, openRoom, plainText, receiptsIn, rowsInSight, until} from './fixture.mjs'

/** More than one answer of the server brings, which is twenty, and more than fits on the screen. */
const MANY = 30

/** The same for a room and for a thread, each a scenario of its own: when one fails, the other still says something. */
export const missedIn = kind => async ({page, gate, app, context, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Holiday', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const root = kind === 'thread' ? (await (await plainText(bob, roomId, 'where to?')).json()).event_id : null

  const where = kind === 'room' ? page.locator('.conversation').first() : page.getByRole('region', {name: 'Thread', exact: true})
  const box = where.getByLabel(kind === 'room' ? 'Message' : 'Reply in the thread', {exact: true})
  const timeline = where.locator('.timeline')
  const line = where.locator('.unread-line')
  const newer = where.getByRole('button', {name: /^Go to the newest message|jumped over/})
  const text = body => timeline.getByText(body, {exact: true})
  const below = () => timeline.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)
  const isShown = async () => await timeline.count() === 1 && !(await where.locator('.timeline[data-opening]').count())
  const write = async body => (await (await plainText(bob, roomId, body, root ? inThread(root) : {})).json()).event_id
  let last
  /** The first and the last one come as such, and those in between in any order. */
  const say = async (what, many, from = 0) => {
    await write(`${what} ${from}.`)
    await inTens(many - from - 2, i => write(`${what} ${from + 1 + i}.`))
    last = await write(`${what} ${many - 1}.`)
  }
  /** To an open chat that hears of it: never so many at once that one answer leaves some out, which is another case. */
  const sayBitByBit = async (what, many) => {
    for (let from = 0; from < many; from += 10) {
      const to = Math.min(many, from + 10)
      await say(what, to, from)
      await until('these to be there', async () => await timeline.getByText(new RegExp(`^${what} \\d+\\.$`)).count() === to)
    }
  }
  // How far somebody has read a thread isn't among the first things that a server tells.
  const isRead = async () => alice.getUserId() in ((await receiptsIn(bob, roomId))[last]?.['m.read'] ?? {})
  const readAll = async () => {
    if (await below() >= 2) await newer.click()
    await until('it all to be read', isRead)
  }
  const look = to => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => state})
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => state === 'hidden'})
    document.dispatchEvent(new Event('visibilitychange'))
  }, to)
  /** `isAsleep` as a phone is: nobody can look, and there's no connection either. */
  const missMany = async (what, {isAsleep = false} = {}) => {
    if (isAsleep) await look('hidden')
    await context.setOffline(true)
    await say(what, MANY)
    await context.setOffline(false)
    if (isAsleep) await look('visible')
    await text(`${what} ${MANY - 1}.`).waitFor({state: 'attached'})
  }
  /** The first that was missed is near the top, with the line above it, and nothing below the screen counts as read. `heardOne`: the first one can have come by itself once
   *  there was a connection again, on a request that was already waiting. Then somebody has seen it, and it's the next one. */
  const isAtFirst = async (what, {heardOne = false} = {}) => {
    const at = async () => (await line.boundingBox()).y - (await timeline.boundingBox()).y
    await until('the first one that was missed', async () => await line.count() && Math.abs(await at() - 60) < 3)
    const [above, first] = await line.evaluate(element => {
      const rows = [...element.parentElement.querySelectorAll('.message')]
      const at = rows.findIndex(row => row.previousElementSibling === element)
      return [rows[at - 1], rows[at]].map(row => row?.querySelector('.text').textContent)
    })
    assert.ok(first === `${what} 0.` || (heardOne && above === `${what} 0.`), `the line is between “${above}” and “${first}”`)
    await new Promise(resolve => setTimeout(resolve, 1500)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read
    assert.ok(Math.abs(await at() - 60) < 3 && await below() > 200, 'it stays there')
    assert.ok(!await isRead(), 'only the first of them were on the screen')
  }

  await say('before', 20)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Holiday/)
  if (root) await page.evaluate(([...ids]) => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, root])
  await until('it to open', isShown)
  // Whoever is at the end before all replies are there has them counted as read only once they do something.
  await until('it to be read', async () => {
    if (await newer.count()) await newer.click()
    await timeline.click({position: {x: 5, y: 100}})
    return isRead()
  })

  if (kind === 'room') {
    await look('hidden')
    await sayBitByBit('unseen', 24)
    await look('visible')
    await isAtFirst('unseen')
    await readAll()
    step('room: stops at the first message that came while nobody could look')
  }

  await box.fill('I was just about')
  await missMany('asleep', {isAsleep: true})
  await isAtFirst('asleep', {heardOne: true})
  assert.equal(await box.inputValue(), 'I was just about')
  await shot(`asleep-${kind}`)
  await box.fill('')
  step(`${kind}: the same when more came while the device was asleep than one answer brings, with a text half written`)

  // Gone again before the server has heard how far they got. By its place, because those in between come in any order: too far down would be the end, and the line goes there.
  await line.evaluate(element => new Promise(done => {
    const rows = [...element.parentElement.querySelectorAll('.message')]
    const first = rows.findIndex(row => row.previousElementSibling === element)
    rows[first + 13].scrollIntoView({block: 'center'})
    requestAnimationFrame(() => requestAnimationFrame(() => {
      Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'})
      document.dispatchEvent(new Event('visibilitychange'))
      done()
    }))
  }))
  assert.ok(await below() > 100, 'they aren’t at the end')
  const before = await rowsInSight(timeline)
  assert.ok(!before.tops['asleep 0.'], 'the line from before has to be out of sight')
  await sayBitByBit('and then', 5)
  await look('visible')
  await until('the line to move', async () => (await rowsInSight(timeline)).newFrom === 'and then 0.')
  assertStill(before, await rowsInSight(timeline), 'after coming back')
  assert.ok(!await isRead())
  await readAll()
  step(`${kind}: no line comes between the messages that somebody is reading`)
  if (kind === 'thread') return

  const reading = text('asleep 9.')
  await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
  await newer.waitFor()
  const {y} = await reading.boundingBox()
  const isBack = async () => await isShown() && await reading.count() === 1 && Math.abs((await reading.boundingBox()).y - y) < 3
  const letHistoryThrough = hold(gate, 'historyHeld')
  gate.meddle = ({path}) => (/\/messages\?/.test(path) ? {before: () => gate.historyHeld} : undefined)
  await missMany('later')
  await until('the newest messages to be shown meanwhile', isShown)
  await onScreen(text(`later ${MANY - 1}.`))
  assert.equal(await reading.count(), 0, 'it can’t be there yet')
  letHistoryThrough()
  await until('what was being read to be where it was', isBack)
  await rowsInSight(timeline)
  assert.ok(await isBack(), 'and it stays there')
  await until('how much is new', async () => await newer.getAttribute('aria-label') === `Go to the newest message, ${MANY} new`)
  assert.ok(!await isRead(), 'what was only shown meanwhile wasn’t read')
  step('room: whoever had scrolled up gets back there, also when that takes long and the newest messages show first')
}
