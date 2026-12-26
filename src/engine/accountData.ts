import type {Engine} from './engine'

const ANSWER_MS = 10_000

/** What's in the account's data as the homeserver has it now, null for nothing. The engine answers from the
 *  last sync, and after sleep it goes on for a while as if that were recent. Encrypted entries stay encrypted. */
export const accountDataOnServer = async ({rpc}: Engine, {homeserver, userId}: {homeserver: string; userId: string}, type: string): Promise<unknown> => {
  const response = await fetch(new URL(`/_matrix/client/v3/user/${encodeURIComponent(userId)}/account_data/${encodeURIComponent(type)}`, homeserver), {
    headers: {Authorization: `Bearer ${await rpc.session.accessToken()}`},
    signal: AbortSignal.timeout(ANSWER_MS),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`The server answered ${response.status}`)
  return response.json()
}
