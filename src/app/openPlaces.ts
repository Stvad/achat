import {useLayoutEffect} from 'react'
import {isSomebodyThere} from './attendance'

// Which conversations are in front of somebody. What comes there makes no notification, and what comes anywhere else does
// (docs/decisions/0032-whether-somebody-is-there.md). The address doesn't say that: a page or a thread can lie over the room.

/** A room without its threads, or one of these. */
export interface Place {roomId: string; threadId: string | null}

const open = new Set<Place>()
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())

/** For what shows a conversation. Returns what to call once it doesn't, or something lies over it. */
export const openPlace = (place: Place) => {
  open.add(place)
  tell()
  return () => {
    open.delete(place)
    tell()
  }
}
export const useOpenPlace = (roomId: string, threadId: string | null, isOpen: boolean) =>
  useLayoutEffect(() => (isOpen ? openPlace({roomId, threadId}) : undefined), [roomId, threadId, isOpen])

/** Null while nobody is there. */
export const openPlacesNow = (): readonly Place[] | null => (isSomebodyThere() ? [...open] : null)
/** Tells when one opens or closes. Whether somebody is there is for `watchAttendance`. */
export const watchOpenPlaces = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
