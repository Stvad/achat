import type {SheetToShow} from './extensionPoints'
import type {Here} from './shortcuts/place'

/** `by` is the action (`keyOf`) whose keys opened it, which close it too. `nth` tells it from the one before, which the browser says has
 *  closed only a moment after it did. */
export interface Shown extends SheetToShow {
  by: string | null
  /** Where the person was when keys opened it. */
  here: Here | null
  nth: number
}

/** The sheet that an action opened. There's one for all of achat, so that it doesn't matter where the action was reached. */
export const createSheets = () => {
  let shown: Shown | null = null
  let count = 0
  const listeners = new Set<() => void>()
  const set = (next: Shown | null) => {
    shown = next
    listeners.forEach(listener => listener())
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    shown: () => shown,
    /** For one thing that someone does. If it shows another one later, that takes the place of its first. */
    openerFor: (by: string | null, here: Here | null = null) => {
      const nth = ++count
      return (sheet: SheetToShow) => set({...sheet, by, here, nth})
    },
    close: () => { if (shown) set(null) },
    /** Not one that has taken its place since. */
    closed: (nth: number) => { if (shown?.nth === nth) set(null) },
  }
}
export type Sheets = ReturnType<typeof createSheets>
