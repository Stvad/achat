import type {ChatApi, Message, Reminder, TrustIssue} from './api'
import {eventIdOf, remembered, type ChatCore} from './core'
import {createIgnored} from './ignored'
import {parseReminderPicture, type LoadedPictures} from './reminderPictures'
import {createSealedList} from './sealedList'
import {sentSize} from './sentSize'
import {inWords, isMarked} from './words'

const TYPE = 'dev.achat.reminders'
/** Enough to know it again. All of them have to fit into one 64 KB event. */
const MOST_TEXT = 140
/** Of what's sent, with room for what an event has besides. */
const MOST_SENT = 60_000
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const LEVELS: readonly unknown[] = ['warning', 'note', 'sign'] satisfies TrustIssue['level'][]

const parseReminder = (value: unknown): Reminder | null => {
  const {id, roomId, eventId, at, senderId, senderName, text, picture, trustIssue} = (value ?? {}) as Partial<Record<keyof Reminder, unknown>>
  if (!isText(id) || !isText(roomId) || !isText(eventId) || !Number.isSafeInteger(at) || !isText(senderName) || typeof text !== 'string') return null
  const issue = trustIssue as Partial<TrustIssue> | null | undefined
  return {id, roomId, eventId, at: at as number, senderId: isText(senderId) ? senderId : null, senderName, text, picture: parseReminderPicture(picture),
    trustIssue: issue && isText(issue.text) && LEVELS.includes(issue.level) ? {text: issue.text, level: issue.level!} : null}
}

const UNREADABLE = ['undecryptable', 'unsupported']
const beginningOf = (message: Message) => {
  const letters = UNREADABLE.includes(message.kind) ? [] : [...inWords(message)]
  return letters.length > MOST_TEXT ? `${letters.slice(0, MOST_TEXT).join('')}…` : letters.join('')
}

const inOrder = (a: Reminder, b: Reminder) => a.at - b.at
/** Without the pictures that there's no room for, those of the latest reminders first. The words always stay. */
const withRoom = (reminders: readonly Reminder[]): Reminder[] => {
  let kept = reminders.toSorted(inOrder)
  while (sentSize({id: crypto.randomUUID(), revision: Number.MAX_SAFE_INTEGER, reminders: kept}) > MOST_SENT) {
    const at = kept.findLastIndex(({picture}) => picture)
    if (at < 0) break
    kept = kept.with(at, {...kept[at], picture: null})
  }
  return kept
}

/** Reminders about messages of those whom this says yes to, without words. What's saved keeps them, for when that changes. */
const without = remembered((isIgnored: (personId: string) => boolean) => remembered((reminders: readonly Reminder[]): readonly Reminder[] =>
  reminders.map(one => (one.senderId !== null && isIgnored(one.senderId) ? {...one, text: '', picture: null} : one))))

/** The person's reminders, the same on all of their devices (`createSealedList`). */
export const createReminders = (core: ChatCore, pictures: LoadedPictures): ChatApi['reminders'] => {
  const ignored = createIgnored(core)
  const saved = createSealedList(core, {
    type: TYPE, field: 'reminders', parseItem: parseReminder, inOrder,
    locked: 'Enter your recovery key first, in Settings under “Recovery”. Reminders are saved encrypted with it, so that all your devices have them and the server can’t read them.',
  })
  const change = (make: (now: readonly Reminder[]) => Reminder[]) => saved.change(now => withRoom(make(now)))
  return {
    list: () => {
      const [isIgnored, all] = [ignored(), saved.list()]
      return isIgnored && all && without(isIgnored)(all)
    },
    isCopy: saved.isCopy,
    version: saved.version,
    prepare: saved.prepare,
    canRemind: message => message.status === 'sent' && message.eventId !== null && message.kind !== 'deleted',
    set: async (message, at) => {
      const {roomId, senderId, senderName, trustIssue} = message
      const eventId = eventIdOf(message)
      const mayHavePicture = trustIssue?.level !== 'warning' && !isMarked(message)
      const made = mayHavePicture ? await pictures.forReminder(message) : null
      return change(now => {
        const isThis = (reminder: Reminder) => reminder.roomId === roomId && reminder.eventId === eventId
        const before = now.find(isThis)
        const picture = made ?? ((mayHavePicture && before?.picture) || null)
        return [...now.filter(reminder => !isThis(reminder)), {id: before?.id ?? crypto.randomUUID(), roomId, eventId, at, senderId, senderName, text: beginningOf(message), picture, trustIssue}]
      })
    },
    move: (id, at) => change(now => now.map(reminder => (reminder.id === id ? {...reminder, at} : reminder))),
    remove: id => change(now => now.filter(reminder => reminder.id !== id)),
    dropUnreadable: saved.dropUnreadable,
  }
}
