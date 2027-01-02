// achat ends, or another tab takes over, between two things that the engine notes about what it sends: engine/patches/matrix-rust-sdk/0014-finish-interrupted-writes.patch
// (#1112). Endings at any other moment are in endedAnywhere.test.ts.
import {expect, it, onTestFinished, vi} from 'vitest'
import {soon, type Started} from './achat.ts'
import {answerOf} from './databases.ts'
import {isSend, isUpload} from './network.ts'
import {sendingFiles, sendPhoto} from './sendingFiles.ts'
import {eventsIn} from './shared.ts'
import {DATABASES} from './storage.ts'

const [LINE, AFTER] = ['room_send_queue', 'room_dependent_send_queue']
/** The engine has noted that the file's message may go, and is about to note that upload `nth` is done. Then `act` has its turn first. With `later`, that's
 *  so many writes to what waits later: 3 is when the next upload is in line, and the engine is about to cross off that it has to do that. */
const atUpload = async (act: (now: {before: Started; database: IDBDatabase; openAnother: () => Promise<Started>}) => void, nth = 1, sendIt?: (achat: Started, roomId: string) => Promise<void>, later = 0) => {
  const all = await sendingFiles()
  const {open, phone} = all
  const acted = Promise.withResolvers<void>()
  const isLater = later > 0
  let [isUploaded, before] = [false, null as Awaited<ReturnType<typeof open>> | null]
  const {transaction} = DATABASES.IDBDatabase!.prototype as IDBDatabase
  // Before achat opens its databases, because those keep the one they find then.
  const writing = vi.spyOn(DATABASES.IDBDatabase!.prototype as IDBDatabase, 'transaction').mockImplementation(function (this: IDBDatabase, stores, ...how) {
    const isWrite = how[0] === 'readwrite' && [stores].flat().some(name => name === LINE || (isLater && name === AFTER))
    if (isUploaded && isWrite && later-- <= 0) {
      isUploaded = false
      act({before: before!, database: this, openAnother: open})
      acted.resolve()
    }
    return transaction.call(this, stores, ...how)
  })
  onTestFinished(() => writing.mockRestore())
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (isUpload(request)) isUploaded = --nth === 0
    return answer
  }
  before = await open()
  // Nobody answers that any more if achat has ended by then.
  ;(sendIt ? sendIt(before, all.roomId) : before.sendFile('plan.bin', 1000)).catch(acted.reject)
  await acted.promise
  return {...all, before}
}
const endedAtUpload = (...how: [nth?: number, sendIt?: (achat: Started, roomId: string) => Promise<void>, later?: number]) => atUpload(({before}) => before.cutOff(), ...how)
const inDatabase = async <T>(databases: IDBFactory, act: (database: IDBDatabase) => Promise<T>) => {
  const {name} = (await databases.databases()).find(({name}) => /^achat-account-[^:]+$/.test(name!))!
  const database = await answerOf(databases.open(name!))
  try {
    return await act(database)
  } finally {
    database.close()
  }
}
const waitingOn = (databases: IDBFactory) => inDatabase(databases, async database => {
  const both = database.transaction([LINE, AFTER])
  const [waiting, after] = await Promise.all([LINE, AFTER].map(name => answerOf(both.objectStore(name).getAll()) as Promise<unknown[][]>))
  return {version: database.version, waiting: waiting!, after: after!}
})
const kindsIn = (lists: unknown[][]) => [...new Set(lists.flat().map(one => Object.keys((one as {kind: object}).kind)[0]))].sort()

it('sends the file once, and goes on sending, also in threads', async () => {
  const {open, bob, names, events, arrives, roomId, phone} = await endedAtUpload()
  const {waiting, after} = await waitingOn(phone.databases)
  expect([kindsIn(waiting), kindsIn(after), (after[0]![0] as {parent_key: object}).parent_key]).toEqual([['MediaUpload'], ['FinishUpload'], {Media: expect.anything()}])
  const achat = await open()
  await soon(() => expect(names()).toContain('plan.bin'))
  await achat.say('did you get it?')
  const root = events()[names().indexOf('plan.bin')]!.getId()!
  await achat.chat.threads.in(roomId, root).sendText(roomId, {body: 'it has all the dates'})
  await soon(() => expect(eventsIn(bob, roomId).map(event => event.getContent().body).slice(-3)).toEqual(['plan.bin', 'did you get it?', 'it has all the dates']))
  await arrives('plan.bin', 1000)
})

it.each([1, 2])('does so with a photo, ended after upload %i of its two', async nth => {
  const {open, names, arrives} = await endedAtUpload(nth, (achat, roomId) => sendPhoto(achat, roomId, 'lake.jpg'))
  const achat = await open()
  await achat.say('did you get it?')
  await soon(() => expect(names().slice(-2)).toEqual(['lake.jpg', 'did you get it?']))
  await arrives('lake.jpg', 1000)
})

