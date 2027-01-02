import type {CameVersion, ChatApi, OwnExtension} from './api'
import {addressOf, createCodeFiles, fitsInEvent, parseCodeFile} from './codeFiles'
import type {ChatCore} from './core'
import {parsePictures, withPictures} from './extensionPictures'
import {hashOf} from './hash'
import {fieldsOf} from './raw'
import {askSealed, saveSealed} from './sealed'
import {createSealedList} from './sealedList'
import {checkSize} from '../../shared/codeFile'

const LIST = 'dev.achat.extensions'
const LOCKED = 'Enter your recovery key first, in Settings under “Recovery”.'
/** One for each, because an event may have 64 KB. The server sees these names. */
const codeAt = (at: string) => `dev.achat.extension.${at}`
/** Throws if it couldn't be saved. To be asked first, because the account hears of it only later. */
export const checkLength = (content: string | readonly OwnExtension[]): void => {
  if (typeof content === 'string') checkSize(content)
  else if (!fitsInEvent({content})) throw new Error('You have too many extensions to save another one.')
}
/** Whether code is kept as a file. Files can get lost, so of a long one that a room carries, the account has a copy of its own. */
export const isLong = (source: string): boolean => !fitsInEvent({source})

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
const parseCounts = (value: unknown): Readonly<Record<string, number>> | undefined =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every(isCount) ? value as Record<string, number> : undefined)
const isCame = (value: unknown): value is CameVersion => {
  const {version, hash, eventId, nth, told, by, name} = (value ?? {}) as Record<string, unknown>
  return isText(version) && isCount(nth) && [eventId, hash, by, name].every(each => typeof each === 'string') && (told === true || (told === undefined && [eventId, hash, by].every(isText)))
}
/** What's only about one of a room. What makes no sense in `takes` is left out, and then new versions ask. Undefined if it isn't known how
 *  often they had to, or what came: it could run without anybody hearing of it. */
const parseOfRoom = ({version, takes, asks: askedAgain = {}, came = [], kept}: Partial<Record<keyof OwnExtension, unknown>>): Pick<OwnExtension, 'version' | 'takes' | 'asks' | 'came' | 'kept'> | undefined => {
  const asks = parseCounts(askedAgain)
  if (!asks || !Array.isArray(came) || !came.every(isCame)) return undefined
  const {people, ...counts} = (takes ?? {}) as Record<string, unknown>
  const [offs, asked] = [parseCounts(counts.offs), parseCounts(counts.asks)]
  const isWhole = Array.isArray(people) && people.length > 0 && people.every(isText) && offs && asked
  return {...(isText(version) && {version}), ...(isWhole && {takes: {people, offs, asks: asked}}), ...(Object.keys(asks).length > 0 && {asks}), ...(came.length > 0 && {came}), ...(isText(kept) && {kept})}
}
const parseItem = (value: unknown): OwnExtension | null => {
  const {id, carried: about, name, from, hash, at, rooms, removed, changes, offs: switchedOff} = (value ?? {}) as Partial<Record<keyof OwnExtension, unknown>>
  if (!isText(id) || typeof name !== 'string' || typeof hash !== 'string' || typeof at !== 'string' || typeof removed !== 'boolean' || !isCount(changes)) return null
  // Which rooms it was for decides what it may reach, so one that says something else doesn't run everywhere instead.
  if (rooms !== null && !(Array.isArray(rooms) && rooms.every(isText))) return null
  const carried = parseCarried(about)
  if (carried === undefined) return null // or one of a room could run as the person's own
  const offs = parseOffs(switchedOff)
  const ofRoom = carried ? parseOfRoom(value as object) : {}
  return offs === undefined || ofRoom === undefined ? null : {id, carried, name, from: parseFrom(from), hash, at, rooms, removed, changes, offs, ...ofRoom}
}

/** In the account's data, encrypted like reminders. The server can neither read nor make them, so what is in the list
 *  was agreed to by this person, on one of their devices. */
export const createOwnExtensions = (core: ChatCore): ChatApi['ownExtensions'] => {
  const {account} = core.engine.rpc
  const saved = createSealedList<OwnExtension>(core, {
    type: LIST, field: 'extensions', parseItem, inOrder: (a, b) => (a.id < b.id ? -1 : 1), merges: true,
    locked: LOCKED,
  })
  const files = createCodeFiles(core.engine)
  /** What the entry has: the code, or the file that it's in. Null if it's about other code, or none. */
  const entry = async ({at, hash}: Pick<OwnExtension, 'at' | 'hash'>) => {
    const {state, content, can_seal} = await askSealed(account, codeAt(at))
    if (state === 'locked' || !can_seal) throw new Error(LOCKED) // it may be there
    const {source, file, pictures: shown} = fieldsOf(state === 'sealed' ? content : null)
    const pictures = parsePictures(shown)
    if (isText(source)) return await hashOf(source) === hash ? {source, pictures} : null
    const kept = parseCodeFile(file)
    return kept?.hash === hash ? {file: kept, pictures} : null
  }
  return {
    list: saved.whole,
    update: saved.update,
    load: async (from, following) => {
      const kept = await entry(from)
      if (!kept) throw new Error('This device doesn’t have its code yet.')
      return kept.file ? files.load(kept.file, following) : kept.source
    },
    isKept: async from => {
      const kept = await entry(from)
      // Not knowing isn't a no, or each start without a good connection would upload it again.
      return !!kept && (!kept.file || await core.engine.hasMedia(addressOf(kept.file)) !== false)
    },
    pictures: async from => (await entry(from))?.pictures ?? null,
    save: async (at, source, following, pictures) => {
      checkLength(source)
      const place = codeAt(at)
      let asked = await askSealed(account, place)
      const shown = pictures ?? parsePictures(fieldsOf(asked.state === 'sealed' ? asked.content : null).pictures)
      if (!isLong(source)) return saveSealed(account, place, withPictures({source}, shown), asked, LOCKED)
      if (!asked.can_seal) throw new Error(LOCKED) // before minutes of uploading
      const file = await files.keep(source, true, following)
      asked = await askSealed(account, place)
      await saveSealed(account, place, withPictures({file}, shown), asked, LOCKED)
    },
    forget: async at => void await account.setData({event_type: codeAt(at), content: {}}), // Matrix can't delete it
    dropUnreadable: saved.dropUnreadable,
  }
}
