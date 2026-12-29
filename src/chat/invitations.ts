import {EngineError} from '@/engine/engine'
import {serverOf} from './address'
import type {ChatApi, WaitingInvitation} from './api'
import type {ChatCore} from './core'
import {invitationIn} from './invitationIn'
import {createInvitationServers} from './invitationServers'
import {within} from './until'

const MINUTE_MS = 60_000
/** Before each further try of one that failed. After the last, it waits for the person, or for achat's next start. */
const AGAIN_MS = [1, 5, 30, 120].map(minutes => minutes * MINUTE_MS)
/** The server may have to ask others first. */
const JOIN_MS = 2 * MINUTE_MS

/** Not about this room, so the next one would fail as well. */
const isAboutServer = (error: unknown): error is EngineError => error instanceof EngineError && (error.code === 'rate_limited' || error.isUnreachable)

/**
 * Accepts invitations without asking, those for which `accepts` says yes. One after the other, going by what the engine has of
 * each right before.
 */
const createAccepting = ({engine, userId, rooms, listed, onDispose}: ChatCore, {isLive, subscribe, join, hasLeft}: Needed): ChatApi['invitations']['acceptWhere'] => accepts => {
  /** What was last known of those that wait. */
  const seen = new Map<string, WaitingInvitation | null>()
  /** When to try next, for those that were tried. Never again if they're through. */
  const tries = new Map<string, {failed: number; next: number}>()
  let quietUntil = 0
  let [isOver, isBusy] = [false, false]
  let timer: ReturnType<typeof setTimeout> | undefined

  const waiting = () => rooms().filter(({state}) => state === 'invited').map(({room_id}) => room_id)
  const isDue = (roomId: string) => (tries.get(roomId)?.next ?? 0) <= Date.now() && !hasLeft(roomId)
  /** One that isn't wanted is looked at only once. */
  const isWorthALook = (roomId: string) => {
    const known = seen.get(roomId)
    return !known || accepts(known)
  }
  /** Null if the engine can't say who sent it. Then it may later. */
  const look = async (roomId: string) => {
    const found = await invitationIn({engine, userId}, roomId)
    const invitation = found && {roomId, from: found.from, server: serverOf(found.from)}
    seen.set(roomId, invitation)
    return invitation
  }
  const fail = (roomId: string) => {
    const failed = tries.get(roomId)?.failed ?? 0
    tries.set(roomId, {failed: failed + 1, next: Date.now() + (AGAIN_MS[failed] ?? Infinity)})
  }
  const accept = async (roomId: string) => {
    try {
      await within(JOIN_MS, join({address: roomId, via: []}), 'The server didn’t answer in time.')
      tries.set(roomId, {failed: 0, next: Infinity}) // until the list says so, too
    } catch (error) {
      if (!waiting().includes(roomId)) return // another device was sooner, or it was withdrawn
      console.warn('An invitation wasn’t accepted', error)
      if (isAboutServer(error)) quietUntil = Date.now() + (error.retryAfterMs ?? MINUTE_MS)
      else fail(roomId)
    }
  }
  const mayGoOn = () => !isOver && isLive() && quietUntil <= Date.now()
  const work = async () => {
    while (mayGoOn()) {
      const next = waiting().find(roomId => isDue(roomId) && isWorthALook(roomId))
      if (next === undefined) return
      const invitation = await look(next)
      if (!invitation) fail(next)
      else if (mayGoOn() && waiting().includes(next) && isDue(next) && accepts(invitation)) await accept(next)
    }
  }
  const follow = () => {
    if (isOver || isBusy) return
    const now = waiting()
    for (const known of [seen, tries]) for (const roomId of [...known.keys()]) if (!now.includes(roomId)) known.delete(roomId)
    clearTimeout(timer)
    if (mayGoOn() && now.some(roomId => isDue(roomId) && isWorthALook(roomId))) {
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
  /** What the button for accepting does. */
  join: ChatApi['joining']['join']
  hasLeft(roomId: string): boolean
}

export const createInvitations = (core: ChatCore, needed: Omit<Needed, 'hasLeft'>): ChatApi['invitations'] & {
  /** For when this person leaves a room or declines. */
  noteLeft(roomId: string): void
} => {
  const {servers, add, remove, hasLeft, noteLeft} = createInvitationServers(core)
  return {servers, addServer: add, removeServer: remove, acceptWhere: createAccepting(core, {...needed, hasLeft}), noteLeft}
}
