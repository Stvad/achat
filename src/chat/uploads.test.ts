import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {toMessage} from './message'
import {createUploads} from './uploads'
import {forgetUploadNotes, readUploadNotes} from './uploadNotes'
import {forgetUploadSpeed, usualUploadSpeed} from './uploadSpeed'

const waiting = {status: 'failed', recoverable: true, error: '', blocked: null}
/** Of a film the engine doesn't say how large it is. */
const film = (id: string, over: object = {}) => item(id, {is_own: true, transaction_id: id, event_id: null, send_state: waiting, content: {kind: 'video', filename: `${id}.mp4`}, ...over})
const text = item('after', {is_own: true, transaction_id: 'after', event_id: null, send_state: {status: 'sending', progress: null}})
let rooms: Record<string, TimelineItemView[]>
const start = () => {
  const {engine, tellOfUpload} = fakeEngine({})
  const changed = vi.fn(async () => {})
  const read = (roomId: string, one: TimelineItemView) => toMessage(one, roomId, '@me:x')
  const uploads = createUploads({engine, onDispose: () => {}, changed} as unknown as ChatCore, {itemsIn: roomId => rooms[roomId] ?? [], read})
  const ended = {sendMs: 5, answerMs: 2}
  const shareOf = (message: Message) => {
    const way = uploads.api.of(message)
    return way ? way.sent / way.size : 0
  }
  return {
    ...uploads, shareOf, changed, message: (roomId: string, at = 0) => read(roomId, rooms[roomId][at]) as Message,
    going: (size: number, sent = 0) => tellOfUpload({size, sent, state: 'going'}),
    fail: (size: number, status: number | null = null, times = 1) => { for (let i = 0; i < times; i++) tellOfUpload({...ended, size, sent: 9, state: 'failed', status}) },
    arrive: (size: number) => tellOfUpload({...ended, size, sent: size, state: 'sent', status: 200}),
    cancelled: (size: number) => tellOfUpload({...ended, size, sent: 1, state: 'cancelled', status: null}),
  }
}
beforeEach(async () => {
  rooms = {a: [film('film'), text], b: []}
  await forgetUploadNotes()
  await forgetUploadSpeed()
})
afterEach(() => { vi.restoreAllMocks() })

it('says how much of a film has gone out, and begins anew with each try', () => {
  const {shareOf, handOver, going, fail, arrive, changed, message} = start()
  handOver('a', {name: 'film.mp4', size: 100}, 7, 1)
  expect(shareOf(message('a'))).toBe(0)
  going(7, 5)
  expect(shareOf(message('a')), 'that’s only its cover').toBe(0)
  arrive(7)
  going(100, 40)
  expect([shareOf(message('a')), shareOf(message('a', 1))]).toEqual([0.4, 0])
  fail(100)
  expect(shareOf(message('a'))).toBe(0)
  arrive(100)
  expect(shareOf(message('a')), 'until its message has gone out').toBe(1)
  expect(changed).toHaveBeenCalledTimes(5)
  handOver('a', {name: 'film.mp4', size: 100}, 7, 1)
  expect(shareOf(message('a')), 'the same film again').toBe(0)
})

it('says since when all of it is out, and when the server has it', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
  const {api, handOver, going, fail, arrive, message} = start()
  handOver('a', {name: 'film.mp4', size: 4e6}, null, 1)
  going(4e6)
  now.mockReturnValue(2000)
  going(4e6, 4e6)
  now.mockReturnValue(3000)
  going(4e6, 4e6)
  expect(api.of(message('a'))).toEqual({size: 4e6, sent: 4e6, beganAt: 1000, allOutAt: 2000, isIn: false, usualSpeed: null, goesOn: false})
  fail(4e6)
  expect(api.of(message('a')), 'between two tries').toBeNull()
  going(4e6, 7)
  expect(api.of(message('a')), 'the next one').toMatchObject({sent: 7, beganAt: 3000, allOutAt: null})
  arrive(4e6)
  expect(api.of(message('a'))).toMatchObject({sent: 4e6, isIn: true})
  expect(usualUploadSpeed(), 'for the next file').toBe(4e6 / .007)
  handOver('a', {name: 'film.mp4', size: 4e6}, null, 1)
  going(4e6)
  expect(api.of(message('a'))).toMatchObject({sent: 0, isIn: false, usualSpeed: 4e6 / .007})
})

it('begins anew for the same film in the next room', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
  const {api, handOver, going, arrive, message} = start()
  rooms.b = [film('film')]
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  going(100, 100)
  handOver('b', {name: 'film.mp4', size: 100}, null, 1)
  arrive(100)
  now.mockReturnValue(5000)
  going(100)
  expect(api.of(message('b'))).toMatchObject({sent: 0, beganAt: 5000, allOutAt: null})
})

it('names a film that keeps failing, with what the server said last', () => {
  const {api, handOver, fail} = start()
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  fail(100, null, 2)
  expect(api.stuck('a')).toBeNull()
  fail(100, 502)
  expect(api.stuck('a')).toMatchObject({message: {body: 'film.mp4'}, status: 502, holdsUp: true})
  rooms.a = [film('film')]
  expect(api.stuck('a')?.holdsUp).toBe(false)
  rooms.a = [film('film', {send_state: null, event_id: '$film'}), text]
  expect(api.stuck('a'), 'once it’s sent').toBeNull()
})

it('names it also when only its cover fails, which goes out first', () => {
  const {api, handOver, fail} = start()
  handOver('a', {name: 'film.mp4', size: 100}, 7, 1)
  fail(7, 502, 3)
  expect(api.stuck('a')).toMatchObject({message: {body: 'film.mp4'}, status: 502})
})

