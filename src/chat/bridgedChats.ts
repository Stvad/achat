import type {RoomListItemView} from '@/engine/generated/protocol'
import {serverOf} from './address'
import type {BridgedChat, ChatApi} from './api'
import {bridgedChatIn, friendIn, standInsIn} from './bridge'
import {createCalm} from './calm'
import type {ChatCore} from './core'
import {createKeptIds, forgetKeptIds} from './keptIds'
import {fieldsOf} from './raw'
import {firstRules} from './reactionRule'
import {listedIn} from './staysDirect'
import {AGAIN_MS, isTooOften, quietAfter} from './trying'
import type {StateEvent} from './unstarted'
import {within} from './until'

const [MINUTE_MS, HOUR_MS] = [60_000, 3_600_000]
/** A bridge fills a new room with old messages, which come like new ones. With nothing new for that long, it's done. */
const CALM_MS = 10 * MINUTE_MS
/** So long after joining it's done in any case. Otherwise a chat in which much is written would never be. */
const FILLED_MS = 24 * HOUR_MS
/** After connecting, until the list of rooms has what came meanwhile. */
const STEADY_MS = 20_000
/** Until it's looked at again whether a request is a chat now, or who the friend is. */
const LATER_MS = HOUR_MS
const ANSWER_MS = 60_000
/** In the room's own data of this account, so all devices know. */
const DONE = 'dev.achat.bridged_chat'

/** Rooms that were looked at and are no chats of two. A group stays one, and looking means asking the server for all that's in it. */
const GROUPS = 'achat.bridged-group'
/** For signing out. */
export const forgetBridgedGroups = forgetKeptIds(GROUPS)

/** What this person writes elsewhere comes from an account that stands for them. Without these it would ring for their own words. By type,
 *  because `reactionRule.ts` gives up where a silent rule could be about reactions. */
const rulesFor = (standIn: string) => ['m.room.message', 'm.room.encrypted'].map(type => ({
  rule_id: `dev.achat.own_words.${type}.${standIn.replaceAll(/[/\\]/g, '_')}`, actions: [],
  conditions: [{kind: 'event_match', key: 'type', pattern: type}, {kind: 'event_property_is', key: 'sender', value: standIn}],
}))

interface Look {
  chat: BridgedChat
  friend: string | null
  joinedAt: number
  /** When to look again if there's nothing to do. */
  until: number
}

/**
 * Makes the chats of two that come from a bridge direct chats, once each. Matrix counts them as groups, because the bridge's helpers are in
 * them. The engine lists one with the friend and has it notify in the same step (`set_direct` in its `rooms.rs`), so both wait until the bridge has filled it.
 */
