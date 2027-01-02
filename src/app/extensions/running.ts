import type {ChatApi, RoomExtension} from '@/chat/api'
import type {FacetRuntime} from '@/facets/facet.js'
import type {Contributed} from '../extensionPoints'
import {usesOwnOnly} from './offer'
import {createOwn} from './own'
import {createRunner, type Load, type RunState} from './runner'
import {createTelling} from './telling'
import {takeStuck} from './watch'

export {hasRunExtensions} from './runner'

/** Of the version that the person decided about. */
export type StateOfOne =
  /** `new` waits for the person's decision. One of a room that's on, but only `waiting` here until they've looked at it, runs on another device. With `safe`
   *  it would be on, but achat was started without extensions. The code of one that was turned on elsewhere can still be `missing` on this device, or `lost` if the server has it no more. One of a room is `own` if
   *  the person's own of the same code works there already. */
  | {kind: 'new' | 'waiting' | 'off' | 'stuck' | 'safe' | 'missing' | 'lost' | 'own'}
  | RunState
export type ExtensionState =
  | StateOfOne
  /** The room has another version than the one that they decided about, which is as `theirs` says. `changed` waits for their decision. With `kept` they
   *  said no to this one, and theirs is on, or `waiting`. */
  | {kind: 'changed' | 'kept'; theirs: StateOfOne}

/** Adding this to achat's address starts it without any extension. */
const isSafeStart = () => new URLSearchParams(location.search).has('safe')

/**
 * Runs extensions, which nobody at achat has seen. What runs is the copy of what this person agreed to, never what
 * the server sends. One of a room starts when its room opens, so achat itself, the room list and other rooms do without.
 */
export const createExtensions = ({runtime, userId, safe = isSafeStart(), load}: {runtime: FacetRuntime; userId: string; safe?: boolean; load?: Load}) => {
  let disposed = false
  const runner = createRunner(runtime, load, (key, roomId) => own.answers.as(key, roomId), key => own.stop([key]))
  const stuck = takeStuck() // first, because what starts now makes a note of its own
  const own = createOwn({userId, runner, safe, isOver: () => disposed})
  own.stop(stuck)
  const {state, hasRun, turnOn, turnOff, approved, isSwapped} = own.ofRooms
  const follow = (roomId: string, carried: readonly RoomExtension[]) => { if (!disposed) own.ofRooms.run(roomId, carried) }

  return {
    safe,
    layers: runner.layers,
    contributed: {
      read: runner.layers.read, broughtBy: runner.layers.broughtBy, subscribe: runner.subscribe,
      // One that waits for the person to look at its code counts, too: it can be a new version of one that had something to say.
      waiting: roomId => own.list().filter(extension => own.isOn(extension) && (extension.rooms?.includes(roomId) ?? true) && own.state(extension.id).kind !== 'on').map(({id}) => own.keyOf(id)),
    } satisfies Contributed,
    subscribe: runner.subscribe,
    version: runner.version,
    /** The person's own, and what they decided about those of rooms. */
    own,
    /** Starts the person's own, and follows what they decide on other devices. Returns what ends that. */
    connect: (chat: Pick<ChatApi, 'ownExtensions' | 'roomExtensions' | 'identities' | 'subscribe' | 'roomSettings' | 'whoHas' | 'live' | 'room' | 'people' | 'reading'>) => {
      // What a room had goes on after it was left, and may answer messages there. So it has to end there, too.
      const followRooms = () => own.ofRooms.opened().forEach((before, roomId) => {
        const now = chat.roomExtensions.list(roomId)
        if (now !== before) follow(roomId, now)
      })
      const telling = createTelling(own, chat)
      const endings = [own.connect(chat), chat.subscribe(followRooms), chat.subscribe(telling.look), runner.subscribe(telling.look), telling.end]
      return () => endings.forEach(end => end())
    },
    /** Call when a room opens, and whenever what it carries changes. */
    follow,
    state, hasRun, turnOn, turnOff, approved, isSwapped,
    usesOwnOnly,
    dispose: () => {
      disposed = true
      runner.dispose()
    },
  }
}
export type Extensions = ReturnType<typeof createExtensions>
