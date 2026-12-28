import {EngineError} from '@/engine/engine'
import {nobodyAt, serverOf} from './words'

/** Whether a Matrix server says that nobody has this id. Synapse calls that `M_UNKNOWN`. */
export const isNobody = (error: unknown): boolean =>
  error instanceof EngineError && error.status === 404 && ['M_NOT_FOUND', 'M_UNKNOWN'].includes(error.errcode ?? '')

/** Synapse's own answer when the server of somebody else gives none. One without a code comes from before it. */
const isTheirServerSilent = ({status, errcode}: EngineError) => (status === 502 || status === 504) && errcode !== null

const words = (error: EngineError, people: readonly string[]): string => {
  const only = people.length === 1 ? people[0] : null
  if (error.isUnreachable) return 'There’s no connection to the server.'
  if (only && isNobody(error)) return nobodyAt(only)
  if (people.length && isTheirServerSilent(error)) return only ? `The server ${serverOf(only)} doesn’t answer, so ${only} couldn’t be invited. Check the spelling, or try again later.`
    : 'The server of somebody you chose doesn’t answer, so they couldn’t be invited. Check the spelling, leave them out, or try again later.'
  if (people.length && error.status === 403) return `The server doesn’t let you invite ${only ?? 'somebody you chose'}.`
  return only ? `${only} couldn’t be invited. Try again in a moment.` : 'The group couldn’t be made. Try again in a moment.'
}

/** Says why these people couldn't be invited in words for whoever tried, instead of the engine's. */
export const inviting = <T>(people: readonly string[], work: Promise<T>): Promise<T> =>
  work.catch((error: unknown) => { throw error instanceof EngineError ? new Error(words(error, people), {cause: error}) : error })
