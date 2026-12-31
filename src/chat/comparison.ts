import type {VerificationView} from '@/engine/generated/protocol'
import type {Comparison} from './api'
import type {ChatCore} from './core'

/** What the engine says when the other side's request was sooner than this one's. */
export const CROSSED = /another ongoing request/
/** The engine has fixed words for why. The other side can choose only among them. */
const DIFFERENT = ['The SAS did not match.', 'The expected key did not match the verified one', 'The hash commitment did not match.', 'The expected user did not match the verified user']

/** Longer than the last two messages take on a slow connection, unless the other person is still looking. */
export const SLOW_MS = 15_000
/** The engine gives up a minute after the last message, when it next hears from the server, which can take half a minute. Without a
 *  connection it doesn't. */
const LONGEST_MS = 100_000

export const isOver = ({step}: Comparison) => step === 'done' || step === 'ended'
export const hasFailed = (now: Comparison) => now.step === 'ended' && now.why === 'failed'
/** By the person there, or by an engine that had two requests at once. It says the same of both. */
export const isCalledOff = (state: VerificationView) => state.phase === 'cancelled' && state.reason === 'The user cancelled the verification.'
const isDifferent = (state: VerificationView) => state.phase === 'cancelled' && DIFFERENT.includes(state.reason)

export const toCompare = ({emojis, decimals}: Extract<VerificationView, {phase: 'compare'}>): Comparison =>
  ({step: 'compare', emoji: emojis.map(({symbol, description: name}) => ({symbol, name})), numbers: decimals})

/** How a comparison ended that the other side or the engine called off, given how far it had got. */
export const calledOffAt = ({step}: Comparison, state: VerificationView): Comparison => {
  return {step: 'ended', why: isDifferent(state) ? 'different' : step === 'waiting' ? 'declined' : step === 'compare' ? 'stopped' : 'failed'}
}

export interface Flow {
  /** Whose device is on the other side. */
  userId: string
  /** The engine's id for the request, null until there is one, and again after it was called off. */
  id: string | null
  /** The request on its way to the engine. */
  sending?: Promise<string>
  /** The newest of each request that the engine told of meanwhile. The other side's answer can come before the engine's own. */
  early?: Map<string, VerificationView>
  /** Only the side that asked begins the comparison: if both do at the same moment, the engine calls off both. */
  begins: boolean
  hasBegun?: boolean
  /** The person here said that the emoji are the same. */
  isMatched?: boolean
  /** The engine has said that it's done, and that is being looked into. */
  isEnding?: boolean
  now: Comparison
}
/** Whether what the engine says about it still counts. Once it's over, only that the emoji differ, and if it had failed, that it
 *  worked after all. */
export const isHeard = ({now, isMatched}: Flow, state: VerificationView): boolean =>
  !isOver(now) || (isMatched === true && (isDifferent(state) || (hasFailed(now) && state.phase === 'done')))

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
    /** News of a request that isn't the current one's, as far as is known yet. */
    keepEarly: (id: string, state: VerificationView) => {
      const flow = flows.current
      if (flow?.sending && !flow.id) (flow.early ??= new Map()).set(id, state)
    },
    /** Says which request it is, and goes on with what the engine has said of it already. */
    identify: (of: F, id: string, advance: (of: F, state: VerificationView) => void) => {
      of.id ??= id
      const state = of.early?.get(of.id)
      of.early = undefined
      if (state && isHeard(of, state)) advance(of, state)
    },
    /** Only once: the engine follows a request that it hears back from the server a second time, and says each thing twice then. Two
     *  comparisons that begin at the same moment it calls off. */
    compare: (of: F) => {
      if (!of.begins || of.hasBegun) return
      of.hasBegun = true
      if (of.now.step === 'waiting' && of.now.isSlow) flows.show(of, {step: 'waiting', asked: true}) // it has answered
      encryption.startSasVerification({user_id: of.userId, flow_id: of.id!}).catch(flows.failed(of))
    },
    whenStuck: (of: F, ms: number, act: () => void, step: Comparison['step'] = 'matched') => void setTimeout(() => {
      if (of === flows.current && of.now.step === step && !of.isEnding) act()
    }, ms),
    match: async () => {
      const mine = flows.current
      if (!mine || mine.now.step !== 'compare') return
      mine.isMatched = true
      flows.show(mine, {step: 'matched', isSlow: false})
      flows.whenStuck(mine, SLOW_MS, () => flows.show(mine, {step: 'matched', isSlow: true}))
      flows.whenStuck(mine, LONGEST_MS, () => flows.failed(mine)(new Error('The other side never answered')))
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
