// A chat that's open while nobody can look at it, or while nothing arrives: it stops at the first message that was missed.
import assert from 'node:assert/strict'
import {assertStill, hold, inThread, onScreen, openRoom, plainText, receiptsIn, rowsInSight, until} from './fixture.mjs'

/** The same for a room and for a thread, each a scenario of its own, because both take too long together when the server is slow. */
export const missedIn = kind => async ({page, gate, app, context, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Holiday', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const {event_id: root} = await bob.sendTextMessage(roomId, 'where to?')

  /** The same in a room and in a thread. */
  const place = (where, name, send) => {
    const timeline = where.locator('.timeline')
    const newer = where.getByRole('button', {name: /^Go to the newest message|jumped over/})
    let last
    const below = () => timeline.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)
    // How far somebody has read a thread isn't among the first things that a server tells.
    const isRead = async () => alice.getUserId() in ((await receiptsIn(bob, roomId))[last]?.['m.read'] ?? {})
    return {
      timeline, below, isRead, newer,
      box: where.getByLabel(name, {exact: true}),
      line: where.locator('.unread-line'),
      text: body => timeline.getByText(body, {exact: true}),
      last: () => last,
      say: async (what, many, from = 0) => { for (let i = from; i < many; i++) last = await send(`${what} ${i}.`) },
      isOpen: () => until('it to open', async () => await timeline.count() === 1 && !(await where.locator('.timeline[data-opening]').count())),
      readAll: async () => {
        if (await below() >= 2) await newer.click()
        await until('it all to be read', isRead)
      },
    }
  }
  const send = async (body, more) => (await (await plainText(bob, roomId, body, more)).json()).event_id
  const room = place(page.locator('.conversation').first(), 'Message', send)
  const thread = place(page.getByRole('region', {name: 'Thread', exact: true}), 'Reply in the thread', body => send(body, inThread(root)))

  const look = to => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => state})
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => state === 'hidden'})
    document.dispatchEvent(new Event('visibilitychange'))
  }, to)
  const longEnough = () => new Promise(resolve => setTimeout(resolve, 1500)) // eslint-disable-line tests/no-waiting -- longer than it takes to say that something was read, or to hear that from another device
  /** The first that was missed is near the top, with the line above it, and nothing below the screen counts as read. */
  const isAtFirst = async ({line, timeline, isRead, below}, what, {heardOne = false} = {}) => {
    const where = async () => (await line.boundingBox()).y - (await timeline.boundingBox()).y
    await until('the first one that was missed', async () => await line.count() && Math.abs(await where() - 60) < 3)
    const first = await line.evaluate(element => element.nextElementSibling.querySelector('.text').textContent)
    assert.ok(first === `${what} 0.` || (heardOne && first === `${what} 1.`), first)
    await longEnough()
    assert.ok(Math.abs(await where() - 60) < 3 && await below() > 200, 'it stays there')
    assert.ok(!await isRead(), 'only the first of them were on the screen')
  }

  await room.say('before', 30)
  if (kind === 'thread') await thread.say('idea', 20)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Holiday/)
  await room.isOpen()
  await room.readAll()

  const comeBack = async (here, name) => {
    await look('hidden')
    await here.say('unseen', 40)
    await here.text('unseen 39.').waitFor({state: 'attached'})
    await look('visible')
    await isAtFirst(here, 'unseen')
    await shot(`unseen-${name}`)
    await here.readAll()
    step(`${name}: stops at the first message that came while nobody could look`)

    await here.box.fill('I was just about')
    await look('hidden')
    await context.setOffline(true)
    await here.say('asleep', 40)
    await context.setOffline(false)
    await look('visible')
    await here.text('asleep 39.').waitFor({state: 'attached'})
    await isAtFirst(here, 'asleep')
    assert.equal(await here.box.inputValue(), 'I was just about')
    await here.box.fill('')
    await here.readAll()
    step(`${name}: the same after the device was asleep, with a text half written`)

    await context.setOffline(true)
    await here.say('cut off', 40)
    await context.setOffline(false)
    await here.text('cut off 39.').waitFor({state: 'attached'})
    await isAtFirst(here, 'cut off', {heardOne: true}) // on a request that was already waiting
    await here.readAll()
    step(`${name}: and after the connection was gone`)

    await look('hidden')
    await here.say('few', 3)
    await here.text('few 2.').waitFor({state: 'attached'})
    await look('visible')
    await until('them to be read', here.isRead)
    assert.ok(await here.below() < 2)
    await onScreen(here.line)
    step(`${name}: a few that fit on the screen are all there, and read`)

    // An answer to the app brings twenty at most. What happens with more is below.
    for (const what of ['watching', 'still watching', 'watching on']) {
      await here.say(what, 10)
      await here.text(`${what} 9.`).waitFor()
    }
    await until('them to be read', here.isRead)
    assert.ok(await here.below() < 2)
    step(`${name}: what comes while somebody looks still scrolls in`)

    const [letGo, stopped] = [hold(gate, 'syncsHeld'), gate.syncsStopped]
    await here.say('at once', 1)
    await until('a sync to be stopped: one that was waiting for news has its answer, or the next one is on its way', () => gate.syncsStopped > stopped)
    await here.say('at once', 40, 1)
    letGo()
    await isAtFirst(here, 'at once', {heardOne: true})
    await here.readAll()
    step(`${name}: stops at the first one if more came at once than one answer brings`)

    const reading = here.text('asleep 30.')
    // After a gap achat has only the newest there, and loads the others when somebody scrolls up. The first of those has the name of who sent it, until there's one above.
    await until('some messages further up', async () => await here.text('asleep 20.').count() || here.timeline.evaluate(element => { element.scrollTop = 0 }))
    await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
    await here.newer.waitFor()
    const {y} = await reading.boundingBox()
    await look('hidden')
    await here.say('later', 10)
    await here.text('later 9.').waitFor({state: 'attached'})
    await look('visible')
    await longEnough()
    const {y: now} = await reading.boundingBox()
    assert.ok(Math.abs(now - y) < 3, `somebody who had scrolled up stays there, and not ${now - y}px away`)
    assert.equal(await here.newer.getAttribute('aria-label'), 'Go to the newest message, 10 new')
    assert.ok(!await here.isRead())
    await here.readAll()
    step(`${name}: somebody who had scrolled up stays where they were`)

    await look('hidden')
    await here.say('half read', 30)
    await here.text('half read 29.').waitFor({state: 'attached'})
    await look('visible')
    await here.timeline.locator('.unread-line + .message', {hasText: 'half read 0.'}).waitFor({state: 'attached'}) // and not the line from before
    await onScreen(here.line)
    // Gone again before the server has heard how far they got.
    await here.text('half read 14.').evaluate(element => new Promise(done => {
      element.scrollIntoView({block: 'center'})
      requestAnimationFrame(() => requestAnimationFrame(() => {
        Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'})
        document.dispatchEvent(new Event('visibilitychange'))
        done()
      }))
    }))
    const before = await rowsInSight(here.timeline)
    await here.say('and then', 5)
    await here.text('and then 4.').waitFor({state: 'attached'})
    await look('visible')
    await here.timeline.locator('.unread-line + .message', {hasText: 'and then 0.'}).waitFor({state: 'attached'}).catch(() => {})
    assertStill(before, await rowsInSight(here.timeline), 'after coming back')
    assert.equal(await here.timeline.locator('.unread-line + .message .text').textContent(), 'and then 0.')
    await here.readAll()
    step(`${name}: no line comes between the messages that somebody is reading`)

    await look('hidden')
    await here.say('elsewhere', 40)
    await here.text('elsewhere 39.').waitFor({state: 'attached'})
    await fetch(`${homeserver}/_matrix/client/v3/rooms/${roomId}/receipt/m.read/${here.last()}`, {
      method: 'POST', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: JSON.stringify(here === thread ? {thread_id: root} : {}),
    })
    await longEnough()
    await look('visible')
    await until('the end', async () => await here.below() < 2 && !await here.line.count())
    step(`${name}: at the end if it was all read on another device`)
  }
  if (kind === 'room') return comeBack(room, 'room')
  await page.evaluate(([...ids]) => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, root])
  await thread.isOpen()
  // Whoever is at the end before all replies are there has them counted as read only once they do something.
  await until('the thread to be read', async () => {
    if (await thread.newer.count()) await thread.newer.click()
    await thread.timeline.click({position: {x: 5, y: 100}})
    return thread.isRead()
  })
  await comeBack(thread, 'thread')
}
