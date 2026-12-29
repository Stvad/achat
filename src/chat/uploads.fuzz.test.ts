import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {toMessage} from './message'
import {createUploads} from './uploads'

// Two rooms, each with a queue as the engine has it: a film's cover goes out first, then the film, then its message, and only
// then what was written after it. Any of it can fail, be refused, or be given up. What's said about a message has to be what
// happened to its own files, also if others have the same name. The two rooms never have files of the same size.

interface Waiting {
  id: string
  /** Null for a text. */
  file: {name: string; size: number; cover: number | null} | null
  part: 'cover' | 'film' | 'message'
  sent: number | null
  failures: number
  refused: boolean
}
const ROOMS = ['a', 'b'] as const
const step = fc.record({
  act: fc.constantFrom('text', 'film', 'film', 'go', 'go', 'fail', 'fail', 'fail', 'fail', 'arrive', 'arrive', 'refuse', 'retry', 'drop'),
  room: fc.constantFrom(...ROOMS), name: fc.constantFrom('video.mp4', 'film.mp4'), hasCover: fc.boolean(), which: fc.nat(3), part: fc.integer({min: 1, max: 9}), status: fc.constantFrom(null, 502),
})

fuzz('says of each message what happened to its own file', 300, fc.property(fc.array(step, {maxLength: 40}), steps => {
  localStorage.clear()
  const queues: Record<string, Waiting[]> = {a: [], b: []}
  let [ids, sizes] = [0, 100]
  const toItem = ({id, file, refused}: Waiting): TimelineItemView => item(id, {
    is_own: true, event_id: null, transaction_id: id, send_state: refused ? {status: 'failed', recoverable: false, error: '', blocked: null} : {status: 'sending', progress: null},
    ...file && {content: {kind: 'video', filename: file.name}},
  })
  const {engine, tellOfUpload} = fakeEngine({})
  const read = (roomId: string, one: TimelineItemView) => toMessage(one, roomId, '@me:x')
  const {api, handOver, givingUp} = createUploads({engine, onDispose: () => {}, changed: vi.fn(async () => {})} as unknown as ChatCore, {itemsIn: roomId => queues[roomId].map(toItem), read})
  const messageOf = (roomId: string, waiting: Waiting) => read(roomId, toItem(waiting)) as Message
  const ended = {sendMs: 1, answerMs: null}
  const shareOf = (message: Message) => {
    const way = api.of(message)
    return way ? way.sent / way.size : 0
  }

  for (const {act, room, name, hasCover, which, part, status} of steps) {
    const queue = queues[room]
    const [first] = queue
    const file = first?.file
    const size = file && (first.part === 'cover' ? file.cover! : file.size)
    if (act === 'text') queue.push({id: `${++ids}`, file: null, part: 'message', sent: null, failures: 0, refused: false})
    else if (act === 'film') {
      const cover = hasCover ? ++sizes : null
      const film = {name, size: ++sizes, cover}
      handOver(room, film, cover, 1)
      queue.push({id: `${++ids}`, file: film, part: hasCover ? 'cover' : 'film', sent: null, failures: 0, refused: false})
    } else if (act === 'drop' && queue.length) {
      const dropped = queue[which % queue.length]
      const settle = givingUp(messageOf(room, dropped))
      queue.splice(queue.indexOf(dropped), 1)
      settle()
      if (dropped === first && size && first.sent !== null && first.part !== 'message') tellOfUpload({...ended, size, sent: 0, state: 'cancelled', status: null})
    } else if (act === 'retry' && first?.refused) first.refused = false
    else if (!first || first.refused) continue
    else if (first.part === 'message') {
      if (act === 'arrive') queue.shift()
    } else if (act === 'go') {
      first.sent = Math.floor(size! * part / 9)
      tellOfUpload({size: size!, sent: first.sent, state: 'going'})
    } else if (act === 'arrive') {
      tellOfUpload({...ended, size: size!, sent: size!, state: 'sent', status: 200})
      Object.assign(first, {part: first.part === 'cover' ? 'film' : 'message', sent: null, failures: 0})
    } else if (act === 'fail' || act === 'refuse') {
      tellOfUpload({...ended, size: size!, sent: 0, state: 'failed', status: act === 'refuse' ? 413 : status})
      Object.assign(first, {sent: null, failures: act === 'refuse' ? 0 : first.failures + 1, refused: act === 'refuse'})
    }

    for (const roomId of ROOMS) {
      const [head, ...others] = queues[roomId]
      const isStuck = !!head?.file && !head.refused && head.failures >= 3
      expect(api.stuck(roomId)?.message.transactionId).toBe(isStuck ? head.id : undefined)
      if (isStuck) expect(api.stuck(roomId)!.holdsUp).toBe(others.length > 0)
      if (!head || head.refused) continue
      const share = !head.file ? 0 : head.part === 'message' ? 1 : head.part === 'film' ? (head.sent ?? 0) / head.file.size : 0
      expect(shareOf(messageOf(roomId, head))).toBe(share)
      for (const other of others) expect(shareOf(messageOf(roomId, other))).toBe(0)
    }
  }
}))
