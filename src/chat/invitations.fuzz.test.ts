import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createCatcher, fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine, offline, refusal, tooOften} from './engine.testing'
import {createInvitations} from './invitations'

const MINUTE = 60_000
const [OWN, SECOND] = ['bridge.example.org', 'second.example.org']
const senders = fc.constantFrom(`@bot:${OWN}`, `@ghost:${OWN}`, `@bot:${SECOND}`, `@bot:${OWN}.evil.example`, `@bot:x${OWN}`, `@${OWN}:example.org`, `@bot:${OWN}:8448`, null)
const room = fc.constantFrom('!a:x', '!b:x', '!c:x', '!d:x')
const step = fc.oneof(
  {weight: 5, arbitrary: fc.record({act: fc.constant('invite' as const), room, by: senders})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('withdraw' as const), room})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('leave' as const), room})},
  {weight: 2, arbitrary: fc.record({act: fc.constantFrom('add' as const, 'remove' as const), server: fc.constantFrom(OWN, SECOND)})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('connection' as const), isLive: fc.boolean()})},
  {weight: 4, arbitrary: fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(1, 50, 1000, MINUTE, 40 * MINUTE)})},
)
/** What becomes of a request to join. `elsewhere`: another device was sooner, and the server refuses this one. */
const answer = fc.record({how: fc.constantFrom('in', 'in', 'in', 'refused', 'too often', 'offline', 'elsewhere', 'lost'), ms: fc.constantFrom(0, 20, 5000), before: fc.constantFrom(0, 0, 50, 5000)})

fuzz('accepts exactly what’s from a named server and wasn’t declined, one at a time, whatever fails on the way', 400, fc.asyncProperty(
  fc.array(step, {minLength: 3, maxLength: 25}), fc.array(answer, {minLength: 1, maxLength: 12}), async (steps, answers) => {
    vi.useFakeTimers()
    localStorage.clear()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {expecting, rethrow} = createCatcher()
    try {
      const invited = new Map<string, string | null>()
      const joined = new Set<string>()
      const left = new Set<string>()
      let [content, isLive, running, taken, quietUntil]: [{servers: string[]}, boolean, number, number, number] = [{servers: [OWN]}, true, 0, 0, 0]
      let leftThere = {rooms: []}
      /** What the engine said last. It can't be newer than that. */
      const said = new Map<string, string | null>()
      /** Where somebody else's invitation took the place of one that waited. Then achat may go on asking the person, until it's started again. */
      const replaced = new Set<string>()
      /** Each request, by room, since it was last invited there. */
      const asked = new Map<string, number>()
      const listeners = new Set<() => void>()
      const tell = () => listeners.forEach(listener => listener())
      const {engine} = fakeEngine({account: {
        data: async ({event_type}: {event_type: string}) => structuredClone(event_type === 'dev.achat.left_rooms' ? leftThere : content),
        setData: async (given: {event_type: string; content: never}) => { if (given.event_type === 'dev.achat.left_rooms') leftThere = structuredClone(given.content); else content = structuredClone(given.content); return null },
      }, room_state: {eventsRaw: async ({room_id, event_type}: {room_id: string; event_type: string}) => {
        if (event_type !== 'm.room.member') return []
        said.set(room_id, invited.get(room_id) ?? null)
        return [{sender: invited.get(room_id), content: {membership: invited.has(room_id) ? 'invite' : 'leave'}}]
      }}})
      const join = async ({address}: {address: string}, mayJoin: (isSafe: boolean) => Promise<boolean>) => {
        const {before, how, ms} = taken < answers.length ? answers[taken++] : {before: 0, how: 'in', ms: 0}
        await new Promise(resolve => { setTimeout(resolve, before) }) // others come first
        if (!await mayJoin(true)) return null
        const by = said.get(address)
        expecting(() => {
          expect(by?.slice(by.indexOf(':') + 1), 'whose server').toSatisfy((server: string) => content.servers.includes(server))
          expect(left, 'a no is a no').not.toContain(address)
          expect([isLive, running], 'with a connection, and by itself').toEqual([true, 0])
          expect(Date.now(), 'the server is left alone').toBeGreaterThanOrEqual(quietUntil)
        })
        asked.set(address, (asked.get(address) ?? 0) + 1)
        running++
        await new Promise(resolve => { setTimeout(resolve, ms) })
        running--
        if (how === 'in' || how === 'elsewhere' || how === 'lost') {
          if (invited.delete(address)) joined.add(address)
          tell()
        }
        if (how === 'refused' || how === 'elsewhere') throw refusal(403)
        if (how === 'too often') {
          quietUntil = Date.now() + 3 * MINUTE
          throw tooOften(3 * MINUTE)
        }
        if (how === 'offline' || how === 'lost') throw offline()
        return address
      }
      const core = {engine, userId: '@me:x', rooms: () => [...invited.keys()].map(room_id => ({room_id, state: 'invited', room_kind: 'text'})), listed: Promise.resolve(), changed: async () => tell(), onDispose: () => {}} as unknown as ChatCore
      const invitations = createInvitations(core, {isLive: () => isLive, join, subscribe: listener => (listeners.add(listener), () => void listeners.delete(listener))})
      const stop = invitations.acceptWhere(({server}) => !!invitations.servers()?.includes(server))
      await vi.advanceTimersByTimeAsync(0)
      for (const each of steps) {
        if (each.act === 'invite' && !joined.has(each.room)) {
          if (!invited.has(each.room)) asked.delete(each.room)
          else if (invited.get(each.room) !== each.by) replaced.add(each.room)
          invited.set(each.room, each.by)
        } else if (each.act === 'withdraw') invited.delete(each.room)
        else if (each.act === 'leave' && (joined.has(each.room) || invited.has(each.room))) {
          if (content.servers.length) left.add(each.room)
          invitations.noteLeft(each.room)
          joined.delete(each.room)
          invited.delete(each.room)
        } else if (each.act === 'add') void invitations.addServer(each.server)
        else if (each.act === 'remove') void invitations.removeServer(each.server)
        else if (each.act === 'connection') isLive = each.isLive
        else if (each.act === 'wait') await vi.advanceTimersByTimeAsync(each.ms)
        // Saved, and heard of.
        await vi.advanceTimersByTimeAsync(0)
        tell()
      }
      isLive = true
      tell()
      await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
      rethrow()
      const waits = (by: string | null) => by !== null && content.servers.includes(by.slice(by.indexOf(':') + 1))
      const forgotten = [...invited].filter(([id, by]) => waits(by) && !left.has(id) && !replaced.has(id) && (asked.get(id) ?? 0) < 1)
      expect(forgotten, 'none is forgotten').toEqual([])
      // Five of its own, and one more for each time that the trouble was with the server.
      expect(Math.max(0, ...asked.values()), 'not for ever').toBeLessThanOrEqual(5 + answers.length)
      stop()
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  }))
