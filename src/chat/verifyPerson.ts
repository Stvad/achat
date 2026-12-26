import type {VerificationView} from '@/engine/generated/protocol'
import {holdsKeys, watchEncryption} from '@/engine/recovery'
import type {ChatApi, Comparison} from './api'
import {calledOffAt, CROSSED, isOver, toCompare} from './comparison'
import type {ChatCore} from './core'
import {personIn} from './rooms'

interface Flow {
  personId: string
  /** The engine's id for the request, null until there is one. */
  id: string | null
  sending?: Promise<string>
  /** Where they were asked. */
  roomId?: string
  /** Only the side that asked begins the comparison: if both do at the same moment, the engine calls off both. */
  begins: boolean
  now: Comparison
}

const isDeclined = (flow: Flow | null) => flow?.now.step === 'ended' && flow.now.why === 'declined'
const BOTH_ASKED: Comparison = {step: 'ended', why: 'both'}
const CANT_ASK = 'They can’t be asked right now. Try again in a moment.'
/** Our signature has to come back from the server before the engine counts it. */
const SIGNED_WITHIN_MS = 30_000
const LOOK_MS = 300
const CHAT_WITHIN_MS = 15_000
/** Waits for something the engine doesn't announce. False if it takes too long. */
const until = async (holds: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
  const end = Date.now() + ms
  while (!(await holds())) {
    if (Date.now() > end) return false
    await new Promise(resolve => setTimeout(resolve, LOOK_MS))
  }
  return true
}

