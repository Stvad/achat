import {EngineError} from '@/engine/engine'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {addressIn, messageLink, serverOf} from './address'
import type {ChatApi, RoomAddress} from './api'
import {bridgedChatIn, helpersIn} from './bridge'
import {eventIdOf, isRefused, type ChatCore} from './core'
import {inviting} from './inviting'
import {inTime, toPerson} from './people'
import {personIn} from './rooms'
import {createStaysDirect} from './staysDirect'
import {membershipIn, othersIn, type StateEvent, type Unstarted} from './unstarted'
import {until} from './until'

type Rpc = ChatCore['engine']['rpc']

/** What's in a room, or null if the server doesn't say or takes too long. */
type StateOf = (roomId: string) => Promise<readonly StateEvent[] | null>
const PATIENCE_MS = 4000
/** Asked of the server, because the engine's memory may be from before somebody left. For one look: each room is asked about once. */
const askOnce = (rpc: Rpc): StateOf => {
  const asked = new Map<string, ReturnType<StateOf>>()
  return room_id => {
    const answer = asked.get(room_id) ?? inTime(rpc.room_state.fullState({room_id}) as Promise<StateEvent[]>, null, PATIENCE_MS)
    asked.set(room_id, answer)
    return answer
  }
}
const remembered = async (rpc: Rpc, member: {room_id: string; user_id: string}) => (await inTime(rpc.members.member(member), null, PATIENCE_MS))?.membership
/** Whether nobody would read what's written there to this person. */
const isGone = async (rpc: Rpc, stateOf: StateOf, member: {room_id: string; user_id: string}): Promise<boolean> => {
  const state = await stateOf(member.room_id)
  return (state ? membershipIn(state, member.user_id) : await remembered(rpc, member)) === 'leave'
}

type Listed = ChatCore['listed']
/** Right after a start `rooms` is still empty. Then somebody would get a second chat, or a try that failed a second room. */
const knowingRooms = (listed: Listed, find: () => Promise<string>) => inTime(listed, undefined, PATIENCE_MS).then(find)

const createGroups = (rpc: Rpc, userId: string, listed: Listed, {attempt}: Unstarted): ChatApi['joining']['group'] => {
  const create: ChatApi['joining']['group'] = ({name, people, encrypted}) => attempt({group: name, encrypted}, people, {
    goOn: async ({room_id, state}) => {
      for (const user_id of people) if (membershipIn(state, user_id) === 'leave') await rpc.rooms.invite({room_id, user_id})
    },
    make: () => rpc.rooms.create({name, invite: [...people], encrypted, kind: 'text', public: false, federate: true}),
  })
  return group => inviting(group.people, userId, knowingRooms(listed, () => create(group)))
}

/** Asked again while it's still finding out, the engine would make a second chat with someone. */
const once = <Known extends unknown[]>(find: (personId: string, ...known: Known) => Promise<string>) => {
  const finding = new Map<string, Promise<string>>()
  return (personId: string, ...known: Known) => {
    const now = finding.get(personId) ?? find(personId, ...known).finally(() => finding.delete(personId))
    finding.set(personId, now)
    return now
  }
}

const NOBODY: ReadonlySet<string> = new Set()

/** What's known elsewhere in the chat. */
interface Elsewhere {
  /** Whether this person named that server as one of their own. */
  isOwnBridge(server: string): boolean
  /** Whether the list of rooms has what came while achat was closed or cut off. */
  isLive(): boolean
}

