import type {Engine} from '@/engine/engine'

/** Asks the server whether an event is a change of the room's state, of this type. */
export const isOfState = async ({rpc}: Engine, roomId: string, eventId: string, type: string): Promise<boolean> => {
  const {source, encrypted} = await rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
  return !encrypted && (JSON.parse(source) as {type?: unknown}).type === type
}
