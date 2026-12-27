import type {VerificationView} from '@/engine/generated/protocol'
import type {Comparison} from './api'
import type {ChatCore} from './core'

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

export interface Flow {
  /** Whose device is on the other side. */
  userId: string
  /** The engine's id for the request, null until there is one, and again after it was called off. */
  id: string | null
  /** The request on its way to the engine. */
  sending?: Promise<string>
  /** Only the side that asked begins the comparison: if both do at the same moment, the engine calls off both. */
  begins: boolean
  now: Comparison
}

/** The one comparison that's going on, with one's own device or with someone else: showing, confirming and calling it off. */
export const createFlows = <F extends Flow>({engine: {rpc: {encryption}}, changed}: ChatCore) => {
  const flows = {
    current: null as F | null,
    /** The engine calls off both of two requests that are open at once, so the next one waits until all before are. */
    calledOff: Promise.resolve() as Promise<unknown>,
    callOff: (userId: string, id: string | Promise<string>, mismatch = false): Promise<unknown> => {
      const now = Promise.resolve(id).then(flow_id => encryption.cancelVerification({user_id: userId, flow_id, mismatch}))
        .catch(error => console.warn('A comparison wasn’t called off', error))
      flows.waitFor(now)
      return now
    },
    /** Before the next request goes out. */
    waitFor: (now: Promise<unknown>) => { flows.calledOff = Promise.all([flows.calledOff, now]) },
    show: (of: F, now: Comparison) => {
      if (of !== flows.current) return
      of.now = now
      void changed()
    },
    leave: () => {
      const flow = flows.current
      const open = flow && !isOver(flow.now) && (flow.id ?? flow.sending)
      if (open) void flows.callOff(flow.userId, open)
      flows.current = null
    },
    begin: (flow: F): F => {
      flows.leave()
      flows.current = flow
      void changed()
      return flow
    },
    failed: (of: F) => (error: unknown) => {
      console.warn('A comparison failed', error)
      if (of === flows.current && !isOver(of.now) && of.id) void flows.callOff(of.userId, of.id)
      flows.show(of, {step: 'ended', why: 'failed'})
    },
    match: async () => {
      const mine = flows.current
      if (!mine || mine.now.step !== 'compare') return
      flows.show(mine, {step: 'matched'})
      await encryption.confirmVerification({user_id: mine.userId, flow_id: mine.id!}).catch(flows.failed(mine))
    },
    differ: async () => {
      const mine = flows.current
      if (!mine || mine.now.step !== 'compare') return
      flows.show(mine, {step: 'ended', why: 'different'})
      await flows.callOff(mine.userId, mine.id!, true)
    },
  }
  return flows
}
