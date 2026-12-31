const answer = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
interface Identity { Other?: {master_key?: {keys?: Record<string, string>}} }

/** The key of somebody else's identity, as the engine has it on this device. The engine itself tells nobody. Only reads. Null if it has none, or
 *  another login's store beside it has a different one. */
export const identityKeyOf = async (userId: string): Promise<string | null> => {
  const names = (await indexedDB.databases()).flatMap(({name}) => (name?.startsWith('achat') && name.endsWith('::matrix-sdk-crypto') ? [name] : []))
  const found = await Promise.all(names.map(async name => {
    const opening = indexedDB.open(name)
    opening.onupgradeneeded = () => opening.transaction!.abort() // it was deleted since it was listed
    const database = await answer(opening)
    database.onversionchange = () => database.close() // or signing out couldn't delete it
    try {
      const row = await answer(database.transaction('identities', 'readonly').objectStore('identities').get(userId) as IDBRequest<string | undefined>)
      const text = row && new TextDecoder().decode(Uint8Array.from(atob(row.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0)))
      return Object.values((JSON.parse(text || '{}') as Identity).Other?.master_key?.keys ?? {})
    } finally {
      database.close()
    }
  }))
  const keys = new Set(found.flat())
  return keys.size === 1 ? [...keys][0] : null
}
