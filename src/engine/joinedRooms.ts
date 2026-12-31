import type {Engine} from './engine'

/** The rooms that this account is in, also those that syncing hasn't brought yet: the engine only says what it has heard. Can hang. */
export const askForJoinedRooms = async ({rpc: {account, session}}: Pick<Engine, 'rpc'>, {userId, deviceId}: {userId: string; deviceId: string}): Promise<readonly string[]> => {
  // `homeserverInfo` has the server's address too, but asks the server first.
  const login = (await session.listAccounts()).find(({user_id, device_id}) => user_id === userId && device_id === deviceId)
  await account.data({event_type: 'm.direct'}) // renews the token if it has run out
  const response = await fetch(new URL('/_matrix/client/v3/joined_rooms', login?.homeserver), {headers: {Authorization: `Bearer ${await session.accessToken()}`}})
  const {joined_rooms: ids} = Object(response.ok ? await response.json() : null) as {joined_rooms?: unknown}
  if (!Array.isArray(ids)) throw new Error('The server doesn’t say which rooms this account is in')
  return ids.filter(id => typeof id === 'string')
}
