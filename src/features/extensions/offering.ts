import type {ChatApi, RoomExtension} from '@/chat/api'
import {readClaims} from '../../../shared/extension'

type Chat = Pick<ChatApi, 'roomExtensions'>
type Room = Readonly<{id: string; name: string}>
type Offered = Readonly<{name: string; source: string}>
/** What a conversation has that matters for offering one there. */
export interface There {
  /** The one that gets a new version. `by` is null for oneself. Null if there's none with this name, or if several leave open which one is meant. */
  before: {id: string; by: string | null} | null
  /** Whether it has several with this name. */
  isAnother: boolean
  /** How many it has whose code couldn't be read. One of those can have this name too. */
  unread: number
  all: readonly RoomExtension[]
}

/** The engine sets no limit. */
const ANSWER_MS = 30_000
const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(reject, ANSWER_MS, new Error('The server didn’t answer in time.')) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export const lookIn = (chat: Chat, room: Room, {name, source}: Offered): Promise<There> => inTime((async () => {
  if (!await chat.roomExtensions.mayChange(room.id)) throw new Error(`You may not change which extensions “${room.name}” has.`)
  const all = await chat.roomExtensions.current(room.id)
  const codes = await Promise.all(all.map(async extension => {
    const code = await chat.roomExtensions.load(room.id, extension).catch(() => null)
    return code && {id: extension.id, source: code.source, by: code.writer.mine ? null : code.writtenBy}
  }))
  const sameName = codes.filter(code => code !== null).filter(code => readClaims(code.source).name === name)
  if (sameName.some(code => code.source.trim() === source.trim())) throw new Error(`“${room.name}” has exactly this one already.`)
  const [{id, by} = {id: '', by: null}] = sameName
  return {before: sameName.length === 1 ? {id, by} : null, isAnother: sameName.length > 1, unread: codes.filter(code => code === null).length, all}
})())

/** `there` is what the person was told. */
export const offer = async (chat: Chat, room: Room, offered: Offered, there: There): Promise<void> => {
  if (JSON.stringify(await inTime(chat.roomExtensions.current(room.id))) !== JSON.stringify(there.all)) throw new Error('What this conversation has changed meanwhile. Pick it again.')
  await chat.roomExtensions.put(room.id, offered, there.before?.id, there.all)
}
