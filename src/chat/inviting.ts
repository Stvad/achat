import {EngineError} from '@/engine/engine'
import {serverOf} from './address'
import {nobodyAt} from './words'

/** Whether somebody's own server says that nobody has this id. Synapse's codes: `M_UNKNOWN` for its own people, and there
 *  `M_NOT_FOUND` is somebody without a name. For those of other servers it's the other way round: `M_UNKNOWN` can come from
 *  a proxy whose server is down. */
export const isNobody = (error: unknown, personId: string, me: string): boolean =>
  error instanceof EngineError && error.status === 404 && error.errcode === (serverOf(personId) === serverOf(me) ? 'M_UNKNOWN' : 'M_NOT_FOUND')

const NO_ANSWER = 'No answer came from the server. Check your connection, or try again later.'
export const whyUnsure = (error: unknown, personId: string): string => (error instanceof EngineError && error.isUnreachable ? NO_ANSWER
  : `The server ${serverOf(personId)} doesn’t say whether ${personId} exists. Check the spelling before you try it.`)

/** Synapse's own answer when the server of somebody else gives none. One without a code comes from before it. */
const isTheirServerSilent = ({status, errcode}: EngineError) => (status === 502 || status === 504) && errcode !== null

const whyNot = (error: EngineError, personId: string, me: string): string => {
  if (isNobody(error, personId, me)) return nobodyAt(personId)
  const [server, failed] = [`The server ${serverOf(personId)}`, `${personId} couldn’t be invited`]
  if (error.status === 404) return `${server} doesn’t know ${personId}, so they couldn’t be invited. Check the spelling, or try again later.`
  if (isTheirServerSilent(error)) return `${server} doesn’t answer, so ${failed}. Check the spelling, or try again later.`
  if (error.errcode === 'M_UNSUPPORTED_ROOM_VERSION') return `${server} is too old for this chat, so ${failed}.`
  if (error.errcode === 'M_BAD_STATE') return `${personId} is banned here. Allow them back first.`
  return error.status === 403 ? `The server doesn’t let you invite ${personId}.` : `${failed}. Try again in a moment.`
}
const whyNoGroup = (error: EngineError, people: readonly string[], me: string): string => {
  if (people.length === 1) return whyNot(error, people[0], me)
  return people.length && isTheirServerSilent(error) ? 'The server of somebody you chose doesn’t answer, so they couldn’t be invited. Check the spelling, leave them out, or try again later.'
    : 'The group couldn’t be made. Try again in a moment.'
}

/** Says why these people couldn't be invited in words for whoever tried, instead of the engine's. */
export const inviting = <T>(people: readonly string[], me: string, work: Promise<T>): Promise<T> =>
  work.catch((error: unknown) => { throw error instanceof EngineError ? new Error(error.isUnreachable ? NO_ANSWER : whyNoGroup(error, people, me), {cause: error}) : error })
