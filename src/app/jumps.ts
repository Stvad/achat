import type {Place} from './steadyScroll'

export interface Jump {
  roomId: string
  /** The server's id of the message to go to. Null for the end. */
  eventId: string | null
  /** Where on the page it was before, when going back to it. */
  top?: number
  /** Its view was already on screen, so there's a way back. */
  fromHere?: boolean
  /** In an older place: where somebody was in the usual list, to go back to. */
  cameFrom?: Place
  /** A link led to it while something stayed beside the conversation, such as a search. However many of its results somebody looks at, there's one
   *  way back: to where they were before the first. */
  isOfMany?: boolean
  /** The address changed for it already, so what it leads on to takes that one's place. */
  hasMoved?: boolean
}

/** The message someone asked to see, until its room shows it. */
export const createJumps = () => {
  let wanted: Jump | null = null
  const origins = new Map<string, Place>()
  const listeners = new Set<() => void>()
  const set = (jump: Jump | null) => {
    wanted = jump
    listeners.forEach(listener => listener())
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    read: (roomId: string) => (wanted?.roomId === roomId ? wanted : null),
    ask: (jump: Jump) => set(jump),
    /** Where somebody was in each room before the first of many (`isOfMany`). Only of the usual list. */
    origins,
    /** Does nothing when another one was asked for since. */
    done: (jump: Jump) => { if (wanted === jump) set(null) },
  }
}
export type Jumps = ReturnType<typeof createJumps>
