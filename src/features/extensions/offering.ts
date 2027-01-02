import type {Extensions} from '@/app/context'
import type {ChatApi, ExtensionPicture, Following, OwnExtension, RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {isSameName} from '../../../shared/extension'
import {inTime} from './inTime'

type Chat = Pick<ChatApi, 'roomExtensions' | 'extensionPictures'>
type Room = Readonly<{id: string; name: string}>
/** What goes into a conversation. The person has seen this code, or it's on for them already, so it's on for them there. */
export interface Offered {
  name: string
  source: string
  /** Whose message it's from, for telling older versions from newer ones later. */
  from?: OwnExtension['from']
  /** What comes with it, for the person's own one, too. */
  pictures?: readonly ExtensionPicture[]
  /** False if those aren't for the chat. */
  sendsPictures?: boolean
}
interface Before {
  id: string
  /** The message that the chat has it from. */
  eventId: string
  by: string | null
  hash: string
  /** Null for what's only known by its hash. */
  source: string | null
  sentAt?: number
}
/** What a conversation has that matters for offering one there. */
export interface There {
  /** Exactly this one, if it's there already. Then nothing has to be sent. */
  same: {extension: RoomExtension; source: string; version: string} | null
  /** The one that gets a new version. `by` is null for oneself. Null if there's none with this name, or if nobody has said yet which one of `several` is meant. */
  before: Before | null
  /** All with this name, if it's more than one. */
  several: readonly Before[]
  /** How many it has whose code couldn't be read. One of those can have this name too. */
  unread: number
  all: readonly RoomExtension[]
  /** Whether the person may change that. */
  mayChange: boolean
}

const ANSWER_MS = 30_000
/** More than any text of a message has, in bytes. */
const IN_TEXT = 65_536

/** Also for somebody who may not change it. */
export const lookAt = async (chat: Chat, room: Room, {name, source}: Pick<Offered, 'name' | 'source'>): Promise<There> => {
  const {roomExtensions} = chat
  const [all, found] = await inTime((async () => {
    const all = await roomExtensions.current(room.id)
    return [all, await Promise.all(all.map(extension => roomExtensions.look(room.id, extension).then(about => ({extension, ...about}), () => null)))] as const
  })(), ANSWER_MS)
  const readable = found.filter(each => each !== null)
  const sameName = readable.filter(each => isSameName(each.name, name))
  const hash = await hashOf(source)
  /** What's sent in a message's text can get or lose an end on the way. A file can't, and may be large, so it's only known by its hash. */
  const sourceOf = async ({extension, hash: its, size}: (typeof sameName)[number]) => (its === hash ? await roomExtensions.isLost(room.id, extension).catch(() => false) ? null : source : size > IN_TEXT ? null : (await inTime(roomExtensions.load(room.id, extension), ANSWER_MS).catch(() => null))?.source ?? null)
  const codes = await Promise.all(sameName.map(async each => ({extension: each.extension, version: each.version, source: await sourceOf(each)})))
  const same = codes.find((code): code is typeof code & {source: string} => code.source?.trim() === source.trim()) ?? null
  const theirs = same ? [] : sameName.map(({extension: {id, eventId}, writer, writtenBy, hash, sentAt}, i) => ({id, eventId, by: writer.mine ? null : writtenBy, hash, source: codes[i].source, sentAt}))
  return {
    same, before: theirs.length === 1 ? theirs[0] : null, several: theirs.length > 1 ? theirs : [], unread: found.length - readable.length, all,
    mayChange: await inTime(roomExtensions.mayChange(room.id), ANSWER_MS),
  }
}
export const lookIn = async (chat: Chat, room: Room, offered: Pick<Offered, 'name' | 'source'>): Promise<There> => {
  const there = await lookAt(chat, room, offered)
  if (!there.same && !there.mayChange) throw new Error(`You can’t change extensions in “${room.name}”. An admin can allow it for everyone there, on the chat’s page “Extensions”.`)
  return there
}

/** What the chat has isn't what the person was told. */
export class JustChanged extends Error {}

/** Sends it there, unless the chat has it. `there` is what the person was told. It's on for nobody by that. */
export const post = async (chat: Chat, room: Room, {name, source, pictures = [], sendsPictures = true}: Omit<Offered, 'from'>, there: There, following: Following): Promise<RoomExtension & {version: string}> => {
  if (JSON.stringify(await inTime(chat.roomExtensions.current(room.id), ANSWER_MS)) !== JSON.stringify(there.all)) throw new JustChanged('The extensions in this chat just changed, so nothing was sent. Look at what happens now, and try again.')
  const {same} = there
  if (there.several.length && !there.before) throw new Error('Choose first which one this replaces.')
  if (same) return {...same.extension, version: same.version}
  const copies = pictures.length && sendsPictures ? await chat.extensionPictures.copy(pictures, room.id, following) : []
  return chat.roomExtensions.put(room.id, {name, source, ...(copies.length && {pictures: copies})}, there.before?.id, there.all, following)
}
/** And turns it on there for the person. `follow` runs what can take long and be called off. */
export const offer = async (chat: Chat, {own}: Pick<Extensions, 'own'>, room: Room, offered: Offered, there: There, follow: <T>(act: (following: Following) => Promise<T>) => Promise<T> = act => act({})): Promise<void> => {
  const added = await follow(following => post(chat, room, offered, there, following))
  await own.ofRooms.turnOn(room.id, added, there.same?.source ?? offered.source, {from: offered.from, version: added.version, isNext: !there.same, ...(offered.pictures?.length && {pictures: offered.pictures})}) // not the copies, which are the chat's
}
