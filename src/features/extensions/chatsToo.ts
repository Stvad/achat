import type {Extensions} from '@/app/context'
import type {ChatApi, Following} from '@/chat/api'
import {isSameCode, isSameName} from '../../../shared/extension'
import {inTime, SOON_MS} from './inTime'
import {lookAt, post, type Offered, type There} from './offering'
import * as texts from './texts'

type Chat = Pick<ChatApi, 'roomExtensions' | 'extensionPictures' | 'room'>
type Own = Extensions['own']
/** What a chat has got from the person. */
export type Posted = Parameters<Own['putInAll']>[0]['posted'][number]

/** What a chat is to a new version of an extension that it has. `mine`: it has exactly the version that the person has now. `other`: it has another one. `twice`: nobody
 *  can say which one of several is meant. `closed`: they may not change it. `unknown`: that couldn't be found out. */
export type ChatToo = {roomId: string} & ({is: 'mine'; there: There} | {is: 'same' | 'twice' | 'closed'; there: There} | {is: 'other'; there: There; by: string | null; isAgreed: boolean} | {is: 'unknown'})

/** Ids of the chats that have one with this name, of those that were opened. Also where nobody can say what one is called. */
export const openedWith = async ({roomExtensions}: Pick<ChatApi, 'roomExtensions'>, own: Own, name: string): Promise<readonly string[]> => {
  const all = await Promise.all([...own.ofRooms.opened()].flatMap(([roomId, carried]) => carried.map(async extension => {
    const about = await inTime(roomExtensions.look(roomId, extension), SOON_MS).catch(() => null)
    const theirs = about ? undefined : own.whole().find(({id}) => id === own.ofRooms.idOf(roomId, extension))
    const itsName = about ? about.name : (theirs && own.nameOf(theirs)) || name
    return isSameName(itsName, name) ? [roomId] : []
  })))
  return [...new Set(all.flat())]
}
/** Of the version that they have now: its code, where that's on this device, and its hash. */
export interface Mine {
  hash: string
  source: string | null
}
const isMine = ({hash, source}: {hash: string; source: string | null}, mine: Mine) => hash === mine.hash || (source !== null && mine.source !== null && isSameCode(source, mine.source))

const WORTH_WAITING_MS = 10_000
export const lookInChat = async (chat: Chat, own: Own, roomId: string, offered: Pick<Offered, 'name' | 'source'>, mine: Mine): Promise<ChatToo | null> => {
  const there = await inTime(lookAt(chat, {id: roomId, name: ''}, offered), WORTH_WAITING_MS).catch((why: unknown) => {
    console.warn('What a chat has of an extension couldn’t be found out', why)
    return null
  })
  if (!there) return {roomId, is: 'unknown'}
  const {same, before, several, unread, mayChange} = there
  if (same) return {roomId, is: 'same', there}
  if (!before && !several.length) return unread ? {roomId, is: 'unknown'} : null // or it's gone
  // Where theirs isn't on, nothing changes for them.
  if (!mayChange) return own.placesOf(offered.name).some(({carried, isOn, rooms}) => isOn && (carried ? carried.roomId === roomId : rooms?.includes(roomId) ?? true)) ? {roomId, is: 'closed', there} : null
  if (!before) return {roomId, is: 'twice', there}
  if (isMine(before, mine)) return {roomId, is: 'mine', there}
  const decision = own.whole().find(({id}) => id === own.ofRooms.idOf(roomId, before))
  return {roomId, is: 'other', there, by: before.by, isAgreed: decision?.carried?.eventId === before.eventId && decision.hash === before.hash}
}
export const lookInChats = async (chat: Chat, own: Own, offered: Pick<Offered, 'name' | 'source'>, mine: Mine): Promise<readonly ChatToo[]> => {
  const theirs = own.placesOf(offered.name).flatMap(({carried}) => (carried ? [carried.roomId] : []))
  const all = [...new Set([...theirs, ...await openedWith(chat, own, offered.name)])].filter(roomId => chat.room(roomId))
  return (await Promise.all(all.map(roomId => lookInChat(chat, own, roomId, offered, mine)))).filter(each => each !== null)
}

/** The chat has another version than the one that they were told of, so theirs may not take its place unseen. */
export class Meanwhile extends Error {
  constructor() { super(texts.gotAnotherMeanwhile) }
}
/** To a chat that they've chosen. What it has is asked again right before: a try that failed may have got there all the same, and then nothing is sent. Null if it has the
 *  same, apart from blank space at its ends. */
export const sendTo = async (chat: Chat, {roomId, there: {before: shown}}: {roomId: string; there: There}, offered: Omit<Offered, 'from'>, following: Following): Promise<Posted | null> => {
  const room = {id: roomId, name: chat.room(roomId)?.name ?? ''}
  const now = await lookAt(chat, room, offered)
  if (!now.same && !now.before && now.unread) throw new Error(texts.cannotFindOut)
  if (!now.same && (!now.before || now.before.eventId !== shown?.eventId)) throw new Meanwhile()
  const {version, ...extension} = await post(chat, room, offered, now, following)
  return now.same && now.same.source !== offered.source ? null : {roomId, extension, version}
}
