import type {Extensions} from '@/app/context'
import type {ChatApi, ExtensionPicture, Following, OwnExtension, RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {inTime} from './inTime'

type Chat = Pick<ChatApi, 'roomExtensions' | 'extensionPictures'>
type Room = Readonly<{id: string; name: string}>
/** What goes into a conversation. The person has seen this code, or it's on for them already, so it's on for them there. */
export interface Offered {
  name: string
  source: string
  /** The one of their own that moves there. It goes, or they'd have it twice. */
  insteadOf: Pick<OwnExtension, 'id' | 'hash'> | null
  /** Whose message it's from, for telling older versions from newer ones later. */
  from?: OwnExtension['from']
  /** What goes along with it. */
  pictures?: readonly ExtensionPicture[]
}
/** What a conversation has that matters for offering one there. */
export interface There {
  /** Exactly this one, if it's there already. Then nothing has to be sent. */
  same: {extension: RoomExtension; source: string; version: string} | null
  /** The one that gets a new version. `by` is null for oneself. Null if there's none with this name, or if several leave open which one is meant. */
  before: {id: string; by: string | null} | null
  /** Whether it has several with this name. */
  isAnother: boolean
  /** How many it has whose code couldn't be read. One of those can have this name too. */
  unread: number
  all: readonly RoomExtension[]
}

const ANSWER_MS = 30_000
/** More than any text of a message has, in bytes. */
const IN_TEXT = 65_536

export const lookIn = async (chat: Chat, room: Room, {name, source}: Pick<Offered, 'name' | 'source'>): Promise<There> => {
  const {roomExtensions} = chat
  const [all, found] = await inTime((async () => {
    const all = await roomExtensions.current(room.id)
    return [all, await Promise.all(all.map(extension => roomExtensions.look(room.id, extension).then(about => ({extension, ...about}), () => null)))] as const
  })(), ANSWER_MS)
  const readable = found.filter(each => each !== null)
  const sameName = readable.filter(each => each.name === name)
  const hash = await hashOf(source)
  /** What's sent in a message's text can get or lose an end on the way. A file can't, and may be large, so it's only known by its hash. */
  const sourceOf = async ({extension, hash: its, size}: (typeof sameName)[number]) => (its === hash ? await roomExtensions.isLost(room.id, extension).catch(() => false) ? null : source : size > IN_TEXT ? null : (await inTime(roomExtensions.load(room.id, extension), ANSWER_MS).catch(() => null))?.source ?? null)
  const codes = await Promise.all(sameName.map(async each => ({extension: each.extension, version: each.version, source: await sourceOf(each)})))
  const same = codes.find((code): code is typeof code & {source: string} => code.source?.trim() === source.trim()) ?? null
  if (!same && !await inTime(roomExtensions.mayChange(room.id), ANSWER_MS)) throw new Error(`You can’t change extensions in “${room.name}”. An admin can allow it for everyone there, on the chat’s page “Extensions”.`)
  const [first] = sameName
  return {same, before: !same && sameName.length === 1 ? {id: first.extension.id, by: first.writer.mine ? null : first.writtenBy} : null, isAnother: !same && sameName.length > 1, unread: found.length - readable.length, all}
}

/** `there` is what the person was told. `follow` runs what can take long and be called off. */
export const offer = async (chat: Chat, {own}: Pick<Extensions, 'own'>, room: Room, {name, source, insteadOf, from, pictures = []}: Offered, there: There, follow: <T>(act: (following: Following) => Promise<T>) => Promise<T> = act => act({})): Promise<void> => {
  if (JSON.stringify(await inTime(chat.roomExtensions.current(room.id), ANSWER_MS)) !== JSON.stringify(there.all)) throw new Error('The extensions in this chat just changed. Choose the chat again.')
  const {same} = there
  const added = same ? {...same.extension, version: same.version} : await follow(async following => {
    const copies = pictures.length ? await chat.extensionPictures.copy(pictures, room.id, following) : []
    return chat.roomExtensions.put(room.id, {name, source, ...(copies.length && {pictures: copies})}, there.before?.id, there.all, following)
  })
  await own.ofRooms.turnOn(room.id, added, same?.source ?? source, {insteadOf: insteadOf ?? undefined, from, version: added.version, isNext: !same})
}
