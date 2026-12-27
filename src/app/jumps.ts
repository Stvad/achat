export interface Jump {
  roomId: string
  /** The server's id of the message to go to. */
  eventId: string
  /** From somewhere in the same view, so there's a way back. */
  fromHere?: boolean
}

/** The message someone asked to see, until its room shows it. */
export const createJumps = () => {
  let wanted: Jump | null = null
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
    /** Does nothing when another one was asked for since. */
    done: (jump: Jump) => { if (wanted === jump) set(null) },
  }
}
export type Jumps = ReturnType<typeof createJumps>
