import type {Engine} from '@/engine/engine'
import type {Rpc} from '@/engine/generated/protocol'

/** Every call that hands the engine something for the people in a room. */
const SENDS = [
  'send', 'sendRawEvent', 'sendSticker', 'sendGif', 'edit', 'sendLocation', 'forward', 'retrySend', 'schedule', 'scheduleAttachment', 'createPoll', 'votePoll', 'endPoll',
] as const satisfies readonly (keyof Rpc['messages'])[]

/** The engine, but nothing goes to a room before `check` has let it. What was sent first still goes first. */
export const guardSending = (engine: Engine, check: (roomId: string) => Promise<void>): Engine => {
  const last = new Map<string, Promise<void>>()
  const inTurn = (roomId: string) => {
    const mine = (last.get(roomId) ?? Promise.resolve()).catch(() => {}).then(() => check(roomId))
    last.set(roomId, mine)
    return mine
  }
  const {messages} = engine.rpc
  const guarded = SENDS.map(name => {
    const call = messages?.[name] as (params: {room_id: string; to_room_id?: string}) => Promise<unknown>
    return [name, async (params: {room_id: string; to_room_id?: string}) => {
      await inTurn(params.to_room_id ?? params.room_id)
      return call(params)
    }]
  })
  return {
    ...engine,
    rpc: {...engine.rpc, messages: {...messages, ...Object.fromEntries(guarded) as Partial<Rpc['messages']>}},
    sendAttachment: async (details, file, thumbnail, mayFollow) => {
      await inTurn(details.room_id)
      await engine.sendAttachment(details, file, thumbnail, mayFollow)
    },
  }
}