it.each([['a file', 1], ['a photo after its small picture', 1], ['a photo', 2]] as const)('sends %s also if nobody opens the room', async (what, nth) => {
  const {openList, names, arrives} = await endedAtUpload(nth, what === 'a file' ? undefined : (achat, roomId) => sendPhoto(achat, roomId, 'plan.bin'))
  await openList()
  await soon(() => expect(names().at(-1)).toBe('plan.bin'))
  await arrives('plan.bin', 1000)
})

it('sends a photo and goes on, if achat ended when its upload was in line after that of its small picture', async () => {
  const {openList, names, arrives, phone, roomId} = await endedAtUpload(1, (achat, roomId) => sendPhoto(achat, roomId, 'lake.jpg'), 3)
  const {waiting, after} = await waitingOn(phone.databases)
  const [ids, noted] = [waiting.flat(), after.flat()].map(all => (all as {transaction_id?: string; own_transaction_id?: string}[]).map(one => one.transaction_id ?? one.own_transaction_id))
  expect(ids).toHaveLength(1)
  expect(noted, 'or achat ended at another moment').toEqual(expect.arrayContaining(ids!))
  const {chat} = await openList()
  await soon(() => expect(names().at(-1)).toBe('lake.jpg'))
  await chat.sendText(roomId, {body: 'did you get it?'})
  await soon(() => expect(names().slice(-2)).toEqual(['lake.jpg', 'did you get it?']))
  await arrives('lake.jpg', 1000)
})

it('sends what has waited behind such an upload since an earlier achat, each once and in order', async () => {
  const {open, names, phone, hold} = await endedAtUpload()
  const upload = (await waitingOn(phone.databases)).waiting[0]![0] as object
  const before = await open()
  await soon(() => expect(names()).toContain('plan.bin'))
  hold(isSend)
  await before.say('did you get it?')
  await before.say('hello?')
  await soon(() => expect(before.find('hello?')?.status).toBe('sending'))
  before.cutOff()
  phone.network.between = null
  // As the engine leaves it once it has tried that upload again.
  await inDatabase(phone.databases, async database => {
    const line = database.transaction(LINE, 'readwrite').objectStore(LINE)
    const [room] = await answerOf(line.getAllKeys())
    const waiting = await answerOf(line.get(room!)) as object[]
    expect(waiting).toHaveLength(2)
    await answerOf(line.put([{...upload, error: 'MissingMediaContent'}, ...waiting], room))
  })

  await open()
  await soon(() => expect(names().slice(-3)).toEqual(['plan.bin', 'did you get it?', 'hello?']))
})

it('does no harm when another tab takes over between the two', async () => {
  let other: Promise<Started> | undefined
  const {names, arrives, roomId} = await atUpload(({openAnother}) => { other = openAnother() })
  await (await other!).chat.sendText(roomId, {body: 'did you get it?'})
  await soon(() => expect(names().slice(-2)).toEqual(['plan.bin', 'did you get it?']))
  await arrives('plan.bin', 1000)
})

it.each([0, 2])('has nothing left of a file that was taken back, also if achat ended before the engine had let go of all of it, and can’t read what was noted %i times', async times => {
  const {start, hold, names, phone, roomId} = await sendingFiles()
  const before = await start()
  hold(isUpload)
  void sendPhoto(before, roomId, 'lake.jpg')
  await soon(() => expect(before.find('lake.jpg')).toBeDefined())
  const ended = Promise.withResolvers<void>()
  const {delete: remove} = DATABASES.IDBObjectStore!.prototype as IDBObjectStore
  const removing = vi.spyOn(DATABASES.IDBObjectStore!.prototype as IDBObjectStore, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
    if (this.name === LINE) this.transaction.addEventListener('complete', () => {
      before.cutOff()
      ended.resolve()
    })
    return remove.call(this, key)
  })
  onTestFinished(() => removing.mockRestore())
  void before.chat.outbox.drop(before.find('lake.jpg')!)
  await ended.promise
  removing.mockRestore()
  phone.network.between = null

  const {get} = DATABASES.IDBObjectStore!.prototype as IDBObjectStore
  let failures = 0
  const reading = vi.spyOn(DATABASES.IDBObjectStore!.prototype as IDBObjectStore, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    if (this.name !== AFTER || failures === times) return get.call(this, key)
    failures++
    throw new DOMException('No', 'UnknownError')
  })
  onTestFinished(() => reading.mockRestore())
  const {say, find} = await start()
  await say('never mind')
  await soon(() => expect(names().at(-1)).toBe('never mind'))
  await soon(() => expect(find('lake.jpg')).toBeUndefined())
  expect(names()).not.toContain('lake.jpg')
  expect(failures).toBe(times)
})