const createDirect = (rpc: Rpc, userId: string, rooms: ChatCore['rooms'], listed: Listed, {attempt}: Unstarted, {isOwnBridge, isLive}: Elsewhere): Record<'direct' | 'asEngine', ChatApi['joining']['direct']> => {
  /** The engine's own `invite` doesn't say that it's a direct chat, so to them it would be a group. */
  const inviteToDirect = (roomId: string, personId: string) =>
    rpc.room_state.sendEvent({room_id: roomId, event_type: 'm.room.member', state_key: personId, content: {membership: 'invite', is_direct: true}})
  /** The engine's list says that an invitation is to a direct chat, and only with whom if this person was in it before. Then it
   *  may not say that it's direct, because the engine's own `invite` didn't. */
  const invitationFrom = async (personId: string) => {
    const toDirect = rooms().filter(room => room.state === 'invited' && room.room_kind !== 'space' && (room.is_direct || room.direct_targets.includes(personId)))
    if (!toDirect.length) return null
    const theirs = (await rpc.account.inviteTriage()).filter(({inviter}) => inviter === personId)
    return toDirect.find(({room_id}) => theirs.some(invitation => invitation.room_id === room_id))?.room_id ?? null
  }
  /** Who doesn't count in a chat with this person. Anybody with the rights could call a person a helper, so only this person's own bridge may, and only
   *  in a chat with somebody whom it brings: others can be guests in one. */
  const helpersWith = (personId: string, state: readonly StateEvent[]) => {
    const server = bridgedChatIn(state)?.server
    return server === serverOf(personId) && isOwnBridge(server) ? helpersIn(state, server) : NOBODY
  }
  /** The best of the chats that are for the two of them alone, if they're in it or invited. A chat stays direct when others come. */
  const sharedWith = async (personId: string, stateOf: StateOf) => {
    const isListed = (room: RoomListItemView) => personIn(room) === personId
    const lookAt = async (room: RoomListItemView) => {
      const {room_id} = room
      const state = await stateOf(room_id)
      // Then only the engine's list can say that it's no group.
      if (!state && !isListed(room)) return []
      const membership = state ? othersIn(state, userId, helpersWith(personId, state)).every(id => id === personId) && membershipIn(state, personId) : await remembered(rpc, {room_id, user_id: personId})
      if (membership !== 'join' && membership !== 'invite') return []
      return [{room_id, isEncrypted: state ? state.some(({type}) => type === 'm.room.encryption') : room.encrypted === true, isThere: membership === 'join', isSure: !!state, at: room.latest_event?.timestamp ?? 0}]
    }
    const bestOf = async (isOne: (room: RoomListItemView) => boolean) => {
      const found = (await Promise.all(rooms().filter(room => room.state === 'joined' && !room.is_tombstoned && isOne(room)).map(lookAt))).flat()
      return found.sort((a, b) => Number(b.isThere) - Number(a.isThere) || Number(b.isEncrypted) - Number(a.isEncrypted) || Number(b.isSure) - Number(a.isSure) || b.at - a.at)[0]
    }
    const best = await bestOf(isListed)
    if (best?.isEncrypted && best.isThere) return best
    // For some seconds after joining, the engine's list doesn't say yet that a chat is direct. The server knows.
    const direct = Object(await inTime(rpc.account.data({event_type: 'm.direct'}), null, PATIENCE_MS)) as Record<string, unknown>
    const isWith = (id: string, roomId: string) => Array.isArray(direct[id]) && direct[id].includes(roomId)
    return bestOf(room => isListed(room) || Object.keys(direct).filter(id => isWith(id, room.room_id)).join() === personId)
  }
  /** The one that the engine finds, the first it heard of, whoever is in it. Otherwise their invitation, or a new one. */
  const findAsEngine = async (personId: string, stateOf: StateOf) => {
    const there = rooms().find(room => room.state === 'joined' && personIn(room) === personId)
    const invitation = await invitationFrom(personId)
    if (invitation !== null && (!there || await isGone(rpc, stateOf, {room_id: there.room_id, user_id: personId}))) return invitation
    const isGoneFrom = (room_id: string) => isGone(rpc, stateOf, {room_id, user_id: personId})
    const makeOrFind = async () => {
      const roomId = await rpc.rooms.createDm({user_id: personId, encrypt_new: true})
      // It finds the old chat even when the other person has left it, where nobody would read what's written.
      if (await isGoneFrom(roomId)) await rpc.rooms.invite({room_id: roomId, user_id: personId})
      return roomId
    }
    return there ? makeOrFind() : attempt({person: personId}, [personId], {
      goOn: async ({room_id}) => {
        if (await isGoneFrom(room_id)) await inviteToDirect(room_id, personId)
        // From now on `createDm` finds this one too. The engine refuses it for somebody who isn't invited.
        await rpc.account.setDirect({room_id, direct: true, user_id: personId})
      },
      make: makeOrFind,
    })
  }
  const asEngine = once(findAsEngine)
  const findDirect = async (personId: string, stateOf: StateOf) => {
    const shared = await sharedWith(personId, stateOf)
    return shared?.isThere ? shared.room_id : await invitationFrom(personId) ?? shared?.room_id ?? null
  }
  const direct = once(async personId => {
    const stateOf = askOnce(rpc)
    const found = await findDirect(personId, stateOf)
    if (found !== null) return found
    if (isLive()) return asEngine(personId, stateOf)
    // They may have begun a chat meanwhile, or this person on another device.
    await until(isLive, PATIENCE_MS)
    const askAgain = askOnce(rpc)
    return await findDirect(personId, askAgain) ?? asEngine(personId, askAgain)
  })
  const starting = (personId: string, find: () => Promise<string>) => inviting([personId], userId, knowingRooms(listed, find))
  return {direct: personId => starting(personId, () => direct(personId)), asEngine: personId => starting(personId, () => asEngine(personId, askOnce(rpc)))}
}

/** `begun` gets the address of each. */
const createJoin = (rpc: Rpc, stayingDirect: ReturnType<typeof createStaysDirect>, begun: Set<string>) => {
  const joinIf = ({address, via}: Pick<RoomAddress, 'address' | 'via'>, mayJoin: () => Promise<boolean>): Promise<string | null> => {
    begun.add(address)
    return stayingDirect(address, () => rpc.rooms.join({address, via}), mayJoin).catch((error: unknown) => {
      throw error instanceof EngineError && error.errcode === 'M_FORBIDDEN' ? new Error('That room doesn’t let you in. You may need an invitation.', {cause: error}) : error
    })
  }
  const join: ChatApi['joining']['join'] = async address => (await joinIf(address, async () => true))!
  return {join, joinIf}
}

