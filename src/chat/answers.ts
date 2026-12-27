import type {Arrival, ChatApi} from './api'
import type {ChatCore} from './core'

/** On a message that an extension sent without anybody tapping something. */
const MARK = 'dev.achat.by_extension'
const MOST_LETTERS = 2000
const LONGEST_NAME = 60

const fields = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})
const nameIn = (content: Record<string, unknown>): string | null => {
  const {name} = fields(content[MARK])
  return typeof name === 'string' && name.trim() ? [...name].slice(0, LONGEST_NAME).join('') : null
}

/** Answers that an extension gives by itself. Whether it may is decided in src/app/extensions. */
export const createAnswers = ({engine, rooms}: ChatCore): ChatApi['answers'] => {
  const {timeline, messages} = engine.rpc
  const contentOf = async (roomId: string, eventId: string) => {
    const {source} = await timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
    return fields(fields(JSON.parse(source)).content)
  }
  const known = new Map<string, Promise<string | null>>()
  return {
    send: async ({roomId, eventId}: Arrival, text, by) => {
      const body = text.trim()
      if (!body) throw new Error('An answer needs words.')
      if ([...body].length > MOST_LETTERS) throw new Error(`An answer can have ${MOST_LETTERS} letters at most.`)
      const content = await contentOf(roomId, eventId)
      // A notice is how any program answers in Matrix, and none may answer one. Or two would go on for good.
      if (content.msgtype === 'm.notice' || nameIn(content) !== null) throw new Error('This was sent by a program, and those aren’t answered.')
      const {rel_type: relation, event_id: thread} = fields(content['m.relates_to'])
      await messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content: {
        msgtype: 'm.notice', body, 'm.mentions': {}, [MARK]: {name: by},
        ...(relation === 'm.thread' && typeof thread === 'string' && {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: eventId}}}),
      }})
    },
    sentBy: ({kind, roomId, eventId}) => {
      if (kind !== 'm.notice' || eventId === null) return Promise.resolve(null)
      const found = known.get(eventId) ?? contentOf(roomId, eventId).then(nameIn)
      known.set(eventId, found)
      found.catch(() => known.delete(eventId))
      return found
    },
    isOpenToAll: roomId => !['invite', 'private', 'knock'].includes(rooms().find(({room_id}) => room_id === roomId)?.join_rule ?? ''),
  }
}
