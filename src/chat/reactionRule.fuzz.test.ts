import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../fuzz.testing'
import {RULE} from './reactionRule'
import {createServer, exception, ignored, muted, silenced, type Rule} from './reactionRule.testing'

const ROOMS = ['!a:x', '!b:x', '!c:x', '!d:x']
const mute = fc.record({room: fc.constantFrom(...ROOMS), enabled: fc.constantFrom(true, true, true, false)}).map(({room, enabled}) => ({...muted(room), enabled}))
const other = fc.record({rule: fc.constantFrom(exception, ignored, silenced('m.room.topic'), silenced('m.room.name')), enabled: fc.constantFrom(true, true, false)}).map(({rule, enabled}) => ({...rule, enabled}))
/** Mostly without anything that blocks it. */
const before = fc.oneof(fc.array(mute, {maxLength: 4}), fc.array(fc.oneof(mute, fc.constantFrom(silenced('m.room.topic'), silenced('m.room.name'))), {maxLength: 5}), fc.array(fc.oneof(mute, other), {maxLength: 6}))
  .map(rules => [...new Map(rules.map(rule => [rule.rule_id, rule])).values()])
const act = fc.oneof(
  fc.record({kind: fc.constant('keep' as const), device: fc.nat(2)}),
  fc.record({kind: fc.constant('set' as const), device: fc.nat(2), on: fc.boolean()}),
  fc.record({kind: fc.constant('leave' as const), device: fc.nat(2)}),
  // As every app does it: the newest comes first.
  fc.record({kind: fc.constant('mute' as const), room: fc.constantFrom(...ROOMS)}),
)

/** Everything that can happen but what our rule is about. */
const EVENTS = ROOMS.flatMap(room => ['@ann:x', '@boss:x', '@loud:x'].flatMap(sender => ['m.room.message', 'm.room.topic', 'm.room.name', 'm.reaction'].map(type => ({room, sender, type}))))
type Server = ReturnType<typeof createServer>
const others = ({own}: Server) => own.filter(({rule_id: id}) => id !== RULE)
const isMute = ({rule_id: id}: Rule) => id.startsWith('!')

fuzz('several devices at once, with rooms being muted and connections lost, change nothing that the others’ rules do, and no muted room notifies', 500, fc.asyncProperty(
  before, fc.array(act, {maxLength: 8}), fc.scheduler(), fc.infiniteStream(fc.nat(30)), async (own, acts, scheduler, luck) => {
    const server = createServer(own)
    /** The same account, had there been no achat. */
    const alone = createServer(own)
    server.wait = async () => {
      await scheduler.schedule(Promise.resolve())
      if (luck.next().value === 0) throw new Error('no connection')
    }
    const isSame = () => {
      expect(EVENTS.map(server.actionsFor)).toEqual(EVENTS.map(alone.actionsFor))
      const [now, then] = [others(server), others(alone)]
      expect(now.toSorted((a, b) => a.rule_id.localeCompare(b.rule_id))).toEqual(then.toSorted((a, b) => a.rule_id.localeCompare(b.rule_id)))
      expect(now.filter(rule => !isMute(rule))).toEqual(then.filter(rule => !isMute(rule)))
      if (then.some(({actions}) => actions.length)) expect(now, 'in the same order').toEqual(then)
    }
    const devices = [0, 1, 2].map(() => server.device())
    await scheduler.waitFor(Promise.all(acts.map(async each => {
      if (each.kind === 'mute') {
        await scheduler.schedule(Promise.resolve())
        for (const one of [server, alone]) one.put(muted(each.room))
      } else await (each.kind === 'set' ? devices[each.device].set(each.on) : devices[each.device][each.kind]()).catch(() => {})
      isSame()
    })))
    isSame()
    const isMuted = (room: string) => alone.own.some(({rule_id: id, enabled}) => id === room && enabled)
    server.wait = async () => {}
    await devices[1].keep() // one of them comes back
    for (const room of ROOMS) if (isMuted(room)) expect(server.notifies(room), room).toBe(false)
    const heard = ROOMS.filter(room => !isMuted(room)).map(room => server.notifies(room))
    expect(new Set(heard).size).toBeLessThanOrEqual(1)
    if (devices[1].isBlocked()) expect(heard).toEqual(heard.map(() => false))
    else expect(heard).toEqual(heard.map(() => devices[1].isOn()))
    isSame()
    const {writes} = server
    await devices[0].keep()
    expect(server.writes).toBe(writes)
    expect(server.notifies(ROOMS[0], '@ann:x')).toBe(alone.notifies(ROOMS[0], '@ann:x'))
  }))
