import type {ChatApi, Message, Reminder, TrustIssue} from './api'
import {eventIdOf, type ChatCore} from './core'

const TYPE = 'dev.achat.reminders'
/** How long a change waits for the connection, for example when a notification has just opened achat. */
const CONNECT_MS = 10_000
const ANSWER_MS = 15_000
/** Enough to know it again. All of them have to fit into one 64 KB event. */
const MOST_TEXT = 140

interface Saved {
  /** Random, and stays the same. */
  id: string
  /** One more with every change, on whichever device, to tell which of two lists is newer. */
  revision: number
  /** Soonest first. */
  reminders: readonly Reminder[]
}

/** For reading: the engine can wait for minutes, as after sleep, and every later change waits for this one. Not for
 *  saving, because nobody could say then whether it worked. */
const inTime = <T,>(answer: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const limit = setTimeout(() => reject(new Error('The server doesn’t answer. Try again in a moment.')), ANSWER_MS)
  answer.finally(() => clearTimeout(limit)).then(resolve, reject)
})

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const LEVELS: readonly unknown[] = ['warning', 'note', 'sign'] satisfies TrustIssue['level'][]

const parseReminder = (value: unknown): Reminder | null => {
  const {id, roomId, eventId, at, senderName, text, trustIssue} = (value ?? {}) as Partial<Record<keyof Reminder, unknown>>
  if (!isText(id) || !isText(roomId) || !isText(eventId) || !Number.isSafeInteger(at) || !isText(senderName) || typeof text !== 'string') return null
  const issue = trustIssue as Partial<TrustIssue> | null | undefined
  return {id, roomId, eventId, at: at as number, senderName, text,
    trustIssue: issue && isText(issue.text) && LEVELS.includes(issue.level) ? {text: issue.text, level: issue.level!} : null}
}

/** Another version of achat may have written it. */
export const parseSaved = (content: unknown): Saved | null => {
  const {id, revision, reminders} = (content ?? {}) as Partial<Record<keyof Saved, unknown>>
  if (!isText(id) || !Number.isSafeInteger(revision) || !Array.isArray(reminders)) return null
  return {id, revision: revision as number, reminders: reminders.flatMap(reminder => parseReminder(reminder) ?? []).sort((a, b) => a.at - b.at)}
}

const UNREADABLE = ['undecryptable', 'unsupported']
const beginningOf = ({kind, caption, body}: Message) => {
  const letters = UNREADABLE.includes(kind) ? [] : [...(caption ?? body)]
  return letters.length > MOST_TEXT ? `${letters.slice(0, MOST_TEXT).join('')}…` : letters.join('')
}

/**
 * One list in the account's data, encrypted with the key that the recovery key unlocks. The server
 * can't read it, and nothing is ever saved without that key.
 *
 * The engine asks the server each time, so a change starts from what another device saved last. An
 * answer can be on its way for a while. So what was saved here counts until one has that or something
 * later: a change made to the old list would undo the one before it.
 */
export const createReminders = (core: ChatCore): ChatApi['reminders'] => {
  const {account, session} = core.engine.rpc
  /** Undefined while the list can't be read, null when there's none. */
  let known: Saved | null | undefined
  let own: Saved | null = null
  let asked = false
  let failed = false
  let reads = 0
  let last: Promise<unknown> = Promise.resolve()

  const isLive = async () => (await session.syncStatus()).state === 'live'
  const connected = () => new Promise<boolean>(resolve => {
    const end = (live: boolean) => {
      clearTimeout(limit)
      stop()
      resolve(live)
    }
    const stop = core.engine.onEvent(event => event.type === 'sync_status' && event.state === 'live' && end(true))
    const limit = setTimeout(() => end(false), CONNECT_MS)
    void isLive().then(live => live && end(true), () => {})
  })

  const fromServer = async (): Promise<Saved | null | undefined> => {
    const {state, content, can_seal} = await inTime(account.sealedData({event_type: TYPE}))
    if (state === 'sealed') return parseSaved(content)
    // One that isn't encrypted didn't come from achat. The server may have made it up.
    // And none at all counts only with a connection that works.
    return state === 'plain' && can_seal && await isLive() ? null : undefined
  }
  const read = async (): Promise<Saved | null | undefined> => {
    const mine = ++reads
    const synced = await fromServer()
    if (own && synced && synced.revision >= own.revision) own = null
    const now = synced === undefined ? undefined : own ?? synced
    // An earlier look can take longer.
    if (mine === reads) {
      known = now
      void core.changed()
    }
    return now
  }
  const refresh = () => read().catch(error => {
    failed = true
    console.warn('The reminders couldn’t be read', error)
  })

  core.onDispose(core.engine.onEvent(event => {
    if (!asked) return
    if (event.type === 'account_data_changed' && event.event_type === TYPE) void refresh()
    // Entering the recovery key makes them readable.
    if ((event.type === 'encryption_status' || (event.type === 'sync_status' && event.state === 'live')) && known === undefined) void refresh()
  }))

  /** One after the other, each starting from the one before. */
  const inTurn = (act: () => Promise<void>): Promise<void> => {
    const done = last.then(act)
    last = done.catch(() => {})
    return done
  }
  /** Null changes nothing. */
  const save = (make: (now: Saved | null) => Reminder[] | null): Promise<void> =>
    inTurn(async () => {
      asked = true
      if (!(await connected())) throw new Error('You’re offline. Try again when achat is connected.')
      const now = await read()
      if (now === undefined) throw new Error('Enter your recovery key first, in Settings under “Recovery”. Reminders are saved encrypted with it, so that all your devices have them and the server can’t read them.')
      const reminders = make(now)
      if (!reminders) return
      const {id, revision} = now ?? {id: crypto.randomUUID(), revision: 0}
      const next: Saved = {id, revision: revision + 1, reminders: reminders.sort((a, b) => a.at - b.at)}
      await account.setSealedData({event_type: TYPE, content: next})
      own = known = next
      void core.changed()
      void refresh()
    })
  const change = (make: (now: readonly Reminder[]) => Reminder[]) => save(now => make(now?.reminders ?? NONE))

  return {
    list: () => {
      if (!asked || failed) {
        asked = true
        failed = false
        void refresh()
      }
      return known === undefined ? null : known?.reminders ?? NONE
    },
    version: () => (known ? {id: known.id, revision: known.revision} : null),
    prepare: () => save(now => (now ? null : [])),
    canRemind: message => message.status === 'sent' && message.eventId !== null && message.kind !== 'deleted',
    set: (message, at) => {
      const {roomId, senderName, trustIssue} = message
      const eventId = eventIdOf(message)
      return change(now => {
        const isThis = (reminder: Reminder) => reminder.roomId === roomId && reminder.eventId === eventId
        const id = now.find(isThis)?.id ?? crypto.randomUUID()
        return [...now.filter(reminder => !isThis(reminder)), {id, roomId, eventId, at, senderName, text: beginningOf(message), trustIssue}]
      })
    },
    move: (id, at) => change(now => now.map(reminder => (reminder.id === id ? {...reminder, at} : reminder))),
    remove: id => change(now => now.filter(reminder => reminder.id !== id)),
    dropUnreadable: () => inTurn(async () => {
      const {state, can_seal} = await inTime(account.sealedData({event_type: TYPE}))
      if (state !== 'locked' || !can_seal) return
      await account.setData({event_type: TYPE, content: {}}) // which counts as no list
      await read()
    }),
  }
}

const NONE: readonly Reminder[] = []