export const createVerifyPerson = (
  {engine, userId, rooms, changed, onDispose}: ChatCore, {identities, joining}: Pick<ChatApi, 'identities' | 'joining'>,
): ChatApi['verifyPerson'] => {
  const {encryption} = engine.rpc
  let hasKeys: boolean | null = null
  let flow: Flow | null = null
  /** Requests from others that nobody answered yet, by who sent them. */
  const askers = new Map<string, string>()
  /** Requests that were open for a while. If one of these is called off, that says nothing about one of ours. */
  const heard = new Set<string>()
  /** Every device calls off both of two requests that are open at once, so the next one waits for this. */
  let calledOff: Promise<unknown> = Promise.resolve()

  const callOff = (personId: string, id: string | Promise<string>, mismatch = false) => {
    calledOff = Promise.resolve(id).then(flow_id => encryption.cancelVerification({user_id: personId, flow_id, mismatch}))
      .catch(error => console.warn('A comparison wasn’t called off', error))
    return calledOff
  }
  /** When one of their devices calls off a request of ours, their others don't hear it. The request stays open to
   *  them, and they would call off the next one. They do hear it from here. */
  const closeForAll = ({personId, roomId, id, sending}: Flow) => {
    if (!roomId) return // one of theirs
    calledOff = Promise.resolve(id ?? sending).then(event_id => event_id && engine.rpc.messages.sendRawEvent({
      room_id: roomId, event_type: 'm.key.verification.cancel',
      content: {code: 'm.user', reason: 'The request was called off.', 'm.relates_to': {rel_type: 'm.reference', event_id}},
    })).catch(error => console.warn(`The devices of ${personId} weren’t told that a request is over`, error))
  }
  const show = (of: Flow, now: Comparison) => {
    if (of !== flow) return
    of.now = now
    void changed()
  }
  const leave = () => {
    const open = flow && !isOver(flow.now) && (flow.id ?? flow.sending)
    if (flow && open) void callOff(flow.personId, open)
    flow = null
  }
  const begin = (personId: string, id: string | null = null): Flow => {
    leave()
    flow = {personId, id, begins: !id, now: {step: 'waiting', asked: true}}
    void changed()
    return flow
  }
  const failed = (of: Flow) => (error: unknown) => {
    console.warn('A comparison failed', error)
    if (of === flow && !isOver(of.now) && of.id) void callOff(of.personId, of.id)
    show(of, {step: 'ended', why: 'failed'})
  }

  /** Takes up a request of theirs, once the person here has chosen to compare with exactly them. */
  const accept = (personId: string, id: string) => {
    askers.delete(personId)
    const mine = begin(personId, id)
    encryption.acceptVerification({user_id: personId, flow_id: id}).catch(failed(mine))
  }
  const ask = async (personId: string): Promise<void> => {
    const mine = begin(personId)
    try {
      await calledOff
      if (mine !== flow) return
      const roomId = await joining.direct(personId)
      if (rooms().find(({room_id}) => room_id === roomId)?.state === 'invited') throw new Error('They’ve invited you to a chat. Accept that first.')
      // The engine asks in the chat with them. One that's only just been made it doesn't find yet, and would make another.
      const isThere = () => rooms().some(room => room.room_id === roomId && room.state === 'joined' && personIn(room) === personId)
      if (!(await until(() => mine !== flow || isThere(), CHAT_WITHIN_MS))) throw new Error(CANT_ASK)
      if (mine !== flow) return
      mine.roomId = roomId
      mine.sending = encryption.requestVerification({user_id: personId}).catch(error => {
        throw new Error(CANT_ASK, {cause: error})
      })
      const id = await mine.sending
      heard.add(id)
      if (mine === flow) mine.id ??= id
    } catch (error) {
      if (mine !== flow) return
      if (CROSSED.test(String((error as Error).cause))) return show(mine, BOTH_ASKED)
      flow = null
      void changed()
      throw error
    }
  }
  /** The engine calls off both requests then, on both sides. */
  const bothAsked = (mine: Flow) => {
    if (mine.now.step === 'waiting') closeForAll(mine)
    show(mine, BOTH_ASKED)
  }
  const hearRequest = (personId: string, id: string, {initiated_by_us}: Extract<VerificationView, {phase: 'requested'}>) => {
    const mine = flow?.personId === personId ? flow : null
    if (initiated_by_us) {
      heard.add(id)
      if (mine?.sending) mine.id ??= id // before that, it's one that was left
      return
    }
    if (id === mine?.id) return
    if (mine?.now.step === 'waiting' && mine.begins) {
      // Nothing of ours is open, so theirs does as well.
      if (!mine.id && !mine.sending) return accept(personId, id)
      return bothAsked(mine)
    }
    // Ours can be called off because of this one, which is called off next.
    if (!isDeclined(mine)) heard.add(id)
    askers.set(personId, id)
    void changed()
  }

  /** The engine's word that the emoji were confirmed isn't enough: they count as verified when it says so of them. */
  const finish = async (mine: Flow) => {
    if (mine.now.step !== 'matched') return failed(mine)(new Error('It ended before the emoji were confirmed here'))
    const isVerified = () => identities.look(mine.personId).then(({trust}) => trust === 'verified', () => false)
    const isSigned = await until(async () => mine !== flow || isVerified(), SIGNED_WITHIN_MS)
    show(mine, isSigned ? {step: 'done'} : {step: 'ended', why: 'failed'})
  }
  const advance = (mine: Flow, state: VerificationView) => {
    switch (state.phase) {
      case 'choose':
        if (!state.can_compare) return failed(mine)(new Error('The other side can’t compare emoji'))
        if (mine.begins) encryption.startSasVerification({user_id: mine.personId, flow_id: mine.id!}).catch(failed(mine))
        return
      case 'compare': return mine.now.step === 'waiting' ? show(mine, toCompare(state)) : undefined
      case 'done': return void finish(mine)
      case 'accepted_elsewhere':
      case 'cancelled':
        if (state.phase === 'cancelled' && mine.now.step === 'waiting') closeForAll(mine)
        return show(mine, calledOffAt(mine.now, state))
    }
  }

  onDispose(watchEncryption(engine, status => {
    hasKeys = holdsKeys(status) || (status.recovery === 'unknown' ? null : false)
    if (!hasKeys) leave()
    void changed()
  }))
  onDispose(engine.onEvent(event => {
    if (event.type !== 'verification' || event.user_id === userId) return
    const {user_id: personId, flow_id: id, state} = event
    if (state.phase === 'requested') return hearRequest(personId, id, state)
    if (askers.get(personId) === id) {
      askers.delete(personId)
      void changed()
    }
    if (flow?.personId !== personId) return
    if (id === flow.id) return isOver(flow.now) ? undefined : advance(flow, state)
    // Theirs, which the engine may tell of only once it has called off both. Ours may have been first.
    if (state.phase === 'cancelled' && !heard.has(id) && (flow.now.step === 'waiting' || isDeclined(flow))) bothAsked(flow)
  }))

  const asked = () => {
    // Anyone can send requests. Only those from someone with a chat of their own here are worth a question.
    const [found] = [...askers].filter(([personId]) => rooms().some(room => room.state === 'joined' && personIn(room) === personId))
    return found ? {id: found[1], personId: found[0]} : null
  }

  return {
    current: () => flow && {personId: flow.personId, now: flow.now},
    canVerify: () => hasKeys,
    asked,
    start: async personId => {
      if (personId === userId) throw new Error('This is for other people. Your own devices are in Settings.')
      if (!hasKeys) throw new Error('This device doesn’t have your account’s keys yet, so it can’t verify anyone.')
      const theirs = askers.get(personId)
      if (theirs) accept(personId, theirs)
      else await ask(personId)
    },
    match: async () => {
      const mine = flow
      if (!mine || mine.now.step !== 'compare') return
      show(mine, {step: 'matched'})
      await encryption.confirmVerification({user_id: mine.personId, flow_id: mine.id!}).catch(failed(mine))
    },
    differ: async () => {
      const mine = flow
      if (!mine || mine.now.step !== 'compare') return
      show(mine, {step: 'ended', why: 'different'})
      await callOff(mine.personId, mine.id!, true)
    },
    stop: () => {
      leave()
      void changed()
    },
    decline: () => {
      const request = asked()
      if (!request) return
      askers.delete(request.personId)
      void callOff(request.personId, request.id)
      void changed()
    },
  }
}
