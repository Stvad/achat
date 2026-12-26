import type {VerificationView} from '@/engine/generated/protocol'
import type {Comparison} from './api'

/** What the engine says when the other side's request was sooner than this one's. */
export const CROSSED = /another ongoing request/
/** The engine has fixed words for why. The other side can choose only among them. */
const DIFFERENT = ['The SAS did not match.', 'The expected key did not match the verified one', 'The hash commitment did not match.']

export const isOver = ({step}: Comparison) => step === 'done' || step === 'ended'

export const toCompare = ({emojis, decimals}: Extract<VerificationView, {phase: 'compare'}>): Comparison =>
  ({step: 'compare', emoji: emojis.map(({symbol, description: name}) => ({symbol, name})), numbers: decimals})

/** How a comparison ended that the other side or the engine called off, given how far it had got. */
export const calledOffAt = ({step}: Comparison, state: VerificationView): Comparison => {
  const differs = state.phase === 'cancelled' && DIFFERENT.includes(state.reason)
  return {step: 'ended', why: differs ? 'different' : step === 'waiting' ? 'declined' : step === 'compare' ? 'stopped' : 'failed'}
}
