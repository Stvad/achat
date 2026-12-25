import {ClientEvent, createClient, IndexedDBStore, OAuth2, PendingEventOrdering, SyncState, type MatrixClient} from 'matrix-js-sdk'
import {RecoveryKeyHolder} from './encryption'
import {saveSession, type Session} from './session'

export interface Connection {
  client: MatrixClient
  recoveryKeys: RecoveryKeyHolder
}

const cryptoPrefix = ({userId, deviceId}: Session) => `achat-crypto:${userId}:${deviceId}`

export const connect = async (session: Session): Promise<Connection> => {
  const recoveryKeys = new RecoveryKeyHolder()
  const store = new IndexedDBStore({indexedDB, localStorage, dbName: `achat-sync:${session.userId}:${session.deviceId}`})
  const client = createClient({
    baseUrl: session.homeserverUrl,
    userId: session.userId,
    deviceId: session.deviceId,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    oauthClientId: session.oauthClientId,
    // Refresh tokens are single-use: losing a rotated one signs the device out, so save it at once.
    onTokenRefresh: ({accessToken, refreshToken}) => {
      session = {...session, accessToken, refreshToken: refreshToken ?? session.refreshToken}
      saveSession(session)
    },
    store,
    cryptoCallbacks: recoveryKeys.callbacks,
    timelineSupport: true,
    disableVoip: true,
  })
  await store.startup()
  await client.initRustCrypto({cryptoDatabasePrefix: cryptoPrefix(session)})
  return {client, recoveryKeys}
}

export const startSync = (client: MatrixClient): Promise<void> =>
  client.startClient({lazyLoadMembers: true, initialSyncLimit: 20, pendingEventOrdering: PendingEventOrdering.Detached})

export const whenSynced = (client: MatrixClient): Promise<void> =>
  new Promise(resolve => {
    const usable = (state: SyncState | null) => state === SyncState.Prepared || state === SyncState.Syncing
    if (usable(client.getSyncState())) return resolve()
    const onSync = (state: SyncState) => {
      if (!usable(state)) return
      client.off(ClientEvent.Sync, onSync)
      resolve()
    }
    client.on(ClientEvent.Sync, onSync)
  })

/** Ends the session on the server where possible, then wipes this device's local data. */
export const signOut = async ({client}: Connection, session: Session): Promise<void> => {
  try {
    if (session.oauthClientId) {
      const token = client.getRefreshToken() ?? session.refreshToken
      const oauth = new OAuth2(await client.getAuthMetadata(), {clientId: session.oauthClientId})
      if (token) await oauth.revokeToken(token, 'refresh_token')
      client.stopClient()
    } else await client.logout(true)
  } catch (error) {
    // Offline, or already signed out elsewhere. Local data still has to go.
    console.warn('Server sign-out failed', error)
    client.stopClient()
  }
  await client.clearStores({cryptoDatabasePrefix: cryptoPrefix(session)})
}
