// Somebody stays signed in although the engine's ending is cut off. What keeps the login then is in public/sw/login.js and src/engine/savedSession.ts, and their
// own tests try it in any order. Here it's the real engine, also with a search index that never answers: then only the page ends it, after 20 seconds (`STOP_MS` in
// src/engine/engine.ts).
import {expect, it, onTestFinished, vi} from 'vitest'
import {pause, people} from './achat.ts'
import {withTokens} from './runningOut.ts'
import {PASSWORD} from './shared.ts'
import {DATABASES} from './storage.ts'

const WAYS = ['the system ends it', 'another tab takes over', 'its 20 seconds are over'] as const
/** With a silent index, the engine gets no further than about the second. */
const STEPS = 3

it('works with the login after an ending that was cut off', async () => {
  const {start, server, bob, roomId, phone} = await withTokens()
  let [steps, cut] = [0, () => {}]
  let isStep: (database: string) => boolean = () => false
  const {transaction} = DATABASES.IDBDatabase!.prototype as IDBDatabase
  const reading = vi.spyOn(DATABASES.IDBDatabase!.prototype as IDBDatabase, 'transaction').mockImplementation(function (this: IDBDatabase, ...given) {
    if (isStep(this.name) && --steps === 0) cut()
    return transaction.apply(this, given)
  })
  onTestFinished(() => reading.mockRestore())

  let nr = 0
  const open = async () => {
    const achat = await start()
    if (phone.searchWorkers.areSilent) {
      void achat.chat.search.messages('canoe', {roomId}).catch(() => {})
      achat.chat.search.index()
    }
    // With a login that it has to renew first, and that the server then knows as used.
    server.expireAll()
    const text = `Message ${++nr}`
    await bob.sendTextMessage(roomId, text)
    await achat.sent(text)
    return achat
  }
  /** Ends it at that step, and opens achat again, which needs the login that it had. Returns whether the step came. */
  const endAt = async (before: Awaited<ReturnType<typeof open>>, step: number, of: (database: string) => boolean, way: typeof WAYS[number]) => {
    let isOver = false
    const reached = new Promise<true>(resolve => {
      isStep = of
      ;[steps, cut] = [step, () => resolve(true)]
    })
    const stopped = before.engine.stop().then(() => { isOver = true })
    const isReached = await Promise.race([reached, stopped.then(() => false), pause(500).then(() => false)])
    isStep = () => false
    if (way === 'the system ends it') before.cutOff()
    if (way === 'its 20 seconds are over') {
      expect(isOver, 'or the index held nothing up').toBe(false)
      before.skip(20_000)
      await stopped
    }
    const achat = await open()
    before.cutOff()
    expect(achat.me.session.device_id, `step ${step}, ${way}`).toBe(before.me.session.device_id)
    return {achat, isReached}
  }

  let achat = await open()
  for (const way of ['the system ends it', 'another tab takes over'] as const) {
    const ended = await endAt(achat, 1, name => name === 'achat-session', way)
    expect(ended.isReached, 'the engine saves its login once more').toBe(true)
    achat = ended.achat
  }
  phone.searchWorkers.areSilent = true
  ;({achat} = await endAt(achat, 1, name => name.startsWith('achat'), 'the system ends it')) // the next one has the silent index
  for (let step = 1; step <= STEPS; step++) for (const way of WAYS) ({achat} = await endAt(achat, step, name => name.startsWith('achat'), way))
  expect(server.refusals).toBe(0)
})

it('has a login as soon as somebody is signed in', async () => {
  const {me, another, homeserver} = await people()
  const {phone} = another()
  const before = phone.openPage()
  await before.achat.startEngine().rpc.auth.login({homeserver, identifier: {kind: 'user', user: me}, password: PASSWORD, device_display_name: 'achat'})
  before.close()
  const page = phone.openPage()
  onTestFinished(page.close)
  expect(await page.achat.startEngine().rpc.session.restore()).toMatchObject({user_id: expect.stringContaining(me) as string})
})
