/**
 * Finds out at the next start which extension achat got stuck in. Nothing can end a loop in the page itself,
 * so a note names whichever has the word: written before its code runs, taken away when it comes back.
 */
const NOTE = 'achat.extensions-running'

/** What the last page was stuck in, if it was. Only once: the note is gone afterwards. */
export const takeStuck = (): string[] => {
  const note = localStorage.getItem(NOTE)
  localStorage.removeItem(NOTE)
  try {
    const keys = JSON.parse(note ?? '[]') as unknown
    return Array.isArray(keys) ? keys.filter(key => typeof key === 'string') : []
  } catch {
    return []
  }
}

export const forgetNote = () => localStorage.removeItem(NOTE)

export const createWatch = () => {
  /** One for each time, because the same extension can be loading twice: switched off and on again meanwhile. */
  const running = new Map<symbol, string>()
  const write = () => (running.size ? localStorage.setItem(NOTE, JSON.stringify([...new Set(running.values())])) : forgetNote())
  const forget = () => {
    running.clear()
    write()
  }
  // Loading takes a while, and a phone can end achat meanwhile. A page that hangs doesn't hear of this.
  const onHidden = () => { if (document.visibilityState === 'hidden') forget() }
  document.addEventListener('visibilitychange', onHidden)
  addEventListener('pagehide', forget)
  return {
    /** Returns what to call when its code came back. Throws if the note can't be written: then its code mustn't run. */
    begin: (key: string): (() => void) => {
      const time = Symbol(key)
      running.set(time, key)
      try {
        write()
      } catch (error) {
        running.delete(time)
        throw error
      }
      return () => {
        if (!running.delete(time)) return
        try {
          write()
        } catch {
          forgetNote() // with what's still loading, which then isn't watched
        }
      }
    },
    dispose: () => {
      forget()
      document.removeEventListener('visibilitychange', onHidden)
      removeEventListener('pagehide', forget)
    },
  }
}
