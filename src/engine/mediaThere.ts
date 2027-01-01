import type {Borrow} from './deliveries'

const ANSWER_MS = 20_000

/** Asks the server whether it still has a file, without fetching it. The engine can't: it answers from what it has kept. Synapse counts this as a use,
 *  and deletes first what nobody has used for long. Null if it can't be found out. */
export const isMediaThere = async (address: string, borrow: Borrow, send: typeof fetch): Promise<boolean | null> => {
  try {
    const login = await borrow()
    if (login.why !== undefined) return null
    const ask = (method: 'HEAD' | 'GET') => send(`${login.homeserver}/_matrix/client/v1/media/download/${address.slice('mxc://'.length)}?timeout_ms=0`,
      {method, headers: {Authorization: `Bearer ${login.token}`}, signal: AbortSignal.timeout(ANSWER_MS)})
    const {ok, status} = await ask('HEAD')
    if (ok) return true
    if (status !== 404) return null
    // Only Matrix's own word counts: a hotel's network says 404, too.
    const {errcode} = await (await ask('GET')).json() as {errcode?: unknown}
    return errcode === 'M_NOT_FOUND' ? false : null
  } catch {
    return null
  }
}
