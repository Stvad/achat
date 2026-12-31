// Messages and the notification test share one subscription, and the browser can take longer to make one than they wait.
import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz, mostly} from '@/fuzz.testing'

type Step = 'messages on' | 'messages off' | 'test on' | 'test finds it dead' | 'test off' | 'sign out'
const steps = fc.array(fc.record({
  step: fc.constantFrom<Step[]>('messages on', 'messages off', 'test on', 'test finds it dead', 'test off', 'sign out'),
  then: fc.constantFrom(0, 1, 3, 30, 45, 100),
}), {minLength: 1, maxLength: 8})
/** How each `subscribe` ends, in turn. */
const answers = fc.array(fc.record({after: fc.constantFrom(0, 1, 4, 30, 41, 60), works: mostly}), {minLength: 12, maxLength: 12})

const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000)

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

fuzz('leads messages to the subscription that’s there, and to none once they’re off', 150, fc.asyncProperty(steps, answers, async (steps, answers) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']}) // for each case, because fast-check has a clock of its own
  localStorage.clear()
  vi.resetModules()
  let key: string | null = null
  let made = 0
  const dead = new Set<string>()
  const homeserver = new Set<string>()
  const existing = () => {
    const own = key
    return own && {
      toJSON: () => ({endpoint: `https://push.example/${own}`, keys: {p256dh: own, auth: 'auth'}}),
      unsubscribe: async () => { if (key === own) key = null; return true },
    }
  }
  const pushManager = {
    getSubscription: async () => existing(),
    subscribe: async () => {
      const mine = made++
      const {after, works} = answers[mine % answers.length]
      await new Promise(resolve => setTimeout(resolve, after * 1000))
      if (!works) throw new DOMException('Registration failed - push service error', 'AbortError')
      key ??= `key${mine}`
      return existing()
    },
  }
  const registration = {pushManager, active: {postMessage: () => {}}, getNotifications: async () => []}
  vi.stubGlobal('navigator', {userAgent: '', platform: '', maxTouchPoints: 0, onLine: true, serviceWorker: {getRegistration: async () => registration, ready: Promise.resolve(registration)}})
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', {permission: 'granted', requestPermission: async () => 'granted'})
  vi.stubGlobal('keptForNotifications', {make: async () => ({put: async () => {}}), forget: async () => {}})
  vi.stubGlobal('fetch', async (path: string, init?: {body: string}) => {
    if (path !== '/push/test/subscribe') return Response.json({publicKey: 'public'})
    const {subscription} = JSON.parse(init!.body) as {subscription: {keys: {p256dh: string}}}
    return dead.has(subscription.keys.p256dh) ? Response.json({error: 'gone'}, {status: 410}) : Response.json({endsAt: Date.now() + 1e9})
  })
  const registrar = {
    session: 'here',
    register: async ({key}: {key: string}) => void homeserver.add(key),
    unregister: async (key: string) => void homeserver.delete(key),
    isRegistered: async (key: string) => homeserver.has(key),
  }
  const messages = await import('./messagePush')
  const test = await import('./pushTestDevice')
  const does: Record<Step, () => unknown> = {
    'messages on': () => messages.turnOnMessagePush(registrar),
    'messages off': () => messages.turnOffMessagePush(registrar),
    'test on': () => test.turnOn('Phone'),
    'test finds it dead': () => {
      if (key) dead.add(key)
      return test.turnOn('Phone')
    },
    'test off': () => test.turnOff(),
    'sign out': () => messages.forgetNotifications(() => true),
  }
  const stop = messages.keepMessagePushWorking(registrar)
  for (const {step, then} of steps) {
    void Promise.resolve(does[step]()).catch(() => {})
    await seconds(then)
  }
  await seconds(1000)
  stop()
  vi.useRealTimers()

  // Signing out can't tell the homeserver, and the test may keep the subscription.
  const mayBeLeft = steps.findLast(({step}) => step === 'messages on' || step === 'sign out')?.step === 'sign out' && test.currentState().kind === 'on'
  if (key && messages.messagePushState().kind === 'on') expect([...homeserver]).toContain(key)
  else if (key && !mayBeLeft) expect([...homeserver]).not.toContain(key)
}))