it('keeps to the room that the file is for', () => {
  const {api, shareOf, handOver, going, fail, message} = start()
  rooms.b = [film('other')]
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  handOver('b', {name: 'other.mp4', size: 200}, null, 1)
  going(200, 50)
  fail(100, null, 3)
  expect([api.stuck('a')?.message.body, api.stuck('b'), shareOf(message('b'))]).toEqual(['film.mp4', null, 0.25])
})

it('doesn’t take a healthy file for another that fails elsewhere, or did here before', () => {
  const {api, shareOf, handOver, going, fail, givingUp, message} = start()
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  fail(100, null, 3)
  givingUp(message('a'))()
  rooms = {a: [film('small')], b: [film('film')]}
  handOver('b', {name: 'film.mp4', size: 100}, null, 1)
  handOver('a', {name: 'small.mp4', size: 10}, null, 1)
  going(10, 5)
  fail(100, null, 3)
  expect([api.stuck('a'), shareOf(message('a')), api.stuck('b')?.message.body]).toEqual([null, 0.5, 'film.mp4'])
})

it('tells two of the same name in one room apart by their order', () => {
  const {shareOf, handOver, going, arrive, message} = start()
  rooms.a = [film('1'), film('2')].map(one => ({...one, content: {kind: 'video', filename: 'video.mp4'}}) as unknown as TimelineItemView)
  handOver('a', {name: 'video.mp4', size: 100}, null, 1)
  handOver('a', {name: 'video.mp4', size: 200}, null, 1)
  going(100, 50)
  expect(shareOf(message('a'))).toBe(0.5)
  arrive(100)
  rooms.a = rooms.a.slice(1)
  expect(shareOf(message('a')), 'that was the one before').toBe(0)
})

it('still tells them apart when a later one was given up', () => {
  const {shareOf, handOver, going, givingUp, message} = start()
  rooms.a = [film('1'), film('2')].map(one => ({...one, content: {kind: 'video', filename: 'video.mp4'}}) as unknown as TimelineItemView)
  for (const size of [100, 200]) handOver('a', {name: 'video.mp4', size}, null, 1)
  const settle = givingUp(message('a', 1))
  rooms.a = rooms.a.slice(0, 1)
  settle()
  going(100, 50)
  expect(shareOf(message('a'))).toBe(0.5)
})

it('doesn’t take a new file for one from before achat was started', () => {
  const {api, handOver, fail} = start()
  fail(300, null, 3)
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  expect(api.stuck('a')).toBeNull()
  rooms = {a: [], b: [film('old')]}
  handOver('a', {name: 'x.mp4', size: 300}, null, 1)
  expect(api.stuck('b'), 'nor the other way round').toBeNull()
})

it('says nothing about a file from before achat was started, which could be for any room', () => {
  const {api, shareOf, fail, going, message} = start()
  fail(100, null, 3)
  expect(api.stuck('a')).toBeNull()
  going(100, 50)
  expect(shareOf(message('a'))).toBe(0)
})

it('forgets a file that the engine didn’t take, or the next of that name would be taken for it', () => {
  const {shareOf, handOver, going, message} = start()
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  const takeBack = handOver('a', {name: 'film.mp4', size: 200}, null, 1)
  takeBack()
  takeBack() // it's gone already
  going(100, 50)
  expect(shareOf(message('a'))).toBe(0.5)
})

it('doesn’t count what fails without a connection, nor what the engine won’t try again', () => {
  const {api, handOver, fail} = start()
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  fail(100, null, 5)
  online.mockReturnValue(true)
  fail(100, 413, 3)
  expect(api.stuck('a')).toBeNull()
  fail(100, 502, 2)
  expect(api.stuck('a')).toBeNull()
})

it('counts anew for a file that was given up or has arrived, and notes the first once', () => {
  const {api, handOver, going, fail, cancelled, arrive, givingUp, message} = start()
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  fail(100, null, 3)
  givingUp(message('a'))()
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  expect(api.stuck('a')).toBeNull()
  expect(readUploadNotes()).toMatchObject([{tries: 3, end: 'cancelled'}])
  fail(100, null, 3)
  going(100)
  const settle = givingUp(message('a'))
  settle()
  cancelled(100)
  handOver('a', {name: 'film.mp4', size: 100}, null, 1)
  expect(readUploadNotes()).toMatchObject([{tries: 3}, {tries: 4, end: 'cancelled'}])
  fail(100, null, 3)
  expect(api.stuck('a')).not.toBeNull()
  arrive(100)
  fail(100, null, 2)
  expect(api.stuck('a')).toBeNull()
})

it('notes the tries of each file together, on the device, and nothing about small ones that arrived', () => {
  const {handOver, going, fail, arrive} = start()
  arrive(10)
  handOver('a', {name: 'film.mp4', size: 100}, null, 70)
  going(100)
  fail(100, 502)
  fail(200)
  fail(100, null, 5)
  arrive(100)
  arrive(2e6)
  const [other, first, large, ...others] = readUploadNotes()
  expect(other).toMatchObject({size: 200, tries: 1, end: null, readyMs: null})
  expect(first).toMatchObject({size: 100, readyMs: 70, storedMs: expect.any(Number), tries: 7, end: 'sent'})
  expect(first.last.map(({status}) => status), 'only the last ones').toEqual([null, null, null, null, 200])
  expect(large).toMatchObject({size: 2e6, tries: 1, end: 'sent'})
  expect(others).toEqual([])
  for (let size = 300; size < 330; size++) fail(size)
  expect(readUploadNotes().length).toBe(10)
})

it.each(['{', '7', '[null, {"size":100,"end":null}]'])('doesn’t trip over notes that make no sense (%s)', kept => {
  localStorage.setItem('achat.uploads', kept)
  start().fail(100)
  expect(readUploadNotes()).toMatchObject([{size: 100, tries: 1}])
})
