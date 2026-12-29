// How achat goes about what it does by itself in many rooms, one after the other.
import {EngineError} from '@/engine/engine'

const MINUTE_MS = 60_000
/** Before each further try of one that failed. After the last, it waits for the person, or for achat's next start. */
export const AGAIN_MS = [1, 5, 30, 120].map(minutes => minutes * MINUTE_MS)

/** How long to leave the server alone after that. 0 if it's only about this room. */
export const quietAfter = (error: unknown): number =>
  !(error instanceof EngineError) ? 0 : error.code === 'rate_limited' ? error.retryAfterMs ?? MINUTE_MS : error.isUnreachable ? MINUTE_MS : 0
export const isTooOften = (error: unknown) => error instanceof EngineError && error.code === 'rate_limited'
