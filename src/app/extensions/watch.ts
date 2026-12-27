/**
 * Finds out at the next start which extension achat got stuck in. Nothing can end a loop in the page itself,
 * so a note names whichever has the word: written before its code runs, taken away when it comes back.
 */
const NOTE = 'achat.extensions-running'
/** There while extensions run on the screen. A page that hangs, however late, or is ended by force can't take it away. */
const OPEN = 'achat.extensions-open'

interface Note {
  /** Whose code had the word. */
  running: string[]
  /** Those that had only just started, and may have hung in something they began. Only if none had the word. */
  started: string[]
}

/** What the last page was stuck in, if it was. Only once: the note is gone afterwards. */
export const takeStuck = (): string[] => {
  const note = localStorage.getItem(NOTE)
  localStorage.removeItem(NOTE)
  try {
    const {running, started} = JSON.parse(note ?? '{}') as Partial<Note>
    return running?.length ? running : started ?? []
  } catch {
    return []
  }
}

export const forgetNote = () => localStorage.removeItem(NOTE)

/** Whether the last page with extensions didn't end by itself, and nothing says which one it was stuck in. Only once.
 *  To be asked before `takeStuck`. */
export const takeBadEnding = (): boolean => {
  const wasOpen = localStorage.getItem(OPEN) !== null
  localStorage.removeItem(OPEN)
  return wasOpen && localStorage.getItem(NOTE) === null
}

export const createWatch = () => {
  /** One for each time, because the same extension can be loading twice: switched off and on again meanwhile. */
  const running = new Map<symbol, {key: string; as: keyof Note}>()
  const note = () => {
    const those = (which: keyof Note) => [...new Set([...running.values()].flatMap(({key, as}) => (as === which ? [key] : [])))]
    return running.size ? JSON.stringify({running: those('running'), started: those('started')} satisfies Note) : null
  }
  let written: string | null = null
  const write = () => {
    const next = note()
    if (next === written) return
    if (next === null) forgetNote()
    else localStorage.setItem(NOTE, next)
    written = next
  }
  /** Not at once, because an extension can be asked hundreds of times in a row, for each message on the screen. */
  let willClear = false
  const clearSoon = () => {
    if (willClear) return
    willClear = true
    queueMicrotask(() => {
      willClear = false
      try {
        write()
      } catch {
        forgetNote() // with what's still loading, which then isn't watched
        written = null
      }
    })
  }
  const forget = () => {
    running.clear()
    forgetNote()
    written = null
  }
  // Loading takes a while, and a phone can end achat meanwhile. A page that hangs doesn't hear of this.
  let hasRun = false
  const noteOpen = () => {
    try {
      if (hasRun) localStorage.setItem(OPEN, '1')
    } catch (error) {
      console.warn('Whether achat ends well can’t be noted', error) // so the next start won't ask
    }
  }
  const onLeft = () => {
    forget()
    localStorage.removeItem(OPEN)
  }
  const onVisibility = () => { if (document.visibilityState === 'hidden') onLeft(); else noteOpen() }
  document.addEventListener('visibilitychange', onVisibility)
  addEventListener('pagehide', onLeft)
  return {
    /** Returns what to call when its code came back. Throws if the note can't be written: then its code mustn't run. */
    begin: (key: string, as: keyof Note = 'running'): (() => void) => {
      const time = Symbol(key)
      if (!hasRun) {
        hasRun = true
        noteOpen()
      }
      running.set(time, {key, as})
      try {
        write()
      } catch (error) {
        running.delete(time)
        throw error
      }
      return () => { if (running.delete(time)) clearSoon() }
    },
    dispose: () => {
      onLeft()
      document.removeEventListener('visibilitychange', onVisibility)
      removeEventListener('pagehide', onLeft)
    },
  }
}
