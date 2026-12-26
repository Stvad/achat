import {accountDataOnServer} from '@/engine/accountData'
import type {CoreEvent} from '@/engine/generated/protocol'
import type {ChatApi, Message, Reminder, TrustIssue} from './api'
import {eventIdOf, type ChatCore} from './core'

const TYPE = 'dev.achat.reminders'
/** How long a change waits for the connection and for what other devices changed, for example when a notification has just opened achat. */
const CONNECT_MS = 10_000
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
 * The engine answers with what the last sync brought. So what was saved here counts until that has
 * caught up: a change made to the old list would undo the one before it.
 *
 * For the same reason a change made on another device has to be here first. A phone that has just woken
 * up takes a while to notice that its connection is gone. So before each change the server is asked
 * whether it has the same list, sealed as it is.
 */
export const createReminders = (core: ChatCore): ChatApi['reminders'] => {
  const {account, session} = core.engine.rpc
  /** Undefined while the list can't be read, null when there's none. */
  let known: Saved | null | undefined
  let own: Saved | null = null
  let asked = false
  let reads = 0
  let last: Promise<unknown> = Promise.resolve()

  /** Looks at once and after each event that can have changed it. False if it takes too long. */
  const waitFor = (isSo: () => Promise<boolean>, mayChangeIt: (event: CoreEvent) => boolean) => new Promise<boolean>((resolve, reject) => {
    const end = (settle: () => void) => {
      clearTimeout(limit)
      stop()
      settle()
    }
    const look = () => void isSo().then(so => so && end(() => resolve(true)), (error: Error) => end(() => reject(error)))
    const stop = core.engine.onEvent(event => mayChangeIt(event) && look())
    const limit = setTimeout(() => end(() => resolve(false)), CONNECT_MS)
    look()
  })
  const isLive = () => session.syncStatus().then(({state}) => state === 'live', () => false)
  const isList = (event: CoreEvent) => event.type === 'account_data_changed' && event.event_type === TYPE

  const onServer = async () => inOrder(await accountDataOnServer(core.engine, core, TYPE))
  /** As the server has what this device saved last, which the engine hears of only later. */
  let lastSaved: string | null = null
  const hasNewest = async () => {
    const newest = await onServer()
    return newest === lastSaved || newest === inOrder(await account.data({event_type: TYPE}))
  }

  const fromServer = async (): Promise<Saved | null | undefined> => {
    const {state, content, can_seal} = await account.sealedData({event_type: TYPE})
    if (state === 'sealed') return parseSaved(content)
    // One that isn't encrypted didn't come from achat. The server may have made it up.
    // And none at all can also mean that the engine hasn't heard of them yet.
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
    asked = false // so that the next look tries again
    console.warn('The reminders couldn’t be read', error)
  })

  core.onDispose(core.engine.onEvent(event => {
    if (!asked) return
    if (isList(event)) void refresh()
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
      const offline = 'You’re offline. Try again when achat is connected.'
      if (!(await waitFor(isLive, event => event.type === 'sync_status'))) throw new Error(offline)
      if (await read() !== undefined && !(await waitFor(hasNewest, isList).catch(cause => { throw new Error(offline, {cause}) })))
        throw new Error('achat hasn’t heard yet of what changed on another device. Try again in a moment.')
      const now = await read()
      if (now === undefined) throw new Error('Enter your recovery key first, in Settings under “Recovery”. Reminders are saved encrypted with it, so that all your devices have them and the server can’t read them.')
      const reminders = make(now)
      if (!reminders) return
      const {id, revision} = now ?? {id: crypto.randomUUID(), revision: 0}
      const next: Saved = {id, revision: revision + 1, reminders: reminders.sort((a, b) => a.at - b.at)}
      await account.setSealedData({event_type: TYPE, content: next})
      own = next
      lastSaved = await onServer().catch(() => null)
      await read()
    })
  const change = (make: (now: readonly Reminder[]) => Reminder[]) => save(now => make(now?.reminders ?? NONE))

  return {
    list: () => {
      if (!asked) {
        asked = true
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
      const {state, can_seal} = await account.sealedData({event_type: TYPE})
      if (state !== 'locked' || !can_seal) return
      await account.setData({event_type: TYPE, content: {}}) // which counts as no list
      await read()
    }),
  }
}

const NONE: readonly Reminder[] = []

/** Servers and the engine may give the fields of an object in any order. */
const inOrder = (value: unknown): string => JSON.stringify(value, (_, part: unknown) =>
  (typeof part === 'object' && part !== null && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1))) : part))
