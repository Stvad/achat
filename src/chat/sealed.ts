import {type Engine, EngineError} from '@/engine/engine'
import {within} from './until'

type Account = Pick<Engine['rpc']['account'], 'sealedData' | 'setSealedData'>
type Answer = Awaited<ReturnType<Account['sealedData']>>
const ANSWER_MS = 15_000

/** The engine has a key, and couldn't read it just now. */
export class UnreadKey extends Error {
  constructor(cause: unknown) {
    super('What’s encrypted in your account couldn’t be read just now. Try again in a moment. If that doesn’t help, enter your recovery key in Settings under “Recovery”.', {cause})
  }
}
/** Trouble with a request has the same code, and is explained. */
const named = (error: unknown) => error instanceof EngineError && error.code === 'unavailable' && !error.isExplained ? new UnreadKey(error) : error

/** Asks the server, and rejects if it doesn't answer, or if the engine can't read its key. */
export const askSealed = (account: Account, type: string): Promise<Answer> =>
  within(ANSWER_MS, account.sealedData({event_type: type}), 'The server doesn’t answer. Try again in a moment.').catch((error: unknown) => { throw named(error) })

/** The one way to save something encrypted in the account's data. What can't be encrypted waits: `locked` says what's missing. `asked` is the answer from right
 *  before this, because what an earlier one said can be different by now. If the engine finds that there's no key, that's said the same way. */
export const saveSealed = async (account: Account, type: string, content: object, asked: Pick<Answer, 'can_seal'>, locked: string): Promise<void> => {
  if (!asked.can_seal) throw new Error(locked)
  try {
    await account.setSealedData({event_type: type, content: content as never})
  } catch (error) {
    throw error instanceof EngineError && error.code === 'document_locked' ? new Error(locked) : named(error)
  }
}
