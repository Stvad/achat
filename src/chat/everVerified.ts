/** Ids of the people whom this device has seen as verified, so that after a restart it still knows whom to look at
 *  before anything is sent. Whether they're verified is up to the engine. */
export interface EverVerified {
  readonly size: number
  has(personId: string): boolean
  add(personId: string): void
  delete(personId: string): void
}

const KEY = 'achat.ever-verified'

/** For signing out. */
export const forgetEverVerified = async (): Promise<void> => localStorage.removeItem(KEY)

const read = (userId: string): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {userId?: unknown; ids?: unknown} | null
    if (saved?.userId === userId && Array.isArray(saved.ids)) return new Set(saved.ids.filter(id => typeof id === 'string'))
  } catch { /* as if there were none */ }
  return new Set()
}

export const createEverVerified = (userId: string): EverVerified => {
  const ids = read(userId)
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({userId, ids: [...ids]}))
    } catch (error) {
      console.warn('Who has been verified isn’t saved', error)
    }
  }
  return {
    get size() { return ids.size },
    has: id => ids.has(id),
    add: id => {
      if (ids.has(id)) return
      ids.add(id)
      save()
    },
    delete: id => void (ids.delete(id) && save()),
  }
}
