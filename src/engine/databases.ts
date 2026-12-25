const deleteDatabase = (name: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    // Another tab still has it open. It's deleted when that closes.
    request.onblocked = () => resolve()
  })

export const deleteDatabases = async (matches: (name: string) => boolean): Promise<void> => {
  const names = (await indexedDB.databases()).flatMap(({name}) => (name && matches(name) ? name : []))
  await Promise.all(names.map(deleteDatabase))
}
