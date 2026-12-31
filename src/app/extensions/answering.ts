import type {Arrival} from '@/chat/api'
import {PREFIX} from './code'
import {ExtensionError, type SendAnswer} from './shapes'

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
    const recent = Object.fromEntries(Object.entries(read()).map(([id, times]) => [id, times.filter(time => Math.abs(now - time) < PER_MS)] as const).filter(([, times]) => times.length))
    const here = recent[roomId] ?? []
    if (here.length >= MOST) throw new ExtensionError(`Extensions answer at most ${MOST} times an hour in a conversation.`)
    localStorage.setItem(place, JSON.stringify({...recent, [roomId]: [...here, now]}))
  }
}

/** What an extension gets to answer one message with: once, soon, and only while it may. `answersAs` gives its name then. */
export const answerOnce = ({roomId, trustIssue}: Pick<Arrival, 'roomId' | 'trustIssue'>, send: SendAnswer, {answersAs, tell}: {answersAs: (roomId: string) => string | null; tell: (problem: string) => void}) => {
  const heard = Date.now()
  let isDone = false
  const nameNow = () => {
    const name = answersAs(roomId)
    if (name === null) throw new ExtensionError('This extension may not answer by itself in this conversation, on this device.')
    if (Date.now() - heard > SOON_MS) throw new ExtensionError('It’s too late to answer this message.')
    return name
  }
  const answer = async (text: unknown): Promise<void> => {
    if (typeof text !== 'string') throw new ExtensionError('An answer is text.')
    if (answersAs(roomId) === null) tell('It wanted to answer a message by itself, and may not do that here.')
    const by = nameNow()
    if (isDone) throw new ExtensionError('An extension can answer each message once.')
    isDone = true
    try {
      await send(text, by, () => void nameNow())
    } catch (error) {
      if (trustIssue) tell('A message wasn’t answered, because this device can’t be sure who wrote it.')
      throw error
    }
  }
  return (text: unknown) => answer(text).catch((error: unknown) => {
    console.warn('An extension’s answer wasn’t sent', error) // most of them don't look at that themselves
    throw error
  })
}
