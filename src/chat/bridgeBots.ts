import {identityKeyOf} from '@/engine/identityKey'
import {PERSON_ID, serverOf} from './address'
import type {BridgeBot, BridgeKey, ChatApi} from './api'
import {bridgedChatIn} from './bridge'
import type {ChatCore} from './core'
import {createSealedList} from './sealedList'
import type {StateEvent} from './unstarted'
import {within} from './until'

/** Encrypted, because it says whose word counts: the account's server must not be able to add one. */
const TYPE = 'dev.achat.bridge_bots'
/** It's on this device already, so it normally takes no time. */
const LOOK_MS = 5000

interface Confirmed { id: string; key: string }
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const parseItem = (value: unknown): Confirmed | null => {
  const {id, key} = (value ?? {}) as Partial<Record<keyof Confirmed, unknown>>
  return isText(id) && PERSON_ID.test(id) && isText(key) ? {id, key} : null
}

interface Said { bot: string; isOfTwo: boolean }
/** Which account says of a room that it's from a bridge. Null if there's none, or more than one. */
export const botIn = (state: readonly StateEvent[]): Said | null => {
  const chat = bridgedChatIn(state)
  const [bot, ...more] = new Set(state.filter(({type}) => type === 'm.bridge').map(({sender}) => sender))
  return chat && isText(bot) && !more.length ? {bot, isOfTwo: chat.isOfTwo} : null
}

/**
 * The bots of this person's own bridges, whose keys count for what the people they bring write (public/sw/bridged.js). Who says that a room is
 * from a bridge, only the account's server tells, and a device sees each identity for a first time. So each bot has to be confirmed by a person,
 * once for all devices, and counts only with the identity it had then.
 */
export const createBridgeBots = (core: ChatCore, servers: () => readonly string[] | null, keyOf = identityKeyOf): ChatApi['bridgeBots'] => {
  const {engine: {rpc}, rooms, changed} = core
  const confirmed = createSealedList<Confirmed>(core, {
    type: TYPE, field: 'bots', parseItem, inOrder: (a, b) => (a.id < b.id ? -1 : 1),
    locked: 'Enter your recovery key first, in Settings under “Recovery”. Which bots you trust is saved encrypted with it, so that the server can’t add one.',
  })
  /** By room, with what the list of rooms had of it when it was asked. */
  const said = new Map<string, {of: string; is: Said | null}>()
  /** Null while this device has none. */
  const keys = new Map<string, string | null>()
  const asking = new Set<string>()

  const isFromOwn = (id: string) => !!servers()?.includes(serverOf(id))
  const look = (roomId: string, of: string) => {
    said.set(roomId, {of, is: said.get(roomId)?.is ?? null})
    within(LOOK_MS, rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.bridge'}), 'What the bridge says took too long.').then(events => {
      const is = botIn(events as unknown as StateEvent[])
      if (JSON.stringify(is) === JSON.stringify(said.get(roomId)?.is)) return
      said.set(roomId, {of, is})
      void changed()
    }, error => {
      said.delete(roomId)
      console.warn('Whether a room is from a bridge isn’t known', error)
    })
  }
  const askKey = (id: string) => {
    if (asking.has(id)) return
    asking.add(id)
    keyOf(id).then(key => {
      if (keys.has(id) && keys.get(id) === key) return
      keys.set(id, key)
      void changed()
    }, error => console.warn('The key of a bridge’s bot couldn’t be read', error)).finally(() => asking.delete(id))
  }
  /** The engine can find out late that a room is from a bridge, so one in which somebody from there has written is looked at too. */
  const follow = () => {
    if (!servers()?.length) return
    for (const {room_id: roomId, state, bridge, latest_event: latest} of rooms()) {
      if (state !== 'joined' || (!bridge && !(latest?.sender && isFromOwn(latest.sender)))) continue
      const of = bridge ? 'a bridge' : latest!.event_id ?? ''
      if (said.get(roomId)?.of !== of) look(roomId, of)
    }
  }
  const ofRooms = () => {
    follow()
    return rooms().flatMap(({room_id: roomId, state}) => {
      const is = said.get(roomId)?.is
      return state === 'joined' && is && isFromOwn(is.bot) ? [{roomId, ...is}] : []
    })
  }

  let last: {json: string; is: ReadonlyMap<string, BridgeKey>} | null = null
  return {
    list: () => {
      if (!servers()) return null
      const counts = new Map<string, number>()
      for (const {bot} of ofRooms()) counts.set(bot, (counts.get(bot) ?? 0) + 1)
      if (!counts.size) return []
      const known = confirmed.list()
      if (!known) return null
      return [...counts].map(([id, chats]): BridgeBot => {
        askKey(id)
        const [now, then] = [keys.get(id), known.find(one => one.id === id)?.key]
        return {id, server: serverOf(id), chats, state: !then ? 'new' : now && now !== then ? 'changed' : 'confirmed'}
      }).sort((a, b) => b.chats - a.chats)
    },
    keys: () => {
      if (!servers()) return null
      const from = ofRooms()
      const known = from.length ? confirmed.list() : []
      if (!known) return null
      const entries = from.flatMap(({roomId, bot, isOfTwo}): [string, BridgeKey][] => {
        const key = known.find(({id}) => id === bot)?.key
        return key ? [[roomId, {bot, key, isOfTwo}]] : []
      })
      const json = JSON.stringify(entries)
      if (last?.json !== json) last = {json, is: new Map(entries)}
      return last.is
    },
    confirm: async id => {
      if (!isFromOwn(id)) throw new Error('This bot isn’t on a server that you’ve added.')
      const key = await within(LOOK_MS, keyOf(id), 'The browser’s storage doesn’t answer. Try again in a moment.')
      if (!key) throw new Error('This device doesn’t know the bot’s key yet. Open one of its chats, and try again in a minute.')
      keys.set(id, key)
      await confirmed.change(now => [...now.filter(one => one.id !== id), {id, key}])
    },
    forget: id => confirmed.change(now => now.filter(one => one.id !== id)),
  }
}
