import {IDBFactory} from 'fake-indexeddb'
import {afterEach, expect, it, vi} from 'vitest'
import {takeOutFinishedUploads} from './finishedUploads'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const NAME = 'achat-account-a1'
const answerOf = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error!)
})
const text = (id: string) => ({transaction_id: id, kind: {Event: {content: {}}}, error: null})
const upload = (id: string, error: unknown = null) => ({transaction_id: id, kind: {MediaUpload: {related_to: `message of ${id}`}}, error})
const messageOf = (id: string, parent_key: unknown = null) => ({own_transaction_id: `message of ${id}`, parent_transaction_id: id, parent_key})
const THERE = {Media: {file: {url: 'mxc://here/plan'}}}

/** What a room still has in line, given what was in it and what waits for that. */
const leftOf = async (waiting: unknown, after?: unknown, name = NAME) => {
  const databases = new IDBFactory()
  const opening = databases.open(name)
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('room_send_queue').put(waiting, 'room')
    const store = opening.result.createObjectStore('room_dependent_send_queue')
    if (after !== undefined) store.put(after, 'room')
  }
  ;(await answerOf(opening)).close()
  await takeOutFinishedUploads(databases)
  const again = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = databases.open(name, 2)
    opening.onblocked = () => reject(new Error('It’s still open, and nobody could sign out.'))
    opening.onsuccess = () => resolve(opening.result)
  })
  return answerOf<unknown>(again.transaction('room_send_queue').objectStore('room_send_queue').get('room'))
}

it('takes out an upload that the server has, and leaves what waits behind it', async () => {
  expect(await leftOf([upload('plan'), text('hello')], [messageOf('plan', THERE)])).toEqual([text('hello')])
  expect(await leftOf([upload('plan')], [messageOf('plan', THERE)])).toBeUndefined()
})

it('takes out one that the engine finds no content for any more, once nothing waits for it', async () => {
  expect(await leftOf([upload('plan', 'MissingMediaContent'), text('hello'), text('hello?')])).toEqual([text('hello'), text('hello?')])
})

it.each<[string, unknown, unknown?]>([
  ['an upload that hasn’t been there yet', [upload('plan')], [messageOf('plan')]],
  ['one that only some of what waits for it knows the address of', [upload('plan')], [messageOf('plan', THERE), messageOf('plan')]],
  ['one beside another that’s done', [upload('plan')], [messageOf('map', THERE)]],
  ['one whose content is missing while its message still waits for it', [upload('plan', 'MissingMediaContent')], [messageOf('plan')]],
  ['one that failed for another reason', [upload('plan', {GenericApiError: {msg: 'No'}})]],
  ['one that nothing waits for yet', [upload('plan')]],
  ['messages, whatever became of them', [text('hello'), {...text('hello?'), error: 'MissingMediaContent'}], [messageOf('hello', THERE)]],
  ['what an older engine wrote', [{transaction_id: 'hello', event: {}, is_wedged: true}]],
  ['what’s in another form', {encrypted: 'x'}, [messageOf('plan', THERE)]],
  ['what has something in another form beside it', [upload('plan', 'MissingMediaContent')], {encrypted: 'x'}],
])('leaves %s', async (_, waiting, after) => {
  expect(await leftOf(waiting, after)).toEqual(waiting)
})

it('leaves the databases of others alone', async () => {
  const done = [upload('plan', 'MissingMediaContent')]
  expect(await leftOf(done, undefined, 'other-account-a1')).toEqual(done)
})

it('keeps nobody from starting, whatever the storage does', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await takeOutFinishedUploads({databases: async () => { throw new Error('No') }} as unknown as IDBFactory)
  expect(warned).toHaveBeenCalledOnce()
  await takeOutFinishedUploads(new IDBFactory())

  vi.useFakeTimers()
  let isOver = false
  void takeOutFinishedUploads({databases: () => new Promise(() => {})} as unknown as IDBFactory).then(() => { isOver = true })
  await vi.advanceTimersByTimeAsync(2000)
  expect(isOver).toBe(true)
})
