import type {ChatApi, OwnExtension} from './api'
import type {ChatCore} from './core'
import {hashOf} from './hash'
import {createSealedList} from './sealedList'

const LIST = 'dev.achat.extensions'
/** One for each, because an event may have 64 KB. The server sees these names. */
const codeAt = (at: string) => `dev.achat.extension.${at}`
/** Encrypting makes it a third longer. */
const MOST_BYTES = 45_000

/** Throws if it wouldn't fit. To be asked first, because the account hears of it only later. */
export const checkLength = (content: string | readonly OwnExtension[]): void => {
  const length = new TextEncoder().encode(JSON.stringify({content})).length
  if (length > MOST_BYTES) throw new Error(typeof content !== 'string' ? 'You have too many extensions to save another one.' : `This is too long to save: ${Math.ceil(length / 1000)} KB, and ${MOST_BYTES / 1000} KB is the most.`)
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const parseCarried = (value: unknown): OwnExtension['carried'] | undefined => {
  if (value === null) return null
  const {roomId, id, eventId} = (value ?? {}) as Record<string, unknown>
  return isText(roomId) && isText(id) && isText(eventId) ? {roomId, id, eventId} : undefined
}
const parseOffs = (value: unknown): OwnExtension['offs'] | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const all = Object.entries(value).map(([device, counts]): [string, [number, number]] | null => {
    const [times, takenBack] = (Array.isArray(counts) ? counts : []) as unknown[]
    return isCount(times) && isCount(takenBack) && takenBack <= times ? [device, [times, takenBack]] : null
  })
  return all.includes(null) ? undefined : Object.fromEntries(all as [string, [number, number]][])
}
/** Only to be shown, so what makes no sense is left out, and the extension stays. */
const parseFrom = (value: unknown): OwnExtension['from'] => {
  const {id, name, isChanged, isSure, sentAt} = (value ?? {}) as Record<string, unknown>
  return isText(id) && typeof name === 'string' && typeof isChanged === 'boolean' && typeof isSure === 'boolean' ? {id, name, isChanged, isSure, ...(isCount(sentAt) && {sentAt})} : null
}
/** What makes no sense is left out, and then new versions ask. */
const parseTakes = (value: unknown): Pick<OwnExtension, 'takes'> => {
  const {people, version, came} = (value ?? {}) as Record<string, unknown>
  if (!Array.isArray(people) || !people.length || !people.every(isText) || !isText(version)) return {}
  return {takes: {people, version, ...(isText(came) && {came})}}
}
const parseItem = (value: unknown): OwnExtension | null => {
  const {id, carried: about, name, from, hash, at, rooms, removed, changes, offs: switchedOff, takes, asks: askedAgain} = (value ?? {}) as Partial<Record<keyof OwnExtension, unknown>>
  if (!isText(id) || typeof name !== 'string' || typeof hash !== 'string' || typeof at !== 'string' || typeof removed !== 'boolean' || !isCount(changes)) return null
  // Which rooms it was for decides what it may reach, so one that says something else doesn't run everywhere instead.
  if (rooms !== null && !(Array.isArray(rooms) && rooms.every(isText))) return null
  const carried = parseCarried(about)
  if (carried === undefined) return null // or one of a room could run as the person's own
  const offs = parseOffs(switchedOff)
  const asks = askedAgain === undefined ? {} : parseOffs(askedAgain)
  return offs === undefined ? null : {
    id, carried, name, from: parseFrom(from), hash, at, rooms, removed, changes, offs,
    ...(carried && asks && parseTakes(takes)), ...(asks && Object.keys(asks).length > 0 && {asks}),
  }
}

/** In the account's data, encrypted like reminders. The server can neither read nor make them, so what is in the list
 *  was agreed to by this person, on one of their devices. */
export const createOwnExtensions = (core: ChatCore): ChatApi['ownExtensions'] => {
  const {account} = core.engine.rpc
  const saved = createSealedList<OwnExtension>(core, {
    type: LIST, field: 'extensions', parseItem, inOrder: (a, b) => (a.id < b.id ? -1 : 1), merges: true,
    locked: 'Enter your recovery key first, in Settings under “Recovery”.',
  })
  return {
    list: saved.whole,
    update: saved.update,
    load: async ({at, hash}) => {
      const {state, content} = await account.sealedData({event_type: codeAt(at)})
      const source = state === 'sealed' && (content as {source?: unknown} | null)?.source
      if (!isText(source) || await hashOf(source) !== hash) throw new Error('Its code hasn’t arrived on this device yet.')
      return source
    },
    save: async (at, source) => {
      checkLength(source)
      await account.setSealedData({event_type: codeAt(at), content: {source}})
    },
    forget: async at => void await account.setData({event_type: codeAt(at), content: {}}), // Matrix can't delete it
    dropUnreadable: saved.dropUnreadable,
  }
}
