import type {Extensions} from '@/app/context'
import type {ChatApi, OwnExtension, RoomExtension} from '@/chat/api'
import {FILE_MS, inTime} from './inTime'

type Chat = Pick<ChatApi, 'roomExtensions'>
type Room = Readonly<{id: string; name: string}>
/** What goes into a conversation. The person has seen this code, or it's on for them already, so it's on for them there. */
export interface Offered {
  name: string
  source: string
  /** The one of their own that moves there. It goes, or they'd have it twice. */
  insteadOf: Pick<OwnExtension, 'id' | 'hash'> | null
  /** Whose message it's from, for telling older versions from newer ones later. */
  from?: OwnExtension['from']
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

export const lookIn = async (chat: Chat, room: Room, {name, source}: Pick<Offered, 'name' | 'source'>): Promise<There> => {
  const {roomExtensions} = chat
  const [all, found] = await inTime((async () => {
    const all = await roomExtensions.current(room.id)
    return [all, await Promise.all(all.map(extension => roomExtensions.look(room.id, extension).then(about => ({extension, ...about}), () => null)))] as const
  })(), ANSWER_MS)
  const readable = found.filter(each => each !== null)
  const sameName = readable.filter(each => each.name === name)
  // Only of these, because each can be a large file.
  const codes = await inTime(Promise.all(sameName.map(({extension}) => roomExtensions.load(room.id, extension).then(code => ({extension, source: code.source, version: code.version}), () => null))), FILE_MS)
  const same = codes.find(code => code?.source.trim() === source.trim()) ?? null
  if (!same && !await inTime(roomExtensions.mayChange(room.id), ANSWER_MS)) throw new Error(`You may not change which extensions “${room.name}” has. An admin can allow it for everyone, on the conversation’s page “Extensions”.`)
  const [first] = sameName
  return {same, before: !same && sameName.length === 1 ? {id: first.extension.id, by: first.writer.mine ? null : first.writtenBy} : null, isAnother: !same && sameName.length > 1, unread: found.length - readable.length, all}
}

/** `there` is what the person was told. */
export const offer = async (chat: Chat, {own}: Pick<Extensions, 'own'>, room: Room, {name, source, insteadOf, from}: Offered, there: There): Promise<void> => {
  if (JSON.stringify(await inTime(chat.roomExtensions.current(room.id), ANSWER_MS)) !== JSON.stringify(there.all)) throw new Error('What this conversation has changed meanwhile. Pick it again.')
  const {same} = there
  const added = same ? {...same.extension, version: same.version} : await chat.roomExtensions.put(room.id, {name, source}, there.before?.id, there.all)
  await own.ofRooms.turnOn(room.id, added, same?.source ?? source, {insteadOf: insteadOf ?? undefined, from, version: added.version, isNext: !same})
}
