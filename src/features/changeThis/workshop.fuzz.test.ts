import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {ChatApi, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {forgetWorkshop, workshop} from './workshop'

// The Worker's answers and the marks of rooms come in any order, while conversations change and people sign in and out. Whatever
// happens, the conversation it finds is one that this person is in and that the Worker named to them, or to this device before.

const marks = vi.hoisted(() => ({of: (_: string): Promise<string> => Promise.reject(new Error('Not given'))})) // eslint-disable-line @typescript-eslint/no-unused-vars
vi.mock('../../../shared/workshop', () => ({markOfRoom: (id: string) => marks.of(id)}))

const IDS = ['!a:x', '!b:x', '!c:x', '!d:x']
const markFor = (id: string) => String(IDS.indexOf(id)).padStart(64, '0')

interface Session {
  rooms: readonly RoomSummary[]
  isReady: boolean
  /** What the Worker said to them, or before to this device. Undefined while nobody knows. */
  known: string | null | undefined
  marked: Set<string>
  /** Whether the Worker still has to answer them. */
  isAsking: boolean
  tell(): void
  end(): void
}

const id = fc.constantFrom(...IDS)
const rooms = fc.uniqueArray(fc.record({id, invited: mostly.map(isJoined => !isJoined)}), {selector: room => room.id, maxLength: 4}).map(all => all as unknown as RoomSummary[])
const step = fc.oneof(
  fc.record({do: fc.constant('sign in' as const), rooms, isReady: mostly}),
  fc.record({do: fc.constant('sign out' as const), forgets: mostly}),
  fc.record({do: fc.constant('rooms' as const), rooms}),
  fc.record({do: fc.constant('move' as const), to: fc.option(id)}),
  fc.record({do: fc.constant('ask' as const)}),
  {weight: 3, arbitrary: fc.record({do: fc.constant('answer' as const), pick: fc.nat(5), ok: mostly})},
  {weight: 4, arbitrary: fc.record({do: fc.constant('mark' as const), pick: fc.nat(5)})},
)
const settle = () => new Promise(resolve => setImmediate(resolve))

fuzz('finds only a conversation that this person is in and that the Worker named, whatever comes late', 150, fc.asyncProperty(fc.array(step, {maxLength: 30}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal)
  localStorage.clear()
  const [answers, hashes] = [createAnswers(), createAnswers()]
  let there: string | null = IDS[0]
  let kept: string | undefined
  let session: Session | null = null
  let askedTwice = false

  marks.of = room => {
    const whose = session
    return hashes.later(() => {
      whose?.marked.add(room)
      return markFor(room)
    })
  }
  vi.stubGlobal('fetch', () => {
    const asker = session!
    if (asker.isAsking) askedTwice = true
    asker.isAsking = true
    return answers.later(() => {
      const named = there === null ? null : markFor(there)
      if (asker === session) [asker.known, kept] = [named, named ?? undefined]
      return Response.json({room: named})
    }).finally(() => { asker.isAsking = false })
  })

  const signOut = async (forgets: boolean) => {
    session?.end()
    session = null
    if (!forgets) return
    await forgetWorkshop()
    kept = undefined
  }
  const signIn = (own: readonly RoomSummary[], isReady: boolean) => {
    const listeners = new Set<() => void>()
    const mine: Session = {rooms: own, isReady, known: kept, marked: new Set(), isAsking: false, tell: () => listeners.forEach(listener => listener()), end: () => {}}
    session = mine
    const chat: ChatApi = standIn({ready: () => mine.isReady, rooms: () => mine.rooms, room: wanted => mine.rooms.find(each => each.id === wanted) ?? null, subscribe: listener => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    }})
    mine.end = workshop.start(chat)
  }
  const check = (isOver = false) => {
    expect(askedTwice, 'one question at a time is enough').toBe(false)
    expect(localStorage.getItem('achat.asks-claude-in') ?? undefined).toBe(kept)
    const now = session as Session | null
    const named = now?.rooms.find(room => !room.invited && now.known === markFor(room.id) && now.marked.has(room.id))
    expect(workshop.room()?.id).toBe(named?.id)
    expect(workshop.where() === 'in').toBe(!!named)
    if (now && !named && now.known === undefined) expect(workshop.where()).toBe(now.isAsking ? 'looking' : 'unreachable')
    if (isOver && now) expect(workshop.where()).toBe(named ? 'in' : now.known === null ? 'off' : now.known === undefined ? 'unreachable' : now.isReady ? 'out' : 'looking')
  }

  try {
    for (const each of steps) {
      if (each.do === 'sign in') {
        await signOut(false)
        signIn(each.rooms, each.isReady)
      } else if (each.do === 'sign out') await signOut(each.forgets)
      else if (each.do === 'move') there = each.to
      else if (each.do === 'ask') workshop.askAgain()
      else if (each.do === 'answer') answers.answer(each.pick, each.ok)
      else if (each.do === 'mark') hashes.answer(each.pick, true)
      else if (session) {
        Object.assign(session, {rooms: each.rooms, isReady: true})
        ;(session as Session).tell()
      }
      await settle()
      check()
    }
    await hashes.answerAll(settle)
    await answers.answerAll(settle)
    await hashes.answerAll(settle)
    check(true)
    await signOut(true)
    check()
  } finally { // or the next case would begin with this one's
    await signOut(true)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))
