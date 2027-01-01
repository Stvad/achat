import type {SheetToShow} from './extensionPoints'
import {hrefNow, leadsOn, readRoute} from './route'
import type {Here} from './shortcuts/place'

/** `by` is the action (its id is that of `keyOf`) whose keys opened it, which close it too, and where the person was then. `nth` tells it from the one
 *  before, which the browser says has closed only a moment after it did. `address` is where it was shown. */
export interface Shown extends SheetToShow {
  by: {id: string; here: Here} | null
  nth: number
  address: string
}

/** What an action wanted to show or to do, when the person was at something else by then. `by` is the same for all that it wanted
 *  that time, `action` also when it's done again with keys, and `what` tells one thing it wanted from another. */
export interface Missed {
  by: symbol
  action: string | null
  what: string
  words: string
  offer?: {button: string; see: () => void}
}

/** What an action opened, and why one failed. There's one for all of achat, so that it doesn't matter where the action was reached,
 *  or whether that's still there. */
export const createSheets = () => {
  let shown: Shown | null = null
  let count = 0
  let missed: Missed & {nth: number} | null = null
  /** The last one, once it was seen or its time was over. */
  let over: Missed | null = null
  const isSame = (one: Missed | null, other: Missed) => one?.by === other.by && one.what === other.what
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach(listener => listener())
  const dismiss = () => {
    if (!missed) return
    over = missed
    missed = null
    tell()
  }
  const failures = new Set<(error: unknown) => void>()
  const set = (next: Shown | null) => {
    shown = next
    tell()
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    shown: () => shown,
    missed: () => missed,
    /** Only the last one is kept. An action that goes on wanting the same isn't heard again, even if a sheet has something else in it by then. */
    miss: (what: Missed) => {
      if (isSame(over, what)) return
      missed = {...what, nth: missed && isSame(missed, what) ? missed.nth : ++count}
      tell()
    },
    /** It was seen, or its time is over. */
    dismiss,
    /** The same action has shown the same by now. */
    cameAnyway: ({action, what}: Pick<Missed, 'action' | 'what'>) => { if (action !== null && missed?.action === action && missed.what === what) dismiss() },
    /** For one thing that someone does. If it shows another one later, that takes the place of its first. */
    openerFor: (by: Shown['by']) => {
      const nth = ++count
      const open = (sheet: SheetToShow) => set({...sheet, by, nth, address: hrefNow()})
      return Object.assign(open, {isShown: () => shown?.nth === nth})
    },
    /** The browser tells of a new address a moment later, when an action that went there can have shown something already. */
    movedTo: (address: string) => {
      if (!shown || shown.address === address) return
      const [before, now] = [shown.address, address].map(readRoute)
      set(leadsOn(before) && now.roomId === before.roomId ? {...shown, address} : null)
    },
    /** Says why to whoever is there. */
    failed: (error: unknown) => failures.forEach(tell => tell(error)),
    onFailed: (tell: (error: unknown) => void) => {
      failures.add(tell)
      return () => void failures.delete(tell)
    },
    /** Not one that has taken its place since. */
    closed: (nth: number) => { if (shown?.nth === nth) set(null) },
  }
}
export type Sheets = ReturnType<typeof createSheets>
