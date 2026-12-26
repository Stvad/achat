const CLOSED_MS = 5000

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    // It waits while something still has the database open, such as an engine that just ended.
    setTimeout(() => reject(new Error(`The database ${name} is still open.`)), CLOSED_MS)
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })

export const deleteDatabases = async (matches: (name: string) => boolean): Promise<void> => {
  const names = (await indexedDB.databases()).flatMap(({name}) => (name && matches(name) ? name : []))
  await Promise.all(names.map(deleteDatabase))
}
