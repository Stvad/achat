import type {ChatApi, Reminder} from './api'
import type {ChatCore} from './core'
import {lookUpMessage} from './replies'

const TYPE = 'dev.achat.reminders'
/** More than long enough for a saved list to come back with a sync. */
const RETURN_MS = 60_000
/** How long a change waits for the connection, for example when a notification has just opened achat. */
const CONNECT_MS = 10_000

interface Saved {
  /** One more with every change, on whichever device, to tell which of two lists is newer. */
  revision: number
  /** Soonest first. */
  reminders: readonly Reminder[]
}
const NOTHING: Saved = {revision: 0, reminders: []}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** Another version of achat may have written it. */
export const parseSaved = (content: unknown): Saved => {
  const {revision, reminders} = (content ?? {}) as Partial<Record<keyof Saved, unknown>>
  const parsed = !Array.isArray(reminders) ? [] : (reminders as (Partial<Record<keyof Reminder, unknown>> | null)[]).flatMap(reminder => {
    const {id, roomId, eventId, at} = reminder ?? {}
    return isText(id) && isText(roomId) && isText(eventId) && Number.isSafeInteger(at) ? [{id, roomId, eventId, at: at as number}] : []
  })
  return {revision: Number.isSafeInteger(revision) ? revision as number : 0, reminders: parsed.sort((a, b) => a.at - b.at)}
}

/**
 * One list in the account's data, encrypted with the key that the recovery key unlocks. The server
 * can't read it, and nothing is ever saved without that key.
 *
 * The engine answers with what the last sync brought. So what was saved here counts until that has
 * caught up: a change made to the old list would undo the one before it.
 */
export const createReminders = (core: ChatCore, {isEncrypted}: {isEncrypted: (roomId: string) => boolean}): ChatApi['reminders'] => {
  const {account, session} = core.engine.rpc
  let known: Saved | null = null
  let own: (Saved & {at: number}) | null = null
  let asked = false
  let last: Promise<unknown> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined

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

  const fromServer = async (): Promise<Saved | null> => {
    const {state, content, can_seal} = await account.sealedData({event_type: TYPE})
    if (state === 'sealed') return parseSaved(content)
    // One that isn't encrypted didn't come from achat. The server may have made it up.
    // And none at all can also mean that the engine hasn't heard of them yet.
    return state === 'plain' && can_seal && await isLive() ? NOTHING : null
  }
  const read = async (): Promise<Saved | null> => {
    const synced = await fromServer()
    // After a while it's rather that another device has saved one meanwhile.
    if (own && synced && (synced.revision >= own.revision || Date.now() - own.at >= RETURN_MS)) own = null
    known = synced && (own ?? synced)
    void core.changed()
    return known
  }
  const refresh = () => read().catch(error => {
    asked = false // so that the next look tries again
    console.warn('The reminders couldn’t be read', error)
  })

  core.onDispose(core.engine.onEvent(event => {
    if (!asked) return
    if (event.type === 'account_data_changed' && event.event_type === TYPE) void refresh()
    // Entering the recovery key makes them readable.
    if ((event.type === 'encryption_status' || (event.type === 'sync_status' && event.state === 'live')) && !known) void refresh()
  }))
  core.onDispose(() => clearTimeout(timer))

  /** One after the other, each starting from the one before. */
  const change = (make: (now: readonly Reminder[]) => Reminder[]): Promise<void> => {
    const done = last.then(async () => {
      asked = true
      // Without the newest list, saving would undo what other devices did.
      if (!(await connected())) throw new Error('You’re offline. Try again when achat is connected.')
      const now = await read()
      if (!now) throw new Error('Enter your recovery key first. Reminders are saved encrypted with it, so that all your devices have them and the server can’t read them.')
      const next = {revision: now.revision + 1, reminders: make(now.reminders).sort((a, b) => a.at - b.at)}
      await account.setSealedData({event_type: TYPE, content: next})
      own = {...next, at: Date.now()}
      clearTimeout(timer)
      timer = setTimeout(() => void refresh(), RETURN_MS)
      await read()
    })
    last = done.catch(() => {})
    return done
  }

  return {
    list: () => {
      if (!asked) {
        asked = true
        void refresh()
      }
      return known?.reminders ?? null
    },
    canRemind: message => message.status === 'sent' && message.eventId !== null,
    set: ({roomId, eventId}, at) => change(now => {
      const isThis = (reminder: Reminder) => reminder.roomId === roomId && reminder.eventId === eventId
      const id = now.find(isThis)?.id ?? crypto.randomUUID()
      return [...now.filter(reminder => !isThis(reminder)), {id, roomId, eventId, at}]
    }),
    remove: id => change(now => now.filter(reminder => reminder.id !== id)),
    message: async ({roomId, eventId}) => {
      const found = await lookUpMessage(core, roomId, eventId)
      // Where nothing is encrypted, saying so would mean nothing.
      return {id: eventId, ...found, trustIssue: isEncrypted(roomId) ? found.trustIssue : null}
    },
  }
}
