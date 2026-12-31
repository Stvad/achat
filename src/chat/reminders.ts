import type {ChatApi, Message, Reminder, TrustIssue} from './api'
import {eventIdOf, type ChatCore} from './core'
import {inTime} from './people'
import {createLoadedPictures, parseReminderPicture} from './reminderPictures'
import {createSealedList} from './sealedList'
import {sentSize} from './sentSize'
import {inWords} from './words'

const TYPE = 'dev.achat.reminders'
/** Enough to know it again. All of them have to fit into one 64 KB event. */
const MOST_TEXT = 140
/** Of what's sent, with room for what an event has besides. */
const MOST_SENT = 60_000
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const IGNORED_MS = 10_000
const LEVELS: readonly unknown[] = ['warning', 'note', 'sign'] satisfies TrustIssue['level'][]

const parseReminder = (value: unknown): Reminder | null => {
  const {id, roomId, eventId, at, senderId, senderName, text, preview, trustIssue} = (value ?? {}) as Partial<Record<keyof Reminder, unknown>>
  if (!isText(id) || !isText(roomId) || !isText(eventId) || !Number.isSafeInteger(at) || !isText(senderName) || typeof text !== 'string') return null
  const issue = trustIssue as Partial<TrustIssue> | null | undefined
  return {id, roomId, eventId, at: at as number, senderId: isText(senderId) ? senderId : null, senderName, text, preview: parseReminderPicture(preview),
    trustIssue: issue && isText(issue.text) && LEVELS.includes(issue.level) ? {text: issue.text, level: issue.level!} : null}
}

const UNREADABLE = ['undecryptable', 'unsupported']
const beginningOf = (message: Message) => {
  const letters = UNREADABLE.includes(message.kind) ? [] : [...inWords(message)]
  return letters.length > MOST_TEXT ? `${letters.slice(0, MOST_TEXT).join('')}…` : letters.join('')
}

/** Without the pictures that there's no room for, those of the latest reminders first. The words always stay. */
const withRoom = (reminders: readonly Reminder[]): Reminder[] => {
  const sizeOf = (some: readonly Reminder[]) => sentSize({id: crypto.randomUUID(), revision: Number.MAX_SAFE_INTEGER, reminders: some})
  let kept = reminders.toSorted((a, b) => a.at - b.at)
  while (sizeOf(kept) > MOST_SENT) {
    const at = kept.findLastIndex(({preview}) => preview)
    if (at < 0) break
    kept = kept.with(at, {...kept[at], preview: null})
  }
  return kept
}

/** The person's reminders, the same on all of their devices (`createSealedList`). */
export const createReminders = (core: ChatCore, pictures = createLoadedPictures()): ChatApi['reminders'] => {
  /** Null until it's known. If that can't be found out, it's as if there were nobody. */
  let ignored: ReadonlySet<string> | null = null
  let asked: Promise<void> | undefined
  const ask = async () => {
    ignored = new Set(await inTime(core.engine.rpc.account.ignoredUsers(), [...ignored ?? []], IGNORED_MS))
    void core.changed()
  }
  const knowIgnored = () => (asked ??= ask())
  core.onDispose(core.engine.onEvent(event => { if (asked && event.type === 'account_data_changed' && event.event_type === 'm.ignored_user_list') asked = ask() }))
  let last: {from: readonly Reminder[]; without: ReadonlySet<string>; shown: readonly Reminder[]} | undefined
  /** Of someone who's ignored by now, only that there's one. What's saved keeps the words, for when that changes. */
  const shownOf = (from: readonly Reminder[], without: ReadonlySet<string>): readonly Reminder[] => {
    if (last?.from !== from || last.without !== without) last = {from, without, shown: from.map(one => (one.senderId !== null && without.has(one.senderId) ? {...one, text: '', preview: null} : one))}
    return last.shown
  }
  const saved = createSealedList(core, {
    type: TYPE, field: 'reminders', parseItem: parseReminder, inOrder: (a, b) => a.at - b.at,
    locked: 'Enter your recovery key first, in Settings under “Recovery”. Reminders are saved encrypted with it, so that all your devices have them and the server can’t read them.',
  })
  /** So that what was changed is in the list at once. */
  const knowing = async (act: () => Promise<void>): Promise<void> => {
    await knowIgnored()
    return act()
  }
  const change = (make: (now: readonly Reminder[]) => Reminder[]) => knowing(() => saved.change(now => withRoom(make(now))))
  return {
    list: () => {
      void knowIgnored()
      const all = saved.list()
      return ignored && all && shownOf(all, ignored)
    },
    version: saved.version,
    prepare: () => knowing(saved.prepare),
    canRemind: message => message.status === 'sent' && message.eventId !== null && message.kind !== 'deleted',
    set: async (message, at) => {
      const {roomId, senderId, senderName, trustIssue} = message
      const eventId = eventIdOf(message)
      const preview = trustIssue?.level === 'warning' ? null : await pictures.forReminder(message)
      return change(now => {
        const isThis = (reminder: Reminder) => reminder.roomId === roomId && reminder.eventId === eventId
        const id = now.find(isThis)?.id ?? crypto.randomUUID()
        return [...now.filter(reminder => !isThis(reminder)), {id, roomId, eventId, at, senderId, senderName, text: beginningOf(message), preview, trustIssue}]
      })
    },
    move: (id, at) => change(now => now.map(reminder => (reminder.id === id ? {...reminder, at} : reminder))),
    remove: id => change(now => now.filter(reminder => reminder.id !== id)),
    dropUnreadable: () => knowing(saved.dropUnreadable),
  }
}
