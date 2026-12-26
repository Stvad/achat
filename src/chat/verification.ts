import type {VerificationView} from '@/engine/generated/protocol'
import {holdsKeys, watchEncryption} from '@/engine/recovery'
import type {ChatApi, Comparison} from './api'
import type {ChatCore} from './core'

interface Flow {
  /** The engine's id for the request, null until there is one, and again after it was called off. */
  id: string | null
  /** The request on its way to the engine. */
  sending?: Promise<string>
  /** Only the side that asked begins the comparison: if both do at the same moment, the engine calls off both. */
  begins: boolean
  /** The device that was picked, on one with the keys. */
  to?: string
  /** It's the second try, after both devices asked at the same moment. */
  again?: boolean
  now: Comparison
}
const isOver = ({now: {step}}: Flow) => step === 'done' || step === 'ended'

/** What the engine says when the other device's request was sooner than this one's. */
const CROSSED = /another ongoing request/
/** The engine has fixed words for why. The other device can choose only among them. */
const DIFFERENT = ['The SAS did not match.', 'The expected key did not match the verified one', 'The hash commitment did not match.']

export const createVerification = ({engine, userId, changed, onDispose}: ChatCore): ChatApi['verification'] => {
  const {encryption} = engine.rpc
  /** Null until the engine knows, and for a device that is neither of the two. */
  let hasKeys: boolean | null = null
  let flow: Flow | null = null
  /** The person is waiting for another device to begin, so its request is taken up without asking. */
  let joining = false
  let asker: string | null = null
  /** Requests that this device knew of while they were open, its own included. */
  const heard = new Set<string>()
  /** The engine calls off both of two requests that are open at once, so the next one waits until all before are. */
  let calledOff: Promise<unknown> = Promise.resolve()

  const callOff = (id: string | Promise<string>, mismatch = false) => {
    const now = Promise.resolve(id).then(flow_id => encryption.cancelVerification({user_id: userId, flow_id, mismatch}))
      .catch(error => console.warn('A comparison wasn’t called off', error))
    calledOff = Promise.all([calledOff, now])
    return now
  }
  const show = (of: Flow, now: Comparison) => {
    if (of !== flow) return
    of.now = now
    void changed()
  }
  const leave = () => {
    const open = flow && !isOver(flow) && (flow.id ?? flow.sending)
    if (open) void callOff(open)
    flow = null
  }
  const begin = (accepted: string | null = null): Flow => {
    leave()
    flow = {id: accepted, begins: !accepted, now: {step: 'waiting', asked: true}}
    void changed()
    return flow
  }
  const declineAsker = () => {
    if (asker) void callOff(asker)
    asker = null
  }
  const failed = (of: Flow) => (error: unknown) => {
    console.warn('A comparison failed', error)
    if (of === flow && !isOver(of) && of.id) void callOff(of.id)
    show(of, {step: 'ended', why: 'failed'})
  }

  const ask = async (deviceId?: string, again = false): Promise<void> => {
    declineAsker()
    const mine = Object.assign(begin(), {to: deviceId, again})
    try {
      // Whatever is called off by now, and not what may follow because this one is left.
      await calledOff
      if (mine !== flow) return
      if (deviceId && !hasKeys) throw new Error('The keys are gone from this device')
      mine.sending = encryption.requestVerification({user_id: userId, device_id: deviceId})
      const id = await mine.sending
      heard.add(id)
      if (mine === flow) mine.id ??= id
    } catch (error) {
      if (mine !== flow) return
      if (CROSSED.test(String(error))) {
        if (deviceId && !again) return ask(deviceId, true)
        mine.sending = undefined
        if (joining) return show(mine, {step: 'waiting', asked: false}) // the other one asks again
      }
      flow = null
      void changed()
      throw new Error('Your other devices can’t be asked right now. Try again in a moment.', {cause: error})
    }
  }
  /** The engine calls off two requests that cross, and tells of the other one only then. The device with the keys asks once more. */
  const askAgainAfterCrossing = () => {
    if (!hasKeys || !flow?.to || flow.again) return
    const {now} = flow
    if (now.step !== 'waiting' && !(now.step === 'ended' && now.why === 'declined')) return
    void ask(flow.to, true).catch(error => {
      console.warn('Asking again failed', error)
      if (flow) return
      flow = {id: null, begins: true, now: {step: 'ended', why: 'failed'}}
      void changed()
    })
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
      if (flow?.sending) flow.id ??= id
      return
    }
    if (!is_self) return
    if (joining && hasKeys === false && flow?.now.step === 'waiting') return accept(id)
    asker = id
    void changed()
  }

  const advance = (mine: Flow, state: VerificationView) => {
    switch (state.phase) {
      case 'choose':
        if (!state.can_compare) return failed(mine)(new Error('The other device can’t compare emoji'))
        if (mine.begins) encryption.startSasVerification({user_id: userId, flow_id: mine.id!}).catch(failed(mine))
        return
      case 'compare':
        if (mine.now.step !== 'waiting') return
        return show(mine, {step: 'compare', emoji: state.emojis.map(({symbol, description: name}) => ({symbol, name})), numbers: state.decimals})
      case 'done':
        joining = false
        return show(mine, {step: 'done'})
      case 'accepted_elsewhere':
      case 'cancelled': {
        const {step} = mine.now
        if (step === 'waiting' && joining) {
          // Taken back by a device that starts its own instead, or declined. Nothing tells the two apart.
          mine.id = null
          mine.sending = undefined
          return show(mine, {step, asked: false})
        }
        const differs = state.phase === 'cancelled' && DIFFERENT.includes(state.reason)
        return show(mine, {step: 'ended', why: differs ? 'different' : step === 'waiting' ? 'declined' : step === 'compare' ? 'stopped' : 'failed'})
      }
    }
  }

  onDispose(watchEncryption(engine, status => {
    const needed = hasKeys === false
    hasKeys = holdsKeys(status) ? true : status.verification === 'unverified' && !status.cross_signing_ready ? false : null
    if (needed && hasKeys !== false) {
      // Perhaps from the recovery key. From here on it must not take up requests.
      joining = false
      const step = flow?.now.step
      if (hasKeys && flow?.now.step === 'ended' && flow.now.why === 'failed') flow.now = {step: 'done'} // the other device was only slow to sign
      else if (step === 'waiting' || step === 'ended') leave()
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
    if (flow && id === flow.id) return isOver(flow) ? undefined : advance(flow, state)
    if (state.phase === 'cancelled' && !heard.has(id)) askAgainAfterCrossing()
  }))

  return {
    current: () => flow?.now ?? null,
    asked: () => (asker && !flow && hasKeys !== null ? {id: asker, canVerify: hasKeys} : null),
    canJoin: () => hasKeys === false,
    start: async deviceId => {
      if (!hasKeys) throw new Error('This device doesn’t have your account’s keys yet, so it can’t verify others.')
      joining = false
      await ask(deviceId)
    },
    join: async () => {
      if (hasKeys !== false) throw new Error('This device already has your keys, or doesn’t know yet whether it needs them.')
      joining = true
      if (asker) accept(asker)
      else await ask()
    },
    match: async () => {
      const mine = flow
      if (!mine || mine.now.step !== 'compare') return
      show(mine, {step: 'matched'})
      await encryption.confirmVerification({user_id: userId, flow_id: mine.id!}).catch(failed(mine))
    },
    differ: async () => {
      if (!flow || flow.now.step !== 'compare') return
      show(flow, {step: 'ended', why: 'different'})
      await callOff(flow.id!, true)
    },
    stop: () => {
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
