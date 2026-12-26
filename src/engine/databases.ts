const CLOSED_MS = 5000

class StillOpen extends Error {}

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    // It waits while something still has the database open, such as an engine that just ended.
    setTimeout(() => reject(new StillOpen(`The database ${name} is still open.`)), CLOSED_MS)
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })

export const deleteDatabases = async (matches: (name: string) => boolean): Promise<void> => {
  const names = (await indexedDB.databases()).flatMap(({name}) => (name && matches(name) ? name : []))
  // Safari's storage fails now and then, and works again a moment later.
  await Promise.all(names.map(name => deleteDatabase(name).catch(error => {
    if (error instanceof StillOpen) throw error
    if (matches(name)) return deleteDatabase(name) // it may have become another login's meanwhile
  })))
}
