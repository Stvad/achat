const CLOSED_MS = 5000
const LISTED_MS = 5000

/** Nothing else failed. */
export class StillOpen extends Error {
  constructor(readonly databases: readonly string[]) {
    super(`The database ${databases.join(', ')} is still open.`)
  }
}

const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    // It waits while something still has the database open, such as an engine that just ended.
    setTimeout(() => reject(new StillOpen([name])), CLOSED_MS)
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })

/** Safari never answers if the process that has the databases ends just then. */
const listDatabases = (): Promise<IDBDatabaseInfo[]> => new Promise((resolve, reject) => {
  setTimeout(() => reject(new Error('The browser gives no list of its databases.')), LISTED_MS)
  indexedDB.databases().then(resolve, reject)
})

export const deleteDatabases = async (matches: (name: string) => boolean): Promise<void> => {
  const names = (await listDatabases()).flatMap(({name}) => (name && matches(name) ? name : []))
  // Safari's storage fails now and then, and works again a moment later.
  const results = await Promise.allSettled(names.map(name => deleteDatabase(name).catch(error => {
    if (error instanceof StillOpen) throw error
    if (matches(name)) return deleteDatabase(name) // it may have become another login's meanwhile
  })))
  const failures = results.flatMap(result => (result.status === 'rejected' ? [result.reason as Error] : []))
  if (!failures.length) return
  const open = failures.filter(error => error instanceof StillOpen)
  throw open.length === failures.length ? new StillOpen(open.flatMap(({databases}) => databases)) : new Error(failures.map(({message}) => message).join(' '))
}
