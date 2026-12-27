import type {SheetToShow} from './extensionPoints'
import {leadsOn, readRoute} from './route'
import type {Here} from './shortcuts/place'

/** `by` is the action (its id is that of `keyOf`) whose keys opened it, which close it too, and where the person was then. `nth` tells it from the one
 *  before, which the browser says has closed only a moment after it did. `address` is where it was shown. */
export interface Shown extends SheetToShow {
  by: {id: string; here: Here} | null
  nth: number
  address: string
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
    openerFor: (by: Shown['by']) => {
      const nth = ++count
      const open = (sheet: SheetToShow) => set({...sheet, by, nth, address: location.hash})
      return Object.assign(open, {isShown: () => shown?.nth === nth})
    },
    /** The browser tells of a new address a moment later, when an action that went there can have shown something already. */
    arrivedAt: (address: string) => {
      if (shown && shown.address !== address) set(leadsOn(readRoute(shown.address)) ? {...shown, address} : null)
    },
    /** Not one that has taken its place since. */
    closed: (nth: number) => { if (shown?.nth === nth) set(null) },
  }
}
export type Sheets = ReturnType<typeof createSheets>
