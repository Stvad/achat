import type {ChatApi, Message, Reminder, TrustIssue} from './api'
import {eventIdOf, type ChatCore} from './core'
import {createSealedList} from './sealedList'
import {inWords} from './words'

const TYPE = 'dev.achat.reminders'
/** Enough to know it again. All of them have to fit into one 64 KB event. */
const MOST_TEXT = 140

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const LEVELS: readonly unknown[] = ['warning', 'note', 'sign'] satisfies TrustIssue['level'][]

const parseReminder = (value: unknown): Reminder | null => {
  const {id, roomId, eventId, at, senderName, text, trustIssue} = (value ?? {}) as Partial<Record<keyof Reminder, unknown>>
  if (!isText(id) || !isText(roomId) || !isText(eventId) || !Number.isSafeInteger(at) || !isText(senderName) || typeof text !== 'string') return null
  const issue = trustIssue as Partial<TrustIssue> | null | undefined
  return {id, roomId, eventId, at: at as number, senderName, text,
    trustIssue: issue && isText(issue.text) && LEVELS.includes(issue.level) ? {text: issue.text, level: issue.level!} : null}
}

const UNREADABLE = ['undecryptable', 'unsupported']
const beginningOf = (message: Message) => {
  const letters = UNREADABLE.includes(message.kind) ? [] : [...inWords(message)]
  return letters.length > MOST_TEXT ? `${letters.slice(0, MOST_TEXT).join('')}…` : letters.join('')
}

/** The person's reminders, the same on all of their devices (`createSealedList`). */
export const createReminders = (core: ChatCore): ChatApi['reminders'] => {
  const saved = createSealedList(core, {
    type: TYPE, field: 'reminders', parseItem: parseReminder, inOrder: (a, b) => a.at - b.at,
    locked: 'Enter your recovery key first, in Settings under “Recovery”. Reminders are saved encrypted with it, so that all your devices have them and the server can’t read them.',
  })
  return {
    list: saved.list,
    version: saved.version,
    prepare: saved.prepare,
    canRemind: message => message.status === 'sent' && message.eventId !== null && message.kind !== 'deleted',
    set: (message, at) => {
      const {roomId, senderName, trustIssue} = message
      const eventId = eventIdOf(message)
      return saved.change(now => {
        const isThis = (reminder: Reminder) => reminder.roomId === roomId && reminder.eventId === eventId
        const id = now.find(isThis)?.id ?? crypto.randomUUID()
        return [...now.filter(reminder => !isThis(reminder)), {id, roomId, eventId, at, senderName, text: beginningOf(message), trustIssue}]
      })
    },
    move: (id, at) => saved.change(now => now.map(reminder => (reminder.id === id ? {...reminder, at} : reminder))),
    remove: id => saved.change(now => now.filter(reminder => reminder.id !== id)),
    dropUnreadable: saved.dropUnreadable,
  }
}
