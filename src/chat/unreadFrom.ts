import type {Engine} from '@/engine/engine'

/** The mark that other Matrix apps show too. Each of them replaces all of it, so an id in it can't outlive the mark. */
const MARK = 'm.marked_unread'
const FROM = 'dev.achat.from'

/** Marks a room as unread from one message on, on all devices. The server's own marker of what was read can't do
 *  that: Synapse doesn't move it back, and doesn't say so. */
export const markUnreadFrom = async ({rpc}: Engine, roomId: string, eventId: string) => {
  await rpc.room_state.setAccountData({room_id: roomId, event_type: MARK, content: {unread: true, [FROM]: eventId}})
}

/** The message it was marked from, if it still is. */
export const unreadFromIn = async ({rpc}: Engine, roomId: string): Promise<string | null> => {
  const mark = await rpc.room_state.accountData({room_id: roomId, event_type: MARK}).catch(() => null) as Record<string, unknown> | null
  const from = mark?.unread === true ? mark[FROM] : null
  return typeof from === 'string' ? from : null
}
