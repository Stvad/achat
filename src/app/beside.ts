import {useSyncExternalStore} from 'react'

/** Enough for the room list, a conversation, and a thread next to it. */
const wide = matchMedia('(min-width: 1100px)')
/** Enough for the room list and a conversation, as in `styles.css`. */
const listBeside = matchMedia('(min-width: 701px)')
const subscribe = (listener: () => void) => {
  wide.addEventListener('change', listener)
  return () => wide.removeEventListener('change', listener)
}

/** Whether a thread shows beside its room instead of over it. */
export const hasRoomBeside = () => wide.matches
export const useRoomBeside = () => useSyncExternalStore(subscribe, hasRoomBeside)
/** Whether the room list stays there when a conversation opens. */
export const hasListBeside = () => listBeside.matches
