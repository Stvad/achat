import type {RoomSummary} from '@/chat/api'

/** Said above exactly what will be sent, before it is. `isForClaude` if it's in there and reads what isn't encrypted. */
export const whoReads = ({name, encrypted}: Pick<RoomSummary, 'name' | 'encrypted'>, isForClaude = false): string =>
  `This is sent to “${name}”, and nothing else. ${encrypted ? 'Everyone there can read it.' : `It isn’t encrypted: ${isForClaude ? 'everyone there, its server and Claude' : 'everyone there and its server'} can read it.`}`
