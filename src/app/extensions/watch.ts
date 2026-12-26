/**
 * Finds out at the next start that achat got stuck while extensions were new to it. Nothing can stop a
 * loop that never ends in the page itself. So a note names them until achat has gone on for a while, or
 * was put away, which a page that hangs can't notice.
 */
const NOTE = 'achat.extensions-starting'
const FINE_AFTER_MS = 5000

/** What the last page was stuck with, if it was. Only once: the note is gone afterwards. */
export const takeStuck = (): string[] => {
  const note = localStorage.getItem(NOTE)
  localStorage.removeItem(NOTE)
  return note?.split('\n') ?? []
}

export const createWatch = () => {
  const starting = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const fine = () => {
    clearTimeout(timer)
    if (!starting.size) return
    starting.clear()
    localStorage.removeItem(NOTE)
  }
  const onHidden = () => { if (document.visibilityState === 'hidden') fine() }
  document.addEventListener('visibilitychange', onHidden)
  addEventListener('pagehide', fine)
  return {
    /** Call before its code runs. Throws if the note can't be written: then it mustn't run. */
    begin: (key: string) => {
      starting.add(key)
      localStorage.setItem(NOTE, [...starting].join('\n'))
      clearTimeout(timer)
      timer = setTimeout(fine, FINE_AFTER_MS)
    },
    end: () => {
      fine()
      document.removeEventListener('visibilitychange', onHidden)
      removeEventListener('pagehide', fine)
    },
  }
}
