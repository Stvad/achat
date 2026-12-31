import type {RoomPowerLevelsView} from '@/engine/generated/protocol'
import type {ChatCore} from './core'
import {until, within} from './until'

/** The next change in the same room waits for the answer, so there has to be an end to that. */
const ANSWERED_WITHIN_MS = 30_000
const KNOWN_WITHIN_MS = 10_000
export const POWER_LEVELS = 'm.room.power_levels'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
interface Levels extends Record<string, unknown> {
  users: Record<string, unknown>
  events?: unknown
  users_default?: unknown
  state_default?: unknown
}
type Engine = ChatCore['engine']

/** What it takes to change this kind of state in a room. Whoever made a room of a newer kind has a level above any that's asked for. */
export const levelFor = (type: string, {events, state_default}: Pick<RoomPowerLevelsView, 'events' | 'state_default'>): number => events[type] ?? state_default

/** The last change in each room. One event has everybody's role and all of a room's rules, so whoever changes any of it waits here. */
const lastIn = new WeakMap<Engine, Map<string, Promise<void>>>()

/** From the server. A change sends all of it along, so an old copy would undo what others changed since. */
const levelsIn = async ({rpc}: Engine, roomId: string): Promise<Levels> => {
  const state = await rpc.room_state.fullState({room_id: roomId})
  const content = state.filter(isObject).find(({type, state_key}) => type === POWER_LEVELS && state_key === '')?.content
  if (!isObject(content)) throw new Error('The server didn’t say who has which role.')
  return {...content, users: isObject(content.users) ? content.users : {}}
}

/** Changes who may do what in a room. `make` gets what the server has right now, and can throw. `unsure` ends “it isn't known whether …”.
 *  Ends once `hasArrived` says that the change has come back too, or after a while. */
export const changeLevels = (engine: Engine, roomId: string, unsure: string, make: (now: Levels) => Partial<Levels>, hasArrived: () => Promise<boolean>): Promise<void> => {
  const last = lastIn.get(engine) ?? new Map<string, Promise<void>>()
  lastIn.set(engine, last)
  const change = (last.get(roomId) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const now = await within(ANSWERED_WITHIN_MS, levelsIn(engine, roomId), 'The server doesn’t answer, so nothing was changed. Try again later.')
    // One that arrives late puts back what was changed after it.
    const sent = engine.rpc.room_state.sendEvent({room_id: roomId, event_type: POWER_LEVELS, state_key: '', content: {...now, ...make(now)}})
    await within(ANSWERED_WITHIN_MS, sent, `The server doesn’t answer, so it isn’t known whether ${unsure}. It may still change later, and that would undo any role you change here before then. Wait a while, then look again.`)
    await until(() => hasArrived().catch(() => false), KNOWN_WITHIN_MS)
  })
  last.set(roomId, change)
  return change
}
