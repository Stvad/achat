import type {Engine} from './engine'

const ANSWER_MS = 30_000
const UNCLEAR = 'The server didn’t say which chats you have. Try again in a moment.'

/** The rooms that this account is in, also those that syncing hasn't brought yet. Asked of the server itself, because the engine only says what it has heard. */
export const askForJoinedRooms = async ({rpc}: Pick<Engine, 'rpc'>): Promise<readonly string[]> => {
  const {homeserver} = await rpc.session.homeserverInfo()
  await rpc.account.data({event_type: 'm.direct'}) // renews the token if it has run out
  const token = await rpc.session.accessToken()
  const answer: unknown = await fetch(new URL('/_matrix/client/v3/joined_rooms', homeserver), {headers: {Authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(ANSWER_MS)})
    .then(response => (response.ok ? response.json() : null)).catch((cause: unknown) => { throw new Error(UNCLEAR, {cause}) })
  const {joined_rooms: ids} = Object(answer) as {joined_rooms?: unknown}
  if (!Array.isArray(ids)) throw new Error(UNCLEAR)
  return ids.filter(id => typeof id === 'string')
}
