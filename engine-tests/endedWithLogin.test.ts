// Somebody stays signed in however achat ends. Each newer login is on the device before the engine gets it (public/sw/login.js), so ending the engine saves nothing
// that isn't there already. Here the search index never answers, and the engine waits for it until the page ends it after 20 seconds (`STOP_MS` in src/engine/engine.ts).
import {expect, it, onTestFinished, vi} from 'vitest'
import {pause, people} from './achat.ts'
import {PASSWORD} from './shared.ts'
import {withTokens} from './runningOut.ts'
import {DATABASES} from './storage.ts'

const WAYS = ['the system ends it', 'another tab takes over', 'its 20 seconds are over'] as const
const STEPS = 8

/** Whenever achat is open, there's a question that the index doesn't answer. */
const withSilentIndex = async () => {
  const all = await withTokens()
  all.phone.searchWorkers.areSilent = true
  let nr = 0
  const open = async () => {
    const achat = await all.start()
    void achat.chat.search.messages('canoe', {roomId: all.roomId}).catch(() => {})
    achat.chat.search.index()
    /** With a login that it has to renew first, and that the server then knows as used. */
    const hears = async () => {
      all.server.expireAll()
      const text = `Message ${++nr}`
      await all.bob.sendTextMessage(all.roomId, text)
      await achat.sent(text)
    }
    await hears()
    return {...achat, hears}
  }
  return {...all, open}
}

it('has the login after an ending that’s cut off at any of its steps', async () => {
  const {open, server} = await withSilentIndex()
  let [steps, cut] = [Infinity, () => {}]
  const {transaction} = DATABASES.IDBDatabase!.prototype as IDBDatabase
  const reading = vi.spyOn(DATABASES.IDBDatabase!.prototype as IDBDatabase, 'transaction').mockImplementation(function (this: IDBDatabase, ...given) {
    if (this.name.startsWith('achat') && --steps === 0) cut()
    return transaction.apply(this, given)
  })
  onTestFinished(() => reading.mockRestore())

  let [achat, waited] = [await open(), 0]
  const {device_id: device} = achat.me.session
  for (let step = 1; step <= STEPS; step++) for (const way of WAYS) {
    const before = achat
    const reached = new Promise<void>(resolve => { [steps, cut] = [step, resolve] })
    let isOver = false
    const stopped = before.engine.stop().then(() => { isOver = true })
    await Promise.race([reached, stopped, pause(500)]) // an ending can have fewer steps
    steps = Infinity
    if (way === 'the system ends it') before.cutOff()
    if (way === 'its 20 seconds are over') {
      if (!isOver) waited++
      before.skip(20_000)
      await stopped
    }
    achat = await open() // which needs the login that the one before had
    before.cutOff()
    expect(achat.me.session.device_id, `step ${step}, ${way}`).toBe(device)
  }
  await achat.hears()
  expect(server.refusals).toBe(0)
  expect(waited, 'or the index held up no ending').toBeGreaterThan(0)
})

it('has a login as soon as somebody is signed in', async () => {
  const {me, another, homeserver} = await people()
  const {phone} = another()
  phone.searchWorkers.areSilent = true
  const before = phone.openPage()
  await before.achat.startEngine().rpc.auth.login({homeserver, identifier: {kind: 'user', user: me}, password: PASSWORD, device_display_name: 'achat'})
  before.close()
  const page = phone.openPage()
  onTestFinished(page.close)
  expect(await page.achat.startEngine().rpc.session.restore()).toMatchObject({user_id: expect.stringContaining(me) as string})
})

it('signs out all the same', async () => {
  const {open, phone, roomId, homeserver} = await people()
  phone.searchWorkers.areSilent = true
  const {engine, chat, cutOff, untilServerKnowsIt} = await open()
  await untilServerKnowsIt()
  void chat.search.messages('canoe', {roomId}).catch(() => {})
  const token = await engine.rpc.session.accessToken()
  const whose = () => fetch(`${homeserver}/_matrix/client/v3/account/whoami`, {headers: {authorization: `Bearer ${token}`}})
  expect((await whose()).status).toBe(200)
  await engine.rpc.session.logout()
  cutOff()
  expect((await whose()).status, 'on the server').toBe(401)
  const page = phone.openPage()
  onTestFinished(page.close)
  expect(await page.achat.startEngine().rpc.session.restore(), 'on the device').toBeNull()
})
