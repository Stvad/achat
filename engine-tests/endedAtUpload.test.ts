// achat ended just as a file had been uploaded. What's taken out of the line then, and what never is, is in src/engine/finishedUploads.test.ts.
import {expect, it, vi} from 'vitest'
import {soon} from './achat.ts'
import {answerOf} from './databases.ts'
import {isUpload} from './network.ts'
import {fileOf, sendingFiles} from './sendingFiles.ts'
import {eventsIn} from './shared.ts'
import {DATABASES} from './storage.ts'

type Opened = Awaited<ReturnType<Awaited<ReturnType<typeof sendingFiles>>['open']>>
const LINE = 'room_send_queue'
/** The engine has noted that the file's message may go, but not that the upload is done. */
const endedAtUpload = async (nth = 1, sendIt: (achat: Opened, roomId: string) => Promise<void> = ({sendFile}) => sendFile('plan.bin', 1000)) => {
  const all = await sendingFiles()
  const {open, phone} = all
  const ended = Promise.withResolvers<void>()
  let [isUploaded, end] = [false, () => {}]
  const {transaction} = DATABASES.IDBDatabase!.prototype as IDBDatabase
  // Before achat opens its databases, because those keep the one they find then.
  const writing = vi.spyOn(DATABASES.IDBDatabase!.prototype as IDBDatabase, 'transaction').mockImplementation(function (this: IDBDatabase, stores, ...how) {
    if (isUploaded && how[0] === 'readwrite' && [stores].flat().includes(LINE)) {
      isUploaded = false
      end()
      ended.resolve()
    }
    return transaction.call(this, stores, ...how)
  })
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (isUpload(request)) isUploaded = --nth === 0
    return answer
  }
  const before = await open()
  end = before.cutOff
  await sendIt(before, all.roomId)
  await ended.promise
  writing.mockRestore()
  return all
}
const lineOf = async <T>(databases: IDBFactory, act: (line: IDBObjectStore) => Promise<T>) => {
  const {name} = (await databases.databases()).find(({name}) => /^achat-account-[^:]+$/.test(name!))!
  const database = await answerOf(databases.open(name!))
  try {
    return await act(database.transaction(LINE, 'readwrite').objectStore(LINE))
  } finally {
    database.close()
  }
}

it('sends the file once, and goes on sending, also in threads', async () => {
  const {open, bob, names, events, arrives, roomId} = await endedAtUpload()
  const achat = await open()
  await soon(() => expect(names()).toContain('plan.bin'))
  await achat.say('did you get it?')
  const root = events()[names().indexOf('plan.bin')]!.getId()!
  await achat.chat.threads.in(roomId, root).sendText(roomId, {body: 'it has all the dates'})
  await soon(() => expect(eventsIn(bob, roomId).map(event => event.getContent().body).slice(-3)).toEqual(['plan.bin', 'did you get it?', 'it has all the dates']))
  await arrives('plan.bin', 1000)
})

// The small picture of a photo goes up first, in an upload of its own.
it.each([1, 2])('does so with a photo, ended after upload %i of its two', async nth => {
  const {open, names, arrives} = await endedAtUpload(nth, ({engine}, roomId) => engine.sendAttachment({
    room_id: roomId, filename: 'lake.jpg', mime: 'image/jpeg', caption: null, formatted_caption: null, thread_root: null, mentions: [], mentions_room: false, spoiler: false,
    info: {width: 320, height: 240, duration_ms: null, blurhash: null, voice: false, waveform: null, animated: null, audio_metadata: null, gif: false},
  }, fileOf('lake.jpg', 1000), {file: new Blob(['a picture'], {type: 'image/jpeg'}), width: 32, height: 24}))
  const achat = await open()
  await achat.say('did you get it?')
  await soon(() => expect(names().slice(-2)).toEqual(['lake.jpg', 'did you get it?']))
  await arrives('lake.jpg', 1000)
})

it('sends what has waited behind such an upload since an earlier achat, each once and in order', async () => {
  const {open, names, phone, hold} = await endedAtUpload()
  const [[upload]] = await lineOf(phone.databases, line => answerOf(line.getAll())) as [[object]]
  const before = await open()
  await soon(() => expect(names()).toContain('plan.bin'))
  hold(({url}) => url.includes('/send/'))
  await before.say('did you get it?')
  await before.say('hello?')
  await soon(() => expect(before.find('hello?')?.status).toBe('sending'))
  before.cutOff()
  phone.network.between = null
  // As the engine leaves it once it has tried that upload again.
  await lineOf(phone.databases, async line => {
    const [room] = await answerOf(line.getAllKeys())
    const waiting = await answerOf(line.get(room!)) as object[]
    expect(waiting).toHaveLength(2)
    await answerOf(line.put([{...upload, error: 'MissingMediaContent'}, ...waiting], room))
  })

  await open()
  await soon(() => expect(names().slice(-3)).toEqual(['plan.bin', 'did you get it?', 'hello?']))
})
