import type {Arrival, ChatApi} from './api'
import {contentOf, fields, type ChatCore} from './core'
import {threadIn} from './lockedReplies'

/** On a message that an extension sent without anybody tapping something. The engine doesn't take one with it for a sign that its sender has read anything. */
export const MARK = 'dev.achat.by_extension'
const MOST_LETTERS = 2000
const LONGEST_NAME = 60

/** The name of the extension that sent a message by itself, or null. That's always a notice, so on anything else the mark says nothing. */
export const nameIn = (content: Record<string, unknown>): string | null => {
  if (content.msgtype !== 'm.notice') return null
  const {name} = fields(content[MARK])
  return typeof name === 'string' && name.trim() ? [...name].slice(0, LONGEST_NAME).join('') : null
}

/** Whether a message is an edit, a reaction or the like. One can be in a thread, or answer another. */
const isAboutAnother = (content: Record<string, unknown>) => ![undefined, 'm.thread'].includes(fields(content['m.relates_to']).rel_type as string | undefined)

/** Answers that an extension gives by itself. Whether it may is decided in src/app/extensions. `core` is the one that sends
 *  without looking at who is there: that's `checkBeforeSending`, and it can take so long that sending isn't allowed any more. */
export const createAnswers = ({engine}: ChatCore, checkBeforeSending: (roomId: string) => Promise<void>): ChatApi['answers'] => {
  const known = new Map<string, Promise<string | null>>()
  return {
    send: async ({roomId, eventId, trustIssue}: Arrival, text, by, check) => {
      const body = text.trim()
      if (!body) throw new Error('An answer needs words.')
      if ([...body].length > MOST_LETTERS) throw new Error(`An answer can have ${MOST_LETTERS} letters at most.`)
      if (trustIssue) throw new Error('It isn’t certain who wrote this message, so it isn’t answered.')
      const content = await contentOf(engine, roomId, eventId)
      if (typeof content.msgtype !== 'string') throw new Error('This message can’t be read, so it isn’t answered.') // a program may have sent it
      // A notice is how any program answers in Matrix, and none may answer one. Or two would go on for good.
      if (content.msgtype === 'm.notice' || MARK in content) throw new Error('This was sent by a program, and those aren’t answered.')
      if (isAboutAnother(content)) throw new Error('This is about another message, so it isn’t answered.')
      const threadId = threadIn(content)
      await checkBeforeSending(roomId)
      check()
      await engine.rpc.messages.sendRawEvent({room_id: roomId, event_type: 'm.room.message', content: {
        msgtype: 'm.notice', body, 'm.mentions': {}, [MARK]: {name: by},
        ...(threadId !== null && {'m.relates_to': {rel_type: 'm.thread', event_id: threadId, is_falling_back: true, 'm.in_reply_to': {event_id: eventId}}}),
      }})
    },
    sentBy: ({kind, roomId, eventId}) => {
      if (kind !== 'm.notice' || eventId === null) return Promise.resolve(null)
      const found = known.get(eventId) ?? contentOf(engine, roomId, eventId).then(nameIn)
      known.set(eventId, found)
      found.catch(() => known.delete(eventId))
      return found
    },
  }
}
