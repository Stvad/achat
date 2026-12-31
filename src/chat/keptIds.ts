/** What's kept under a key in `localStorage`, as far as it's ids. Null if there's nothing. */
export const readIds = (key: string): string[] | null => {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : null
  } catch {
    return null
  }
}

/** A few ids that this person's device keeps, for when achat is closed before something with them is done. Each `kind` is a prefix in
 *  `localStorage`, before the user. Read anew each time, so that nothing writes back what signing out has deleted. */
export const createKeptIds = (kind: string, userId: string) => {
  const key = `${kind} ${userId}`
  const all = () => readIds(key) ?? []
  const write = (ids: readonly string[]) => {
    try {
      if (ids.length) localStorage.setItem(key, JSON.stringify(ids))
      else localStorage.removeItem(key)
    } catch (error) {
      console.warn(`Not noted: ${kind}`, error)
    }
  }
  return {all, add: (id: string) => write([...new Set([...all(), id])]), remove: (ids: readonly string[]) => write(all().filter(id => !ids.includes(id)))}
}

export const forgetKeptIds = (kind: string) => async (): Promise<void> => Object.keys(localStorage).filter(key => key.startsWith(`${kind} `)).forEach(key => localStorage.removeItem(key))
