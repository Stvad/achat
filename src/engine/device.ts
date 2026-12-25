import type {Engine} from './engine'

/** Every local database of this app starts with this (see STORE_ID in worker.ts). */
const PREFIX = 'achat'

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    // Another tab still has it open. It's deleted when that closes.
    request.onblocked = () => resolve()
  })

/** Ends the engine and deletes every message and key it kept on this device. */
export const wipe = async (engine: Engine): Promise<void> => {
  await engine.stop()
  const names = (await indexedDB.databases()).flatMap(({name}) => (name?.startsWith(PREFIX) ? name : []))
  await Promise.all(names.map(deleteDatabase))
}

/** Ends the session on the server where possible, then wipes this device's local data. */
export const signOut = async (engine: Engine): Promise<void> => {
  await engine.rpc.session.logout().catch(error => console.warn('Signing out on the server failed', error))
  await wipe(engine)
}
