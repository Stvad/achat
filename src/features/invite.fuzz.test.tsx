import fc from 'fast-check'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {startTapping} from '@/app/settled.testing'
import type {RoomPerson} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {fuzz, mostly} from '@/fuzz.testing'
import {Invite} from './people'

// Inviting several people while the server answers in any order. Nobody is invited without a Yes, or again before the
// first time has failed, and a question warns about the history unless the answer to that very question was no.

const IDS = ['@ann:x', '@bea:x', '@cid:x']
const step = fc.record({
  does: fc.constantFrom('pick', 'pick', 'pick', 'Invite', 'Invite', 'Cancel', 'invited', 'history', 'history', 'arrive'),
  nth: fc.nat(5), ok: mostly, reads: fc.boolean(),
})
const person = (id: string): RoomPerson => ({id, name: id.slice(1, 4), me: false, picture: null, role: null, level: 0, invited: false, banned: false})

interface Open<T> {
  of: string
  resolve: (value: T) => void
  reject: (error: Error) => void
}

fuzz('asks and invites the same whatever answers first', 60, fc.asyncProperty(fc.array(step, {maxLength: 30}), fc.subarray(IDS), async (steps, there) => {
  const clock = startTapping()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  try {
    const [histories, invitations]: [Open<boolean>[], Open<void>[]] = [[], []]
    const people = Promise.withResolvers<RoomPerson[]>()
    let count = 0
    const calls: string[] = []
    const chat = standIn({
      identities: {of: () => null}, joining: {addressIn: () => null},
      roomSettings: {newcomersReadHistory: () => new Promise<boolean>((resolve, reject) => { histories.push({of: String(++count), resolve, reject}) })},
      people: {
        inRoom: () => people.promise, watch: () => () => {}, known: async () => IDS.map(person), met: async () => [],
        invite: (_: string, id: string) => new Promise<void>((resolve, reject) => {
          calls.push(id)
          invitations.push({of: id, resolve, reject})
        }),
      },
    })
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Invite roomId="!r" /></AppProvider>))
    const rows = () => [...page.querySelectorAll('.person-row')]
    const idOf = (row: Element) => row.querySelector('small')!.textContent!
    const question = () => page.querySelector('dialog')

    /** What should be so. `nth` is which question about the history belongs to the one that's open. */
    let asked: {id: string; nth: string; warns: boolean} | null = null
    const taken = new Set<string>()
    const said: string[] = []
    let hasArrived = false
    for (const {does, nth, ok, reads} of steps) {
      if (does === 'pick' && !asked && rows().length) {
        const row = rows()[nth % rows().length]
        asked = {id: idOf(row), nth: String(count + 1), warns: true}
        await clock.tap(row)
      } else if ((does === 'Invite' || does === 'Cancel') && asked) {
        if (does === 'Invite') {
          said.push(asked.id)
          taken.add(asked.id)
        }
        asked = null
        await clock.tap([...page.querySelectorAll('dialog button')].find(({textContent}) => textContent === does))
      } else if (does === 'history' && histories.length) {
        const [one] = histories.splice(nth % histories.length, 1)
        if (ok && asked?.nth === one.of) asked.warns = reads
        await act(async () => (ok ? one.resolve(reads) : one.reject(new Error('it failed'))))
      } else if (does === 'invited' && invitations.length) {
        const [one] = invitations.splice(nth % invitations.length, 1)
        if (!ok) taken.delete(one.of)
        await act(async () => (ok ? one.resolve() : one.reject(new Error('it failed'))))
      } else if (does === 'arrive') {
        hasArrived = true
        await act(async () => people.resolve(there.map(person)))
      }
      await clock.pass(1000)
      expect(calls).toEqual(said)
      expect(rows().map(idOf)).toEqual(IDS.filter(id => !taken.has(id) && !(hasArrived && there.includes(id))))
      expect(!!question()).toBe(!!asked)
      if (!asked) continue
      expect(question()!.textContent).toContain(asked.id)
      expect(question()!.textContent.includes('can also read')).toBe(asked.warns)
    }
  } finally {
    await act(async () => root.unmount())
    await clock.pass(5000)
    page.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))
