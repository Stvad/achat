// Whether what stands in for a browser is as strict as one.
import {expect, inject, it, onTestFinished} from 'vitest'
import {people, soon} from './achat.ts'
import {plainText} from './shared.ts'
import {createDatabases, openDatabases} from './storage.ts'
import {createDevice} from './world.ts'

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- to see that something doesn't happen

it('hears nothing without a connection, also not from a request that was under way', async () => {
  const {bob, roomId, open, phone} = await people()
  const {chat, untilItHas} = await open()
  await untilItHas(roomId)
  const said = () => chat.messages(roomId).map(({body}) => body)
  await plainText(bob, roomId, 'before')
  await soon(() => expect(said()).toContain('before'))
  await pause(500) // the next sync waits at the server by now
  phone.network.setOnline(false)
  await plainText(bob, roomId, 'meanwhile')
  await pause(500)
  expect(said()).not.toContain('meanwhile')
  phone.network.setOnline(true)
  await soon(() => expect(said()).toContain('meanwhile'))
})

it('sends nothing any more from a page that was closed', async () => {
  const {roomId, open, phone} = await people()
  const {chat, untilItHas, untilBobKnowsIt, cutOff} = await open()
  await Promise.all([untilItHas(roomId), untilBobKnowsIt()])
  const [asked, held, became] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<string>()]
  phone.network.between = async (request, send) => {
    if (!/\/send\/m\.room\.encrypted\//.test(request.url)) return send(request)
    asked.resolve()
    await held.promise
    const answer = send(request)
    answer.then(({status}) => became.resolve(`answered ${status}`), () => became.resolve('never sent'))
    return answer
  }
  void chat.sendText(roomId, {body: 'too late'}).catch(() => {})
  await asked.promise
  cutOff()
  held.resolve()
  expect(await became.promise).toBe('never sent')
})

it('drops what was being written when a page ends, and keeps no database open', async () => {
  const device = createDatabases()
  const [page, next] = [openDatabases(device), openDatabases(device)]
  const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const making = page.indexedDB.open('kept', 1)
  making.onupgradeneeded = () => making.result.createObjectStore('all')
  const database = await answer(making)
  const store = database.transaction('all', 'readwrite').objectStore('all')
  await answer(store.put('half', 'one'))
  store.put('half', 'two')
  page.end()
  const later = await answer(next.indexedDB.open('kept'))
  expect(await answer(later.transaction('all').objectStore('all').getAllKeys())).toEqual([])
  later.close()
  await answer(next.indexedDB.deleteDatabase('kept'))
  expect(await device.databases()).toEqual([])
})

it('sends a file as a browser does: says how much is out, ends when told to, and breaks off without a connection', async () => {
  const phone = createDevice({...inject('bundles'), page: 'var achat = {XMLHttpRequest}'})
  const {achat, close} = phone.openPage()
  onTestFinished(close)
  const send = (size: number) => {
    const sending = new (achat as unknown as {XMLHttpRequest: typeof XMLHttpRequest}).XMLHttpRequest()
    const [told, ended] = [[] as (string | number)[], Promise.withResolvers<void>()]
    sending.open('POST', `${inject('homeserver')}/_matrix/media/v3/upload`)
    sending.setRequestHeader('authorization', 'Bearer nobody')
    sending.upload.onprogress = ({loaded}) => void told.push(loaded)
    sending.upload.onload = () => void told.push('out')
    sending.onload = () => void told.push(sending.status, new TextDecoder().decode(sending.response as ArrayBuffer).includes('M_UNKNOWN_TOKEN') ? 'its words' : 'something else')
    sending.onerror = () => void told.push('broken off')
    sending.onabort = () => void told.push('ended')
    sending.onloadend = () => ended.resolve()
    sending.send(new Blob([new Uint8Array(size)]))
    return {sending, told, ended: ended.promise}
  }
  const whole = send(600_000)
  await whole.ended
  expect(whole.told).toEqual([262_144, 524_288, 600_000, 'out', 401, 'its words'])

  const asked: string[] = []
  phone.network.between = ({method}) => {
    asked.push(method)
    return new Promise(() => {})
  }
  const [one, other] = [send(10), send(10)]
  await soon(() => expect(asked).toHaveLength(2))
  one.sending.abort()
  phone.network.setOnline(false)
  await Promise.all([one.ended, other.ended])
  expect([one.told, other.told]).toEqual([['ended'], ['broken off']])
})

it('gives a lock to the next one when a page ends, and none to a page that has ended', async () => {
  const phone = createDevice({...inject('bundles'), page: 'var achat = {navigator, storage: typeof localStorage, node: typeof process}'})
  type Page = {navigator: Navigator; storage: string; node: string}
  const [first, second] = [phone.openPage(), phone.openPage()]
  onTestFinished(second.close)
  const {navigator: {locks}, storage, node} = first.achat as unknown as Page
  expect([storage, node]).toEqual(['object', 'undefined'])
  const got: string[] = []
  await new Promise<void>(has => { void locks.request('one', () => { has(); return new Promise(() => {}) }) })
  void (second.achat as unknown as Page).navigator.locks.request('one', () => { got.push('second') })
  await pause(20)
  expect(got).toEqual([])
  first.close()
  await soon(() => expect(got).toEqual(['second']))
  void locks.request('one', () => { got.push('first, though it’s closed') })
  await pause(20)
  expect(got).toEqual(['second'])
})
