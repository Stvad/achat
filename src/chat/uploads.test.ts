import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {toMessage} from './message'
import {createUploads} from './uploads'
import {forgetUploadNotes, readUploadNotes} from './uploadNotes'

const waiting = {status: 'failed', recoverable: true, error: '', blocked: null}
const file = (id: string, size: number, over: object = {}) => item(id, {is_own: true, transaction_id: id, event_id: null, send_state: waiting, content: {kind: 'video', filename: `${id}.mp4`, size}, ...over})
const ended = {sendMs: 5, answerMs: null, status: null}
let items: TimelineItemView[]
const start = () => {
  const {engine, tellOfUpload} = fakeEngine({})
  const read = (roomId: string, one: TimelineItemView) => toMessage(one, roomId, '@me:x')
  const uploads = createUploads({engine, onDispose: () => {}, changed: vi.fn(async () => {})} as unknown as ChatCore, {itemsIn: () => items, read})
  const fail = (size: number, status: number | null = null) => tellOfUpload({...ended, size, sent: 9, state: 'failed', status, answerMs: status && 1})
  return {...uploads, tellOfUpload, fail, message: (one: TimelineItemView) => read('!r', one) as Message}
}
beforeEach(async () => {
  items = [file('film', 100), item('after', {is_own: true, event_id: null, send_state: {status: 'sending', progress: null}})]
  await forgetUploadNotes()
})
afterEach(() => { vi.restoreAllMocks() })

it('says how much of a file has gone out, and begins anew with each try', () => {
  const {api, tellOfUpload, fail, message} = start()
  const film = message(items[0])
  expect(api.share(film)).toBe(0)
  tellOfUpload({size: 100, sent: 40, state: 'going'})
  expect([api.share(film), api.share(message(file('other', 7)))]).toEqual([0.4, 0])
  fail(100)
  expect(api.share(film)).toBe(0)
})

it('names the one that keeps failing, with what the server said last', () => {
  const {api, fail} = start()
  fail(100)
  fail(100)
  expect(api.stuck('!r')).toBeNull()
  fail(100, 502)
  expect(api.stuck('!r')).toMatchObject({message: {body: 'film.mp4'}, failures: 3, status: 502, holdsUp: true})
  items = [items[0]]
  expect(api.stuck('!r')?.holdsUp).toBe(false)
  items = [file('film', 100, {send_state: null, event_id: '$film'})]
  expect(api.stuck('!r'), 'once it’s sent').toBeNull()
})

it('doesn’t count what fails without a connection', () => {
  const {api, fail} = start()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  for (let i = 0; i < 5; i++) fail(100)
  expect(api.stuck('!r')).toBeNull()
})

it('counts anew for a file that was given up or has arrived', () => {
  const {api, fail, forget, tellOfUpload, message} = start()
  for (let i = 0; i < 3; i++) fail(100)
  forget(message(items[0]))
  expect(readUploadNotes()).toMatchObject([{tries: 3, end: 'cancelled'}])
  expect(api.stuck('!r')).toBeNull()
  for (let i = 0; i < 3; i++) fail(100)
  tellOfUpload({...ended, size: 100, sent: 100, state: 'sent', status: 200, answerMs: 2})
  expect(api.stuck('!r')).toBeNull()
})

it('notes the tries of one file together, on the device, and nothing about small ones that arrived', () => {
  const {ready, fail, tellOfUpload} = start()
  tellOfUpload({...ended, size: 10, sent: 10, state: 'sent', status: 200, answerMs: 2})
  ready(100, 70)
  tellOfUpload({size: 100, sent: 0, state: 'going'})
  for (let i = 0; i < 6; i++) fail(100, i === 0 ? 502 : null)
  tellOfUpload({...ended, size: 100, sent: 100, state: 'sent', status: 200, answerMs: 2})
  fail(100)
  const [first, second, ...others] = readUploadNotes()
  expect(first).toMatchObject({size: 100, readyMs: 70, storedMs: expect.any(Number), tries: 7, end: 'sent'})
  expect(first.last.map(({status}) => status), 'only the last ones').toEqual([null, null, null, null, 200])
  expect(second).toMatchObject({tries: 1, end: null, readyMs: null, storedMs: null})
  expect(others).toEqual([])
  for (let size = 1; size < 30; size++) fail(size)
  expect(readUploadNotes().length).toBe(10)
})

it('doesn’t trip over notes that make no sense', () => {
  localStorage.setItem('achat.uploads', '{')
  start().fail(100)
  expect(readUploadNotes().length).toBe(1)
})
