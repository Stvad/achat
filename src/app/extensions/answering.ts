import type {Arrival} from '@/chat/api'
import {PREFIX} from './code'
import {ExtensionError} from './shapes'

/** Of all extensions together, in one conversation. */
const MOST = 10
const PER_MS = 60 * 60_000
/** Later, nobody would take it for an answer. */
const SOON_MS = 60_000

/** Counts what extensions answer by themselves on this device, also over a start of achat. */
export const createAnswerLimit = (userId: string) => {
  const place = `${PREFIX}answers ${userId}`
  const read = (): Record<string, number[]> => {
    try {
      return JSON.parse(localStorage.getItem(place) ?? '{}') as Record<string, number[]> // only achat writes there
    } catch {
      return {}
    }
  }
  /** Counts one more. Throws if that's too many, or can't be counted. */
  return (roomId: string) => {
    const now = Date.now()
    const recent = Object.fromEntries(Object.entries(read()).map(([id, times]) => [id, times.filter(time => time > now - PER_MS && time <= now)] as const).filter(([, times]) => times.length))
    const here = recent[roomId] ?? []
    if (here.length >= MOST) throw new ExtensionError(`Extensions answer at most ${MOST} times an hour in a conversation.`)
    localStorage.setItem(place, JSON.stringify({...recent, [roomId]: [...here, now]}))
  }
}

export type Send = (text: string, by: string) => Promise<void>
/** What an extension gets to answer one message with: once, soon, and only while it may. `mayAnswer` gives its name then. */
export const answerOnce = ({roomId}: Pick<Arrival, 'roomId'>, send: Send, {mayAnswer, tell}: {mayAnswer: (roomId: string) => string | null; tell: (problem: string) => void}) => {
  const heard = Date.now()
  let isDone = false
  return async (text: unknown): Promise<void> => {
    if (typeof text !== 'string') throw new ExtensionError('An answer is text.')
    const by = mayAnswer(roomId)
    if (by === null) {
      tell('It wanted to answer a message by itself, and may not do that here.')
      throw new ExtensionError('This extension may not answer by itself in this conversation, on this device.')
    }
    if (isDone) throw new ExtensionError('An extension can answer each message once.')
    if (Date.now() - heard > SOON_MS) throw new ExtensionError('It’s too late to answer this message.')
    isDone = true
    await send(text, by)
  }
}