export const createBridgedChats = ({engine: {rpc}, userId, rooms, listed, onDispose}: ChatCore, {isLive, subscribe}: {isLive(): boolean; subscribe(listener: () => void): () => void}): ChatApi['bridgedChats'] => ({
  makeDirect: ({from, accepts}) => {
    const calm = createCalm(userId)
    const looks = new Map<string, Look>()
    const tries = new Map<string, {failed: number; next: number}>()
    const groups = createKeptIds(GROUPS, userId)
    /** Those that are through, or never will be. */
    const over = new Set(groups.all())
    /** The one that's going on. The engine's calls can't be stopped, so one that took too long ends with its next step. */
    let current: object | null = null
    let [steadyAt, quietUntil] = [Infinity, 0]
    let [isOver, isBusy] = [false, false]
    let timer: ReturnType<typeof setTimeout> | undefined

    /** Only a guess, because to be sure means asking the server. The engine often finds out that a room is `bridge`d only at its next start,
     *  if it was joined since the last one. */
    const mayBeBridged = ({room_id: roomId, bridge, latest_event: latest}: RoomListItemView) => !!bridge || looks.has(roomId) || (!!latest?.sender && from().includes(serverOf(latest.sender)))
    const bridged = () => rooms().filter(room => room.state === 'joined' && room.room_kind !== 'space' && room.join_rule !== 'public' && !room.is_tombstoned && !over.has(room.room_id) && mayBeBridged(room))
    const isOurs = ({chat}: Look) => from().includes(chat.server) && accepts(chat)
    const readyAt = (roomId: string, {joinedAt}: Look) => Math.min(calm.since(roomId) + CALM_MS, joinedAt + FILLED_MS)
    const dueAt = (roomId: string) => {
      const look = looks.get(roomId)
      return Math.max(tries.get(roomId)?.next ?? 0, !look ? 0 : isOurs(look) && look.friend !== null ? readyAt(roomId, look) : look.until)
    }
    const mayGoOn = () => !isOver && from().length > 0 && isLive() && Math.max(steadyAt, quietUntil) <= Date.now()
    const nextOne = () => bridged().map(room => ({roomId: room.room_id, at: dueAt(room.room_id)})).filter(({at}) => at <= Date.now()).sort((a, b) => a.at - b.at).at(0)?.roomId

    const silenceOwnWords = async (standIns: readonly string[]) => {
      const there = firstRules(await rpc.account.data({event_type: 'm.push_rules'}))
      if (!there) throw new Error('The server’s answer about notifications makes no sense.')
      for (const rule of standIns.flatMap(rulesFor)) if (!there.some(({rule_id: id}) => id === rule.rule_id)) await rpc.notifications.addPushRule({kind: 'override', rule})
    }
    const makeDirect = async (roomId: string, friend: string, standIns: readonly string[], checkIsCurrent: () => void) => {
      const {account, notifications} = rpc
      const lists = await account.data({event_type: 'm.direct'})
      // Before the chat notifies, or one could ring in between. Never somebody with whom this person has a chat.
      await silenceOwnWords(standIns.filter(id => !Object.hasOwn(fieldsOf(lists), id)))
      checkIsCurrent()
      if (!listedIn(lists).includes(roomId)) await account.setDirect({room_id: roomId, direct: true, user_id: friend})
      checkIsCurrent()
      // The engine did this already, unless the chat was on the list before, also from a try that failed here.
      const {room, default: usual} = await notifications.settings({room_id: roomId})
      const shouldNotify = room === null && usual !== 'all' && (await notifications.defaultModes()).direct === 'all'
      checkIsCurrent()
      if (shouldNotify) await notifications.setRoomNotificationMode({room_id: roomId, mode: 'all'})
      checkIsCurrent()
      await rpc.room_state.setAccountData({room_id: roomId, event_type: DONE, content: {made_direct: true}})
    }
    const newestIn = (roomId: string) => rooms().find(room => room.room_id === roomId)?.latest_event?.event_id ?? null
    const newestLocked = async (roomId: string) => {
      const [event] = await rpc.timeline.events({room_id: roomId, event_type: 'm.room.encrypted', limit: 1})
      const {event_id: id} = fieldsOf(event)
      return typeof id === 'string' ? id : null
    }
    const finish = (roomId: string) => {
      over.add(roomId)
      calm.forget(roomId)
    }
    /** Looks at it anew, because much can have happened while it waited. */
    const take = async (roomId: string) => {
      const mine = current = {}
      if (await rpc.room_state.accountData({room_id: roomId, event_type: DONE})) return finish(roomId)
      const state = await rpc.room_state.fullState({room_id: roomId}) as StateEvent[]
      const chat = bridgedChatIn(state)
      const friend = chat && friendIn(state, userId, chat.server)
      const joinedAt = state.find(({type, state_key: id}) => type === 'm.room.member' && id === userId)?.origin_server_ts
      if (!chat?.isOfTwo) {
        groups.add(roomId)
        return finish(roomId)
      }
      const look = {chat, friend, joinedAt: typeof joinedAt === 'number' ? joinedAt : Infinity, until: Date.now() + LATER_MS}
      looks.set(roomId, look)
      if (!isOurs(look)) return
      calm.see(roomId, newestIn(roomId))
      calm.look(roomId, await newestLocked(roomId))
      if (friend === null || dueAt(roomId) > Date.now()) return
      if (!mayGoOn() || !bridged().some(room => room.room_id === roomId)) return
      await makeDirect(roomId, friend, standInsIn(state, chat.server), () => { if (isOver || current !== mine) throw new Error('That took too long.') })
      finish(roomId)
    }
    const work = async () => {
      while (mayGoOn()) {
        const roomId = nextOne()
        if (roomId === undefined) return
        try {
          await within(ANSWER_MS, take(roomId), 'The server didn’t answer in time.')
          tries.delete(roomId)
        } catch (error) {
          current = null
          console.warn('A chat from a bridge couldn’t be made a direct chat', error)
          quietUntil = Date.now() + quietAfter(error)
          const failed = tries.get(roomId)?.failed ?? 0
          if (!isTooOften(error)) tries.set(roomId, {failed: failed + 1, next: Date.now() + (AGAIN_MS[failed] ?? Infinity)})
        }
      }
    }
    const follow = () => {
      if (isOver) return
      steadyAt = isLive() ? Math.min(steadyAt, Date.now() + STEADY_MS) : Infinity
      if (!from().length) return
      const now = bridged()
      for (const {room_id: roomId} of now) {
        const look = looks.get(roomId)
        if (look && isOurs(look)) calm.see(roomId, newestIn(roomId))
      }
      if (isBusy) return
      clearTimeout(timer)
      if (mayGoOn() && nextOne() !== undefined) {
        isBusy = true
        void work().finally(() => {
          isBusy = false
          follow()
        })
        return
      }
      const next = Math.max(Math.min(...now.map(({room_id: roomId}) => dueAt(roomId))), steadyAt, quietUntil)
      if (next < Infinity) timer = setTimeout(follow, Math.max(0, next - Date.now()))
    }
    const stopFollowing = subscribe(follow)
    void listed.then(follow)
    const stop = () => {
      isOver = true
      clearTimeout(timer)
      stopFollowing()
    }
    onDispose(stop)
    return stop
  },
})