/** Opening a room takes several answers of the server, one after the other. */
const DECLINED_WITHIN_MS = 30_000
/** Whether `rooms.leave` would leave another room, too. Null if the engine doesn't say. It goes by the first claim that the engine ever heard. The events in its store
 *  aren't that, because a second invitation to the same room replaces them: they say only that it has heard at all. */
const replacesAnother = async (rpc: Rpc, roomId: string): Promise<boolean | null> => {
  const [created, opened] = await Promise.all([
    inTime(rpc.room_state.eventsRaw({room_id: roomId, event_type: 'm.room.create'}), [], DECLINED_WITHIN_MS),
    inTime(rpc.rooms.open({room_id: roomId}), null, DECLINED_WITHIN_MS),
  ])
  return created.length && opened ? opened.predecessor !== null : null
}

/** A sync normally takes out at once what was declined. */
const GONE_MS = 5000
/**
 * Not `rooms.leave`: that also leaves every room this one claims to replace, and whoever made it can claim any. It forgets an
 * invitation, too, and with it what this person may still read from when they were in that room. Removing yourself does neither
 * and takes no rights.
 *
 * But a device can miss that an invitation is gone, and then no sync takes it out any more. Only `rooms.leave` does.
 *
 * `joins` are the rooms that somebody began to join. The engine hears of that only later.
 */
const createLeave = (rpc: Rpc, userId: string, rooms: ChatCore['rooms'], joins: Set<string>): ChatApi['joining']['leave'] => async roomId => {
  joins.delete(roomId)
  const isInvited = () => rooms().some(({room_id, state}) => room_id === roomId && state === 'invited')
  const wasInvited = isInvited()
  const refusal = await rpc.members.kick({room_id: roomId, user_id: userId}).then(() => null, (error: unknown) => {
    if (wasInvited && isRefused(error)) return error
    throw error
  })
  if (!wasInvited || await until(() => !isInvited(), refusal ? 0 : GONE_MS)) return
  const another = await Promise.race([replacesAnother(rpc, roomId), until(() => !isInvited(), DECLINED_WITHIN_MS).then(() => null)])
  if (!isInvited() || joins.has(roomId)) return // a sync came after all, or somebody has accepted it here or elsewhere
  const notNow = (cause: unknown) => new Error('This invitation is gone already, but achat couldn’t take it off the list. Try again in a moment.', {cause})
  if (another === false) await rpc.rooms.leave({room_id: roomId}).catch((error: unknown) => { throw notNow(error) })
  else if (refusal) throw another ? new Error('This invitation is gone already, but it stays in the list: it says that it takes the place of another room, and achat would leave that one, too.', {cause: refusal}) : notNow(refusal)
}

export const createJoining = ({engine, engine: {rpc}, userId, rooms, listed, onDispose}: ChatCore, unstarted: Unstarted, elsewhere: Elsewhere): ChatApi['joining'] & {
  /** The chat with this person where the engine would do something by itself, such as ask to verify them. */
  asEngine(personId: string): Promise<string>
  /** The same as `join`, if `mayJoin` still says yes right before. Null if not. */
  joinIf(address: Pick<RoomAddress, 'address' | 'via'>, mayJoin: () => Promise<boolean>): Promise<string | null>
} => {
  /** Since each was declined last. */
  const joins = new Set<string>()
  return {
    addressIn,
    // This account is in the room, so its server knows it.
    linkTo: message => messageLink(message.roomId, eventIdOf(message), serverOf(userId)),
    ...createDirect(rpc, userId, rooms, listed, unstarted, elsewhere),
    group: createGroups(rpc, userId, listed, unstarted),
    invitation: async roomId => {
      const invitation = (await rpc.account.inviteTriage()).find(({room_id}) => room_id === roomId)
      const from = invitation?.inviter
      const member = from ? await rpc.members.member({room_id: roomId, user_id: from}).catch(() => null) : null
      return {
        from: from ? toPerson(member ?? {user_id: from}, userId) : null,
        known: !!invitation?.shares_room,
        reason: invitation?.reason ?? '',
      }
    },
    look: async ({address, via}) => {
      const room = await rpc.rooms.preview({address, via})
      return {
        id: room.room_id, name: room.name ?? room.canonical_alias ?? address, topic: room.topic_preview ?? '', picture: room.avatar_url,
        people: room.num_joined_members, encrypted: room.encrypted, space: room.room_kind === 'space',
        access: room.state === 'joined' ? 'joined' : room.join_rule === 'public' || room.state === 'invited' ? 'open' : 'maybe',
      }
    },
    ...createJoin(rpc, createStaysDirect({engine, userId, rooms, listed, onDispose}), joins),
    leave: createLeave(rpc, userId, rooms, joins),
  }
}
