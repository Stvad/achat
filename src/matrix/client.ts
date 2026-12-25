import {ClientEvent, createClient, IndexedDBStore, OAuth2, PendingEventOrdering, SyncState, type MatrixClient} from 'matrix-js-sdk'
import {RecoveryKeyHolder} from './encryption'
import {saveSession, type Session} from './session'

export interface Connection {
  client: MatrixClient
  recoveryKeys: RecoveryKeyHolder
  /** The session this client is really using, so signing out erases the right one. */
  session: Session
}

const cryptoPrefix = ({userId, deviceId}: Session) => `achat-crypto:${userId}:${deviceId}`

export const connect = async (session: Session): Promise<Connection> => {
  const recoveryKeys = new RecoveryKeyHolder()
  const store = new IndexedDBStore({
    indexedDB, localStorage, dbName: `achat-sync:${session.userId}:${session.deviceId}`,
    workerFactory: () => new Worker(new URL('./sync.worker.ts', import.meta.url), {type: 'module'}),
  })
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
    // Leave `timelineSupport` off. After a gap in syncing it keeps the older messages in a
    // separate timeline, and the chat layer only reads the live one.
    disableVoip: true,
  })
  await store.startup()
  await client.initRustCrypto({cryptoDatabasePrefix: cryptoPrefix(session)})
  return {client, recoveryKeys, session}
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

export const wipe = ({client, session}: Connection): Promise<void> => {
  client.stopClient()
  return client.clearStores({cryptoDatabasePrefix: cryptoPrefix(session)})
}

/** Ends the session on the server where possible, then wipes this device's local data. */
export const signOut = async (connection: Connection): Promise<void> => {
  const {client, session} = connection
  try {
    if (session.oauthClientId) {
      const token = client.getRefreshToken()
      const oauth = new OAuth2(await client.getAuthMetadata(), {clientId: session.oauthClientId})
      if (token) await oauth.revokeToken(token, 'refresh_token')
    } else await client.logout(true)
  } catch (error) {
    // Offline, or already signed out elsewhere. Local data still has to go.
    console.warn('Server sign-out failed', error)
  }
  await wipe(connection)
}
