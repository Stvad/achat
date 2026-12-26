import type {Engine} from '@/engine/engine'
import type {CoreEvent, SubscriptionId} from '@/engine/generated/protocol'

export interface Followed {
  started: Promise<SubscriptionId>
  stop(): void
}

/** Starts one of the engine's subscriptions and passes on its events, including those that arrive
 *  before the answer that names it. */
export const follow = <Answer extends {subscription: SubscriptionId}>(
  engine: Engine, request: () => Promise<Answer>, begin: (answer: Answer) => void, onEvent: (event: CoreEvent) => void,
): Followed => {
  let subscription: SubscriptionId | null = null
  let early: CoreEvent[] = []
  const pass = (event: CoreEvent) => 'subscription' in event && event.subscription === subscription && onEvent(event)
  const stopListening = engine.onEvent(event => {
    if (subscription === null) early.push(event)
    else pass(event)
  })
  const started = request().then(answer => {
    subscription = answer.subscription
    begin(answer)
    early.forEach(pass)
    early = []
    return answer.subscription
  })
  started.catch(stopListening)
  return {
    started,
    stop: () => {
      stopListening()
      started.then(subscription => engine.rpc.timeline.unsubscribe({subscription})).catch(() => {})
    },
  }
}
