import {useSyncExternalStore} from 'react'

/** Enough for the room list, a conversation, and a thread or a page next to it. */
const wide = matchMedia('(min-width: 1100px)')
const subscribe = (listener: () => void) => {
  wide.addEventListener('change', listener)
  return () => wide.removeEventListener('change', listener)
}

/** Whether a thread, or a page that asks for it, shows beside the room instead of over it. */
export const hasRoomBeside = () => wide.matches
export const useRoomBeside = () => useSyncExternalStore(subscribe, hasRoomBeside)
