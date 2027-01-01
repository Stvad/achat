import type {VerificationView} from '@/engine/generated/protocol'
import {holdsKeys, lacksKeys, watchEncryption} from '@/engine/recovery'
import type {ChatApi, Comparison} from './api'
import {calledOffAt, createFlows, CROSSED, hasFailed, isCalledOff, isHeard, SLOW_MS, toCompare, type Flow} from './comparison'
import type {ChatCore} from './core'

interface WithDevice extends Flow {
  /** The device that was picked, on one with the keys. */
  to?: string
  /** Not the first try: both devices had asked at the same moment. */
  again?: boolean
  /** The first one may have reached the other device only after the news that it's called off, and is open there then. The engine there calls
   *  off both. */
  mayMeetFirst?: boolean
  /** So a request is over there, and didn't cross. */
  hasAnswered?: boolean
  /** This device had no keys when it began, and is to get them. */
  isForKeys?: boolean
}

const [STUCK, KEYLESS]: Comparison[] = [{step: 'matched', isSlow: true, isKeyless: true}, {step: 'ended', why: 'keyless'}]
/** The other device signs this one right before its last message. */
const DONE_WITHIN_MS = 5000
/** After a comparison they come by themselves. */
const KEYS_WITHIN_MS = 60_000

export const createVerification = (core: ChatCore): ChatApi['verification'] => {
  const {engine, userId, changed, onDispose} = core
  const {encryption} = engine.rpc
  const flows = createFlows<WithDevice>(core)
  const {show, leave, failed, callOff} = flows
  /** Null until the engine knows, and for a device that is neither of the two. */
  let hasKeys: boolean | null = null
  /** It counts as verified and has none. */
  let isKeyless = false
  /** They're on their way, so nobody needs to do anything. */
  let keysAreDue = false
  /** The person is waiting for another device to begin, so its request is taken up without asking. */
  let joining = false
  let asker: string | null = null
  let joins = 0
  /** Requests that this device knew of while they were open, its own included. */
  const heard = new Set<string>()
  /** Asked right before it takes part, because whoever is verified gets the keys from a device that has any. */
  const hasNone = async () => {
    const [status, {can_restore}] = await Promise.all([encryption.status(), encryption.keyBackupStatus()])
    return lacksKeys(status) && !can_restore
  }
  const begin = (accepted: string | null = null) => flows.begin({userId, id: accepted, begins: !accepted, isForKeys: hasKeys === false, now: {step: 'waiting', asked: true}})
  const declineAsker = () => {
    if (asker) void callOff(userId, asker)
    asker = null
  }
  const ask = async (deviceId?: string, again = false, mayMeetFirst = false): Promise<void> => {
    declineAsker()
    const mine = Object.assign(begin(), {to: deviceId, again, mayMeetFirst})
    try {
      // Whatever is called off by now, and not what may follow because this one is left.
      await flows.calledOff
      if (mine !== flows.current) return
      if (deviceId && !hasKeys) throw new Error('The keys are gone from this device')
      mine.sending = encryption.requestVerification({user_id: userId, device_id: deviceId})
      const id = await mine.sending
      heard.add(id)
      if (mine !== flows.current || !mine.sending) return // left, or called off meanwhile
      flows.identify(mine, id, advance)
      flows.whenStuck(mine, SLOW_MS, () => { if (mine.id && !mine.hasAnswered) show(mine, {step: 'waiting', asked: true, isSlow: true}) }, 'waiting')
    } catch (error) {
      if (mine !== flows.current) return
      if (CROSSED.test(String(error))) {
        if (deviceId && (!again || mayMeetFirst)) return ask(deviceId, true, !again) // the engine refuses only once it's out
        mine.sending = undefined
        if (joining) return show(mine, {step: 'waiting', asked: false}) // the other one asks again
      }
      flows.current = null
      void changed()
      throw new Error('Your other devices can’t be asked right now. Try again in a moment.', {cause: error})
    }
  }
  const askAgain = (deviceId: string, mayMeetFirst = false) => void ask(deviceId, true, mayMeetFirst).catch(error => {
    console.warn('Asking again failed', error)
    if (flows.current) return
    flows.current = {userId, id: null, begins: true, now: {step: 'ended', why: 'unasked'}}
    void changed()
  })
  /** The engine calls off two requests that cross, and tells of the other one only then. The device with the keys asks again, twice at most. */
  const askAgainAfterCrossing = () => {
    if (!hasKeys || !flows.current?.to || flows.current.again) return
    const {now} = flows.current
    if (now.step !== 'waiting' && !(now.step === 'ended' && now.why === 'declined')) return
    askAgain(flows.current.to, !!flows.current.sending && !flows.current.id)
  }
  /** Accepting is for a device without the keys only: whoever is verified gets them. */
  const accept = (id: string) => {
    const mine = begin(id)
    asker = null
    encryption.acceptVerification({user_id: userId, flow_id: id}).catch(failed(mine))
  }

  const hearRequest = (id: string, {is_self, initiated_by_us}: Extract<VerificationView, {phase: 'requested'}>) => {
    // News can come late or twice, also of one that was declined, or that is being called off.
    if (heard.has(id)) return
    heard.add(id)
    if (initiated_by_us) {
      if (flows.current?.sending) flows.identify(flows.current, id, advance) // before that, it's one that was left
      return
    }
    if (!is_self) return
    if (joining && hasKeys === false && flows.current?.now.step === 'waiting') return accept(id)
    asker = id
    void changed()
  }

  const hasAnswered = (mine: WithDevice) => {
    mine.hasAnswered = true
    if (mine.now.step === 'waiting' && mine.now.isSlow) show(mine, {step: 'waiting', asked: true})
  }
  const advance = (mine: WithDevice, state: VerificationView) => {
    switch (state.phase) {
      case 'waiting': // all that an app says that can compare only emoji
        return hasAnswered(mine)
      case 'choose':
        hasAnswered(mine)
        if (!state.can_compare) return failed(mine)(new Error('The other device can’t compare emoji'))
        return flows.compare(mine)
      case 'compare':
        if (mine.now.step !== 'waiting') return
        return show(mine, toCompare(state))
      case 'done':
        if (!mine.isMatched) return failed(mine)(new Error('It ended before the emoji were confirmed here'))
        joining = false
        if (hasKeys === false) {
          keysAreDue = true
          setTimeout(() => {
            keysAreDue = false
            void changed()
          }, KEYS_WITHIN_MS)
        }
        return show(mine, {step: 'done'})
      case 'accepted_elsewhere':
      case 'cancelled': {
        const {step} = mine.now
        if (step === 'waiting' && mine.mayMeetFirst && !mine.hasAnswered && isCalledOff(state)) {
          mine.id = null // called off already
          mine.sending = undefined
          return askAgain(mine.to!)
        }
        if (step === 'waiting' && joining) {
          // Taken back by a device that starts its own instead, or declined. Nothing tells the two apart.
          mine.id = null
          mine.sending = undefined
          return show(mine, {step, asked: false})
        }
        return show(mine, calledOffAt(mine.now, state))
      }
    }
  }

  onDispose(watchEncryption(engine, status => {
    hasKeys = holdsKeys(status) ? true : lacksKeys(status) ? false : null
    const wasKeyless = isKeyless
    isKeyless = hasKeys === false && status.verification === 'verified'
    if (hasKeys !== false) joining = false // it must not take up requests any more
    const flow = flows.current
    if (flow && isKeyless && !wasKeyless) flows.whenStuck(flow, DONE_WITHIN_MS, () => show(flow, {step: 'matched', isSlow: true}))
    if (flow?.isForKeys && hasKeys !== false) {
      const {step} = flow.now
      if (hasKeys && flow.isMatched && (step === 'matched' || hasFailed(flow.now))) {
        // The other device was only slow to sign, or it was the recovery key. Then what's left of the comparison is of no use.
        if (step === 'matched') void callOff(userId, flow.id!)
        flow.now = {step: 'done'}
      } else if (step === 'waiting' || (step === 'ended' && flow.now.why !== 'different' && (hasKeys || !hasFailed(flow.now)))) leave()
    }
    void changed()
  }))
  onDispose(engine.onEvent(event => {
    if (event.type !== 'verification' || event.user_id !== userId) return
    const {flow_id: id, state} = event
    if (state.phase === 'requested') return hearRequest(id, state)
    if (id === asker) {
      asker = null
      void changed()
    }
    if (flows.current && id === flows.current.id) return isHeard(flows.current, state) ? advance(flows.current, state) : undefined
    flows.keepEarly(id, state)
    if (state.phase === 'cancelled' && !heard.has(id)) askAgainAfterCrossing()
  }))

  return {
    current: () => {
      const flow = flows.current
      if (!flow) return null
      if (!isKeyless || !flow.isMatched) return flow.now
      return flow.now.step === 'matched' && flow.now.isSlow ? STUCK : hasFailed(flow.now) ? KEYLESS : flow.now
    },
    asked: () => (asker && !flows.current && hasKeys !== null && !(keysAreDue && !hasKeys) ? {id: asker, canVerify: hasKeys} : null),
    canJoin: () => hasKeys === false && !keysAreDue,
    isKeyless: () => isKeyless,
    start: async deviceId => {
      if (!hasKeys) throw new Error('This device doesn’t have your account’s keys yet, so it can’t verify others.')
      joining = false
      await ask(deviceId)
    },
    join: async () => {
      const mine = ++joins
      const isNeeded = () => hasKeys === false
      if (!isNeeded() || (isKeyless && !await hasNone()) || !isNeeded()) throw new Error('This device already has your keys, or doesn’t know yet whether it needs them.')
      if (mine !== joins) return // it was left meanwhile
      joining = true
      if (asker) accept(asker)
      else await ask()
    },
    match: flows.match,
    differ: flows.differ,
    stop: () => {
      joins++
      joining = false
      leave()
      void changed()
    },
    decline: () => {
      declineAsker()
      void changed()
    },
  }
}
