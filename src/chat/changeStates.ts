/**
 * What becomes of a change to a message, from when the engine has it. The engine shows the words of one that the server refuses,
 * for good and over all later ones, and after most refusals it sends nothing more in the room until it's told to let go of it.
 *
 * - `waiting`: it hasn't been sent, so the engine's name for it isn't known.
 * - `sending`: a request went out. From then on it has a name, which stays the same after a restart.
 * - `doubtful`: it was sent before the start, and since then the engine sends others, or nothing. It got through, or was refused.
 * - `refused`: by the server. The engine still has it.
 * - `dropped`: the same, but nobody needs the words any more.
 * - `free`: refused, and the engine has let go. The words wait for the person.
 */
export type KeptState = 'waiting' | 'sending' | 'doubtful' | 'refused' | 'dropped' | 'free'
/**
 * The others aren't kept on the device. Until the engine has it for sure:
 * - `typed`: it can still have something to look up.
 * - `handed over`: the engine may send it.
 * - `late`: that takes too long to say that it will be sent. It still can be.
 *
 * And after that:
 * - `through`: the server has it, and the engine is about to show it.
 */
export type ChangeState = KeptState | 'typed' | 'handed over' | 'late' | 'through'

export type ChangeEvent =
  | 'goes out' | 'accepted' | 'refused'
  /** What `cancelSend` says: it had it until now, or it doesn't have it. */
  | 'let go' | 'not there'
  | 'start'
  /** The engine sends in order. So this is over once it sends a later change of the message, or a change that was typed in the room
   *  since the start. */
  | 'passed'
  /** One that was sent before comes first after a start. This one didn't, though the server answers. */
  | 'silent'
  /** A later change of the message that somebody typed was accepted or refused. */
  | 'newer answered'
  /** "Edit", once the words are in the text box, or "Don't send". */
  | 'decided'
  /** The message was deleted, or says these words by now, such as from another device. */
  | 'deleted' | 'said'
  | 'room left'

type Next = Partial<Record<ChangeEvent, ChangeState | 'gone'>>
/** Whatever isn't here changes nothing. It goes only when it was sent, or when the engine doesn't have it and nobody needs the words. */
const NEXT: Record<KeptState, Next> = {
  waiting: {'goes out': 'sending', passed: 'gone', 'newer answered': 'gone', 'room left': 'gone'},
  // It can go out while the engine is asked to let go, which then takes it back.
  sending: {accepted: 'through', refused: 'refused', 'let go': 'free', passed: 'doubtful', silent: 'doubtful', 'newer answered': 'dropped', 'room left': 'gone'},
  // Two rare moments in which it counts as sent and wasn't: achat ended just when the engine had let go, so it isn't there. Or it
  // was accepted just before the engine said that it let go, which then takes it back.
  doubtful: {'goes out': 'sending', accepted: 'through', refused: 'refused', 'let go': 'free', 'not there': 'gone', start: 'sending', 'newer answered': 'dropped', 'room left': 'gone'},
  refused: {accepted: 'gone', 'let go': 'free', 'not there': 'free', 'newer answered': 'dropped', decided: 'dropped', deleted: 'dropped', 'room left': 'gone'},
  dropped: {accepted: 'gone', 'let go': 'gone', 'not there': 'gone', 'room left': 'gone'},
  free: {'newer answered': 'gone', decided: 'gone', deleted: 'gone', said: 'gone', 'room left': 'gone'},
}

export const isKeptState = (state: unknown): state is KeptState => typeof state === 'string' && Object.hasOwn(NEXT, state)

/** `hasWords` is false for what nobody typed, such as a transcript, and for a file's text that was taken away. */
export const nextState = (state: KeptState, event: ChangeEvent, hasWords: boolean): ChangeState | 'gone' => {
  const next = NEXT[state][event] ?? state
  if (hasWords) return next
  return next === 'refused' ? 'dropped' : next === 'free' ? 'gone' : next
}

/** The engine has to be told to let go of it, on coming into this state and at each start. */
export const isToBeLetGo = (state: ChangeState) => state === 'doubtful' || state === 'refused' || state === 'dropped'
/** Others don't have it, and it can still get to them. */
export const isOnItsWay = (state: ChangeState) => state === 'waiting' || state === 'sending' || state === 'doubtful'
/** Somebody has to decide. */
export const isForPerson = (state: ChangeState) => state === 'refused' || state === 'free'
