import type {VerificationView} from '@/engine/generated/protocol'
import {holdsKeys, watchEncryption} from '@/engine/recovery'
import type {ChatApi} from './api'
import {calledOffAt, createFlows, CROSSED, isOver, toCompare, type Flow} from './comparison'
import type {ChatCore} from './core'

interface WithDevice extends Flow {
  /** The device that was picked, on one with the keys. */
  to?: string
  /** It's the second try, after both devices asked at the same moment. */
  again?: boolean
}

export const createVerification = (core: ChatCore): ChatApi['verification'] => {
  const {engine, userId, changed, onDispose} = core
  const {encryption} = engine.rpc
  const flows = createFlows<WithDevice>(core)
  const {show, leave, failed, callOff} = flows
  /** Null until the engine knows, and for a device that is neither of the two. */
  let hasKeys: boolean | null = null
  /** The person is waiting for another device to begin, so its request is taken up without asking. */
  let joining = false
  let asker: string | null = null
  /** Requests that this device knew of while they were open, its own included. */
  const heard = new Set<string>()
  const begin = (accepted: string | null = null) => flows.begin({userId, id: accepted, begins: !accepted, now: {step: 'waiting', asked: true}})
  const declineAsker = () => {
    if (asker) void callOff(userId, asker)
    asker = null
  }
  const ask = async (deviceId?: string, again = false): Promise<void> => {
    declineAsker()
    const mine = Object.assign(begin(), {to: deviceId, again})
    try {
      // Whatever is called off by now, and not what may follow because this one is left.
      await flows.calledOff
      if (mine !== flows.current) return
      if (deviceId && !hasKeys) throw new Error('The keys are gone from this device')
      mine.sending = encryption.requestVerification({user_id: userId, device_id: deviceId})
      const id = await mine.sending
      heard.add(id)
      if (mine === flows.current) mine.id ??= id
    } catch (error) {
      if (mine !== flows.current) return
      if (CROSSED.test(String(error))) {
        if (deviceId && !again) return ask(deviceId, true)
        mine.sending = undefined
        if (joining) return show(mine, {step: 'waiting', asked: false}) // the other one asks again
      }
      flows.current = null
      void changed()
      throw new Error('Your other devices can’t be asked right now. Try again in a moment.', {cause: error})
    }
  }
  /** The engine calls off two requests that cross, and tells of the other one only then. The device with the keys asks once more. */
  const askAgainAfterCrossing = () => {
    if (!hasKeys || !flows.current?.to || flows.current.again) return
    const {now} = flows.current
    if (now.step !== 'waiting' && !(now.step === 'ended' && now.why === 'declined')) return
    void ask(flows.current.to, true).catch(error => {
      console.warn('Asking again failed', error)
      if (flows.current) return
      flows.current = {userId, id: null, begins: true, now: {step: 'ended', why: 'failed'}}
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
      if (flows.current?.sending) flows.current.id ??= id // before that, it's one that was left
      return
    }
    if (!is_self) return
    if (joining && hasKeys === false && flows.current?.now.step === 'waiting') return accept(id)
    asker = id
    void changed()
  }

  const advance = (mine: WithDevice, state: VerificationView) => {
    switch (state.phase) {
      case 'choose':
        if (!state.can_compare) return failed(mine)(new Error('The other device can’t compare emoji'))
        if (mine.begins) encryption.startSasVerification({user_id: userId, flow_id: mine.id!}).catch(failed(mine))
        return
      case 'compare':
        if (mine.now.step !== 'waiting') return
        return show(mine, toCompare(state))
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
        return show(mine, calledOffAt(mine.now, state))
      }
    }
  }

  onDispose(watchEncryption(engine, status => {
    const needed = hasKeys === false
    hasKeys = holdsKeys(status) ? true : status.verification === 'unverified' && !status.cross_signing_ready ? false : null
    if (needed && hasKeys !== false) {
      // Perhaps from the recovery key. From here on it must not take up requests.
      joining = false
      const step = flows.current?.now.step
      if (hasKeys && flows.current?.now.step === 'ended' && flows.current.now.why === 'failed') flows.current.now = {step: 'done'} // the other device was only slow to sign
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
    if (flows.current && id === flows.current.id) return isOver(flows.current.now) ? undefined : advance(flows.current, state)
    if (state.phase === 'cancelled' && !heard.has(id)) askAgainAfterCrossing()
  }))

  return {
    current: () => flows.current?.now ?? null,
    asked: () => (asker && !flows.current && hasKeys !== null ? {id: asker, canVerify: hasKeys} : null),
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
    match: flows.match,
    differ: flows.differ,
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
