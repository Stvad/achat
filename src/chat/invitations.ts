import {EngineError} from '@/engine/engine'
import {serverOf} from './address'
import type {ChatApi, RoomAddress, WaitingInvitation} from './api'
import type {ChatCore} from './core'
import {bridgedIn, invitationIn} from './invitationIn'
import {createInvitationServers} from './invitationServers'
import {within} from './until'

const MINUTE_MS = 60_000
/** Before each further try of one that failed. After the last, it waits for the person, or for achat's next start. */
const AGAIN_MS = [1, 5, 30, 120].map(minutes => minutes * MINUTE_MS)
/** The list of rooms can have one for a moment before the engine knows who sent it. */
const SOON_MS = 1000
/** Whoever is thrown out of a room and invited again and again is asked after that many times in an hour. */
const [MOST_JOINS, HOUR_MS] = [3, 60 * MINUTE_MS]
/** The server may have to ask others first. */
const JOIN_MS = 2 * MINUTE_MS

/** How long to leave the server alone after that. 0 if it's only about this room. */
const quietAfter = (error: unknown): number =>
  !(error instanceof EngineError) ? 0 : error.code === 'rate_limited' ? error.retryAfterMs ?? MINUTE_MS : error.isUnreachable ? MINUTE_MS : 0
const isTooOften = (error: unknown) => error instanceof EngineError && error.code === 'rate_limited'

/**
 * Accepts invitations without asking, those for which `accepts` says yes. One after the other, going by what the engine has of
 * each right before.
 */
const createAccepting = ({engine, userId, rooms, listed, onDispose}: ChatCore, {isLive, subscribe, join, servers: {isSure, hasLeft}}: Needed): ChatApi['invitations']['acceptWhere'] => accepts => {
  /** What was last known of those that wait. */
  const seen = new Map<string, WaitingInvitation | null>()
  /** When to try next, for those that were tried. Never again if they're through. */
  const tries = new Map<string, {failed: number; next: number; isLookedAgain?: true}>()
  /** When each room was joined. */
  const joins = new Map<string, readonly number[]>()
  const lately = (roomId: string) => (joins.get(roomId) ?? []).filter(at => at > Date.now() - HOUR_MS)
  let quietUntil = 0
  let [isOver, isBusy] = [false, false]
  let timer: ReturnType<typeof setTimeout> | undefined

  const waiting = () => rooms().filter(({state}) => state === 'invited').map(({room_id}) => room_id)
  const isDue = (roomId: string) => (tries.get(roomId)?.next ?? 0) <= Date.now() && !hasLeft(roomId) && lately(roomId).length < MOST_JOINS
  /** One that isn't wanted is looked at only once. */
  const isWorthALook = (roomId: string) => {
    const known = seen.get(roomId)
    return !known || accepts(known)
  }
  /** Those that failed come after the others. */
  const nextOne = () => waiting().filter(roomId => isDue(roomId) && isWorthALook(roomId))
    .sort((a, b) => (tries.get(a)?.failed ?? 0) - (tries.get(b)?.failed ?? 0)).at(0)
  /** Null if the engine can't say who sent it, or what it carries. Then it may later. */
  const look = async (roomId: string) => {
    const [found, bridged] = await Promise.all([invitationIn({engine, userId}, roomId), bridgedIn({engine}, roomId).catch(() => undefined)])
    const invitation = found && bridged !== undefined ? {roomId, from: found.from, server: serverOf(found.from), bridged} : null
    seen.set(roomId, invitation)
    return invitation
  }
  const lookSoon = (roomId: string) => tries.set(roomId, {failed: 0, next: Date.now() + SOON_MS, isLookedAgain: true})
  const fail = (roomId: string) => {
    const failed = tries.get(roomId)?.failed ?? 0
    tries.set(roomId, {failed: failed + 1, next: Date.now() + (AGAIN_MS[failed] ?? Infinity), isLookedAgain: true})
  }
  const accept = async (roomId: string) => {
    try {
      const joined = await within(JOIN_MS, join({address: roomId, via: []}, async () => isWanted(await look(roomId))), 'The server didn’t answer in time.')
      if (joined === null) return
      joins.set(roomId, [...lately(roomId), Date.now()])
      tries.set(roomId, {failed: 0, next: Infinity}) // until the list says so, too
    } catch (error) {
      quietUntil = Date.now() + quietAfter(error)
      if (!waiting().includes(roomId)) return // another device was sooner, or it was withdrawn
      console.warn('An invitation wasn’t accepted', error)
      // Without an answer it can still be this room, and then the others mustn't wait for it.
      if (!isTooOften(error)) fail(roomId)
    }
  }
  const mayGoOn = () => !isOver && isLive() && isSure() && quietUntil <= Date.now()
  const isWanted = (invitation: WaitingInvitation | null): boolean => !!invitation && mayGoOn() && waiting().includes(invitation.roomId) && isDue(invitation.roomId) && accepts(invitation)
  const work = async () => {
    while (mayGoOn()) {
      const next = nextOne()
      if (next === undefined) return
      const invitation = await look(next)
      if (!invitation) (tries.get(next)?.isLookedAgain ? fail : lookSoon)(next)
      else if (isWanted(invitation)) await accept(next)
    }
  }
  const follow = () => {
    const now = waiting()
    // Also while it's busy, or a new invitation would be taken for the one before.
    for (const known of [seen, tries]) for (const roomId of [...known.keys()]) if (!now.includes(roomId)) known.delete(roomId)
    if (isOver || isBusy) return
    clearTimeout(timer)
    if (mayGoOn() && nextOne() !== undefined) {
      isBusy = true
      void work().catch(error => {
        console.warn('Invitations couldn’t be looked at', error)
        quietUntil = Date.now() + MINUTE_MS
      }).finally(() => {
        isBusy = false
        follow()
      })
      return
    }
    const next = Math.min(...now.filter(isWorthALook).map(roomId => Math.max(tries.get(roomId)?.next ?? 0, quietUntil)).filter(at => at > Date.now()))
    if (next < Infinity) timer = setTimeout(follow, next - Date.now())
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
}
interface Needed {
  isLive(): boolean
  subscribe(listener: () => void): () => void
  /** What the button for accepting does, but only if `mayJoin` still says yes right before. Null if not. */
  join(address: Pick<RoomAddress, 'address' | 'via'>, mayJoin: () => Promise<boolean>): Promise<string | null>
  servers: Pick<ReturnType<typeof createInvitationServers>, 'isSure' | 'hasLeft'>
}

export const createInvitations = (core: ChatCore, needed: Omit<Needed, 'servers'>): ChatApi['invitations'] & {
  /** For when this person leaves a room or declines. */
  noteLeft(roomId: string): void
} => {
  const servers = createInvitationServers(core)
  return {servers: servers.list, addServer: servers.add, removeServer: servers.remove, noteLeft: servers.noteLeft, acceptWhere: createAccepting(core, {...needed, servers})}
}
