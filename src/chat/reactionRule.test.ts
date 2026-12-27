import {expect, it, vi} from 'vitest'
import {RULE} from './reactionRule'
import {createServer, exception, ignored, ME, muted, silenced} from './reactionRule.testing'

const [ROOM, QUIET, QUIETER] = ['!room:x', '!quiet:x', '!quieter:x']
const ids = ({own}: ReturnType<typeof createServer>) => own.map(({rule_id: id}) => id)

it('has reactions to one’s own messages notify, but not those to others’ or in muted rooms, and then writes nothing more', async () => {
  const server = createServer([muted(QUIET), muted(QUIETER)])
  const device = server.device()
  expect(device.isOn()).toBeNull()
  await device.keep()
  expect([ROOM, QUIET, QUIETER].map(room => server.notifies(room))).toEqual([true, false, false])
  expect(server.notifies(ROOM, '@ann:x')).toBe(false)
  expect([ids(server), device.isOn()]).toEqual([[QUIET, QUIETER, RULE], true])
  const {writes} = server
  await device.keep()
  await server.device().keep()
  expect(server.writes).toBe(writes)
})

it('says nothing until muted rooms come first, also if that breaks off halfway', async () => {
  const server = createServer([muted(QUIET), muted(QUIETER)])
  const device = server.device()
  for (let requests = 1; requests < 20; requests++) {
    let left = requests
    server.wait = async () => { if (left-- <= 0) throw new Error('no connection') }
    await device.keep().catch(() => {})
    expect([QUIET, QUIETER].map(room => server.notifies(room)), `${requests}`).toEqual([false, false])
  }
  expect(server.notifies(ROOM)).toBe(true)
})

it('stays off for all devices once somebody turned it off, until they turn it on again', async () => {
  const server = createServer()
  const [phone, tablet] = [server.device(), server.device()]
  await phone.keep()
  await tablet.keep()
  await phone.set(false)
  expect([server.notifies(ROOM), phone.isOn()]).toEqual([false, false])
  tablet.emit({type: 'notification_settings_changed'})
  await vi.waitFor(() => expect(tablet.isOn()).toBe(false))
  await tablet.keep()
  await tablet.leave()
  expect(server.notifies(ROOM)).toBe(false)
  expect(ids(server), 'or nobody would know of the choice').toEqual([RULE])
  await tablet.set(true)
  expect(server.notifies(ROOM)).toBe(true)
})

it('remembers that it’s off, also for who never had it on', async () => {
  const server = createServer()
  await server.device().set(false)
  await server.device().keep()
  expect(server.notifies(ROOM)).toBe(false)
})

it('is silent once nobody wants notifications any more, and comes back with them', async () => {
  const server = createServer()
  const device = server.device()
  await device.leave()
  expect([server.writes, device.isOn()]).toEqual([0, null])
  await device.keep()
  await device.leave()
  expect([server.notifies(ROOM), device.isOn()]).toEqual([false, null])
  await device.keep()
  expect([server.notifies(ROOM), device.isOn()]).toEqual([true, true])
})

it('keeps the choice of who turns it off just when the last device leaves', async () => {
  const server = createServer()
  const [phone, tablet] = [server.device(), server.device()]
  await phone.keep()
  let requests = 0
  server.wait = async () => { if (++requests === 2) server.own = server.own.map(rule => ({...rule, enabled: false})) } // once the phone has read it
  await phone.leave()
  await tablet.keep()
  expect(server.notifies(ROOM)).toBe(false)
})

it('says whether it’s on as soon as somebody asks, also on a device that never sets it up', async () => {
  const server = createServer()
  await server.device().keep()
  const other = server.device()
  expect(other.isOn()).toBeNull()
  await vi.waitFor(() => expect(other.isOn()).toBe(true))
  expect(other.changed).toHaveBeenCalledOnce()
})

it('puts right what another version of achat wrote, and leaves its switch', async () => {
  for (const enabled of [true, false]) {
    const server = createServer([{rule_id: RULE, enabled, actions: ['notify'], conditions: [{kind: 'event_match', key: 'type', pattern: 'm.reaction'}]}])
    await server.device().keep()
    expect([server.notifies(ROOM), server.notifies(ROOM, '@ann:x')]).toEqual([enabled, false])
  }
})

it('writes no rule again but plain mutes', async () => {
  const topic = silenced('m.room.topic')
  const server = createServer([topic, muted(QUIET), muted(QUIETER)])
  await server.device().keep()
  expect(ids(server), 'which silences something else, so the mutes may pass it').toEqual([QUIET, QUIETER, RULE, topic.rule_id])
  expect([server.notifies(ROOM), server.notifies(QUIET)]).toEqual([true, false])
  const alone = createServer([exception, topic])
  await alone.device().keep()
  expect([ids(alone), alone.notifies(ROOM)], 'there’s no mute to write').toEqual([[RULE, exception.rule_id, topic.rule_id], true])
})

it.each([
  ['an exception to a mute', [exception, muted(QUIET)]],
  ['one that’s off', [{...exception, enabled: false}, muted(QUIET)]],
  ['somebody who is silenced', [ignored]],
  ['a mute of more than one thing', [{...muted(QUIET), conditions: [...muted(QUIET).conditions!, {kind: 'event_match', key: 'sender', pattern: '@ann:x'}]}]],
  ['a mute of several rooms', [muted('!*:x')]],
  ['one that nobody here understands', [{rule_id: 'odd', enabled: true, actions: []}]],
])('leaves everything alone where there’s %s, and says so', async (_, others) => {
  const server = createServer(others)
  const device = server.device()
  expect(device.isBlocked()).toBe(false)
  await device.keep()
  await device.set(true)
  expect([server.own, server.writes, device.isOn(), device.isBlocked()]).toEqual([others, 0, null, true])
  server.own = []
  await device.set(true)
  expect([server.notifies(ROOM), device.isBlocked()]).toEqual([true, false])
})

it('goes silent if a mute that it may not write again is below it', async () => {
  const server = createServer()
  const device = server.device()
  await device.keep()
  server.own = [...server.own, exception, muted(QUIET)]
  await device.keep()
  expect([server.notifies(QUIET), device.isBlocked()]).toEqual([false, true])
  expect(server.own.slice(1)).toEqual([exception, muted(QUIET)])
})

it('stays on when somebody makes an exception later, which every app puts first', async () => {
  const server = createServer([muted(QUIET)])
  await server.device().keep()
  server.put(exception)
  const {writes} = server
  await server.device().keep()
  expect([server.notifies(ROOM), server.writes]).toEqual([true, writes])
})

it('doesn’t write anything if the server’s answer makes no sense', async () => {
  for (const answer of [null, {}, {global: null}, {global: {override: 'none'}}]) {
    const server = createServer()
    server.content = () => answer as never
    const device = server.device()
    await expect(device.keep()).rejects.toThrow('makes no sense')
    expect([server.writes, device.isOn()]).toEqual([0, null])
  }
})

it('takes the server’s fields in any order', async () => {
  const server = createServer()
  await server.device().keep()
  const {writes} = server
  server.own = server.own.map(rule => ({...rule, conditions: rule.conditions!.map(one => Object.fromEntries(Object.entries(one).reverse()))}))
  await server.device().keep()
  expect(server.writes).toBe(writes)
  expect(server.notifies(ROOM, ME)).toBe(true)
})
