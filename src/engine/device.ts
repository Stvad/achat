import {deleteDatabases} from './databases'
import type {Engine} from './engine'
import {forgetPendingOAuth} from './oauth'
import {eraseOldVersion} from './oldVersion'

/** Every database of the engine starts with this (see STORE_ID in worker.ts). */
const PREFIX = 'achat'

/** Ends the engine and deletes every login, message and key on this device. */
export const wipe = async (engine: Engine): Promise<void> => {
  await engine.stop()
  forgetPendingOAuth()
  await eraseOldVersion()
  await deleteDatabases(name => name.startsWith(PREFIX))
}

/** Ends the session on the server where possible, then wipes this device's local data. */
export const signOut = async (engine: Engine): Promise<void> => {
  await engine.rpc.session.logout().catch(error => console.warn('Signing out on the server failed', error))
  await wipe(engine)
}
