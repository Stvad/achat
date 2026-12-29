import type {NotificationModeView} from '@/engine/generated/protocol'
import {createBridgedChats} from './bridgedChats'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'

export const [MINUTE, HOUR] = [60_000, 3_600_000]
export const [ME, SERVER] = ['@me:x', 'bridge.example.org']
export const [FRIEND, OWN] = [`@friend:${SERVER}`, `@own:${SERVER}`]

/** As a bridge on `server` sets up a chat of two. */
export const stateOf = ({server = SERVER, isGroup = false, request = false, more = [] as string[]} = {}) => {
  const [bot, friend, own] = ['bot', 'friend', 'own'].map(name => `@${name}:${server}`)
  return [
    ...[ME, bot, friend, own, ...more].map(id => ({type: 'm.room.member', state_key: id, sender: id, content: {membership: 'join'}})),
    {type: 'm.bridge', state_key: 'facebook/7', sender: bot, content: {
      protocol: {id: 'facebook'}, channel: {id: '7', ...(request && {'com.beeper.message_request': true})}, 'com.beeper.room_type.v2': isGroup ? 'default' : 'dm', ...(!isGroup && {'com.beeper.room_type': 'dm'}),
    }},
    {type: 'io.element.functional_members', state_key: '', sender: bot, content: {service_members: [bot, own]}},
  ]
}

/** The account on its server, with these rooms just joined. */
export const world = (ids: readonly string[]) => ({
  devices: new Set<() => void>(),
  ids, isBridgeKnown: true, writers: new Map<string, string>(), closed: new Set<string>(), open: new Set<string>(), takes: 5, settingsTake: 0, spaces: new Set<string>(), servers: [SERVER], state: new Map(ids.map(id => [id, stateOf()])), joinedAt: new Map(ids.map(id => [id, Date.now()])), gone: new Set<string>(),
  newest: new Map<string, string>(), kept: new Map<string, string>(), locked: new Map<string, string>(), said: 0,
  direct: {} as Record<string, string[]>, rules: new Map<string, NotificationModeView>(), usual: {direct: 'all' as NotificationModeView, group: 'mentions' as NotificationModeView},
  silent: [] as {rule_id: string; conditions: {value?: string}[]}[], marked: new Set<string>(), asked: [] as string[], ring: (() => {}) as (roomId: string) => void, writes: 0, now: 0, most: 0,
  refuse: (() => null) as (what: 'silence' | 'direct' | 'notify' | 'mark' | 'state', roomId: string) => Error | null,
})
export type World = ReturnType<typeof world>

/** A message comes, and those with a connection hear of it at once. It rings if the room notifies. */
export const arrive = (there: World, id: string, {locked = false, by = FRIEND} = {}) => {
  there.writers.set(id, by)
  there[locked ? 'locked' : 'newest'].set(id, `$${++there.said}`)
  if (there.rules.get(id) === 'all') there.ring(id)
  there.devices.forEach(hear => hear())
}

/** One that hears what's new that long after it connects. Its engine does with a direct chat what the real one does (`set_direct` in `rooms.rs`). */
export const device = (there: World, {hearsAfter = 0} = {}) => {
  let isLive = true
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach(listener => listener())
  /** The engine lists the rooms before it knows their newest messages, and then has those from before the restart. */
  let heard = new Map<string, string>()
  setTimeout(() => {
    heard = new Map([...there.kept, ...heard])
    tell()
  }, 1)
  const hear = () => {
    if (isLive) there.kept = heard = new Map(there.newest)
    tell()
  }
  const connect = () => {
    isLive = true
    there.devices.delete(hear)
    setTimeout(() => {
      there.devices.add(hear)
      hear()
    }, hearsAfter)
    tell()
  }
  connect()
  const isListed = (id: string) => Object.values(there.direct).some(ids => ids.includes(id))
  const write = async (what: 'silence' | 'direct' | 'notify' | 'mark', roomId: string, act: () => void) => {
    there.writes++
    there.most = Math.max(there.most, ++there.now)
    await new Promise(resolve => { setTimeout(resolve, there.takes) }) // eslint-disable-line tests/no-waiting -- the tests' clock is a fake one
    there.now--
    const error = there.refuse(what, roomId)
    if (error) throw error
    act()
    return null
  }
  const {engine} = fakeEngine({
    account: {
      data: async ({event_type: type}: {event_type: string}) => structuredClone(type === 'm.push_rules' ? {global: {override: there.silent}} : there.direct),
      setDirect: async ({room_id: id, user_id: person}: {room_id: string; user_id: string}) => {
        await write('direct', id, () => { there.direct[person] = [...there.direct[person] ?? [], id] })
        if (!there.rules.has(id) && there.usual.direct !== there.usual.group) await write('notify', id, () => there.rules.set(id, there.usual.direct))
        return null
      },
    },
    notifications: {
      inbox: async () => ({items: [], has_more: false}),
      settings: async ({room_id: id}: {room_id: string}) => {
        const answer = {room: there.rules.get(id) ?? null, default: there.usual.group}
        await new Promise(resolve => { setTimeout(resolve, there.settingsTake) }) // eslint-disable-line tests/no-waiting -- as above
        return answer
      },
      defaultModes: async () => ({...there.usual, direct_rule: false}),
      addPushRule: ({rule}: {rule: {rule_id: string; conditions: {value?: string}[]}}) => write('silence', '', () => there.silent.unshift(rule)),
      setRoomNotificationMode: ({room_id: id, mode}: {room_id: string; mode: NotificationModeView}) => write('notify', id, () => there.rules.set(id, mode)),
    },
    room_state: {
      accountData: async ({room_id: id}: {room_id: string}) => (there.marked.has(id) ? {made_direct: true} : null),
      setAccountData: ({room_id: id}: {room_id: string}) => write('mark', id, () => there.marked.add(id)),
      fullState: async ({room_id: id}: {room_id: string}) => {
        there.asked.push(id)
        const error = there.refuse('state', id)
        if (error) throw error
        return there.state.get(id)!.map(event => (event.state_key === ME ? {...event, origin_server_ts: there.joinedAt.get(id)} : event))
      },
    },
    timeline: {events: async ({room_id: id}: {room_id: string}) => (there.locked.has(id) ? [{event_id: there.locked.get(id)}] : [])},
  })
  const rooms = () => there.ids.map(id => ({room_id: id, state: there.gone.has(id) ? 'left' : 'joined', bridge: there.isBridgeKnown ? {network: 'Messenger'} : null, is_tombstoned: there.closed.has(id), join_rule: there.open.has(id) ? 'public' : 'invite', room_kind: there.spaces.has(id) ? 'space' : 'text', is_direct: isListed(id), latest_event: heard.has(id) ? {event_id: heard.get(id), sender: there.writers.get(id) ?? FRIEND} : null}))
  const endings: (() => void)[] = []
  const core = {engine, userId: ME, rooms, listed: Promise.resolve(), onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore
  const chats = createBridgedChats(core, {isLive: () => isLive, subscribe: listener => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }})
  const stop = chats.makeDirect({from: () => there.servers, accepts: ({isOfTwo, isRequest}) => isOfTwo && !isRequest})
  return {
    stop, tell,
    close: () => {
      there.devices.delete(hear)
      endings.forEach(act => act())
    },
    connect,
    cutOff: () => {
      isLive = false
      there.devices.delete(hear)
      tell()
    },
  }
}
