import type {Extensions} from '@/app/context'
import type {ChatApi, OwnExtension, RoomExtension} from '@/chat/api'
import {readClaims} from '../../../shared/extension'

type Chat = Pick<ChatApi, 'roomExtensions'>
type Room = Readonly<{id: string; name: string}>
/** What goes into a conversation. */
export interface Offered {
  name: string
  source: string
  /** Whether it's on for the person themselves there. They've seen this code, or it's on for them already. */
  isOn: boolean
  /** The one of their own that moves there. It goes, or they'd have it twice. */
  insteadOf: Pick<OwnExtension, 'id' | 'hash'> | null
  /** Whose message it's from, for telling older versions from newer ones later. */
  from?: OwnExtension['from']
}
/** What a conversation has that matters for offering one there. */
export interface There {
  /** Exactly this one, if it's there already. Then nothing has to be sent. */
  same: {extension: RoomExtension; source: string} | null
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

export const lookIn = (chat: Chat, room: Room, {name, source}: Pick<Offered, 'name' | 'source'>): Promise<There> => inTime((async () => {
  const all = await chat.roomExtensions.current(room.id)
  const codes = await Promise.all(all.map(async extension => {
    const code = await chat.roomExtensions.load(room.id, extension).catch(() => null)
    return code && {extension, source: code.source, by: code.writer.mine ? null : code.writtenBy}
  }))
  const readable = codes.filter(code => code !== null)
  const same = readable.find(code => code.source.trim() === source.trim()) ?? null
  if (!same && !await chat.roomExtensions.mayChange(room.id)) throw new Error(`You may not change which extensions “${room.name}” has.`)
  const sameName = readable.filter(code => readClaims(code.source).name === name)
  const [first] = sameName
  return {same, before: !same && sameName.length === 1 ? {id: first.extension.id, by: first.by} : null, isAnother: !same && sameName.length > 1, unread: codes.length - readable.length, all}
})())

/** `there` is what the person was told. */
export const offer = async (chat: Chat, {own}: Pick<Extensions, 'own'>, room: Room, {name, source, isOn, insteadOf, from}: Offered, there: There): Promise<void> => {
  if (JSON.stringify(await inTime(chat.roomExtensions.current(room.id))) !== JSON.stringify(there.all)) throw new Error('What this conversation has changed meanwhile. Pick it again.')
  const extension = there.same?.extension ?? await chat.roomExtensions.put(room.id, {name, source}, there.before?.id, there.all)
  if (isOn) return own.ofRooms.turnOn(room.id, extension, there.same?.source ?? source, {insteadOf: insteadOf ?? undefined, from})
  own.ofRooms.turnOff(room.id, extension) // or it would ask about what they have off
  if (insteadOf) own.remove(insteadOf.id)
}
