import {deleteDatabases} from './databases'
import type {Engine} from './engine'
import {forgetPendingOAuth} from './oauth'
import {eraseOldVersion} from './oldVersion'
import {deleteSearchIndex} from './searchIndex'

/** Every database of the engine starts with this (see STORE_ID in worker.ts). */
const PREFIX = 'achat'

/** Ends the engine and deletes every login, message and key on this device. Rejects if some may be left. */
export const wipe = async (engine: Engine): Promise<void> => {
  await engine.stop()
  forgetPendingOAuth()
  // Each on its own, so that none can keep another from being deleted.
  const results = await Promise.allSettled([deleteDatabases(name => name.startsWith(PREFIX)), deleteSearchIndex(), eraseOldVersion()])
  const failure = results.find(result => result.status === 'rejected')
  if (failure) throw failure.reason
}

/** Whether signing out may delete the only copy of some keys. */
export const losesKeys = async ({rpc}: Engine): Promise<boolean> => {
  try {
    const {encryption, backup_uploaded: uploaded, has_encrypted_rooms: encrypted} = await rpc.encryption.signOutSafety()
    return encrypted && !(uploaded && encryption.recovery === 'enabled')
  } catch {
    return true
  }
}

/** Ends every session on the server where possible, then wipes this device's local data. */
export const signOut = async (engine: Engine): Promise<void> => {
  const {session} = engine.rpc
  const failed = (error: unknown) => console.warn('Signing out on the server failed', error)
  await session.logout().catch(failed)
  // Signing in again as someone else leaves the earlier account behind.
  for (const {account_id} of await session.listAccounts().catch(() => [])) await session.removeAccount({account_id}).catch(failed)
  await wipe(engine)
}
