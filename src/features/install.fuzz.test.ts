import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'

type Step = 'offered' | 'pressed' | 'answered' | 'refused' | 'installed'
const steps = fc.array(fc.constantFrom<Step>('offered', 'pressed', 'answered', 'refused', 'installed'), {maxLength: 25})

fuzz('each of the browser’s events is good for one answer, and the newest is never lost', 150, fc.asyncProperty(steps, async all => {
  vi.resetModules()
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  localStorage.clear()
  const heard = new Map<string, (event: Event) => void>() // not the window's, where those of every case before would stay
  vi.stubGlobal('addEventListener', (type: string, listener: (event: Event) => void) => heard.set(type, listener))
  const tell = (event: Event) => heard.get(event.type)!(event)
  const {install, isInstallAnswered, wayToInstall} = await import('./installOffer')
  const asked: number[] = [] // the events, by their number
  const open: {event: number; end: PromiseWithResolvers<void>}[] = []
  /** What should be: the event to ask with next, and whether the line has had its answer. */
  let [events, newest, answered]: [number, number | null, boolean] = [0, null, false]
  for (const step of all) {
    if (step === 'offered') {
      const event = newest = ++events
      tell(Object.assign(new Event('beforeinstallprompt'), {prompt: () => {
        const end = Promise.withResolvers<void>()
        asked.push(event)
        open.push({event, end})
        return end.promise
      }}))
    } else if (step === 'pressed') {
      const before = asked.length
      install().catch(() => {})
      expect(asked.slice(before), 'at once, or the browser wouldn’t count it as a tap').toEqual(newest === null ? [] : [newest])
      newest = null
    } else if (step !== 'installed') {
      const question = open.shift()
      if (!question) continue
      if (step === 'answered') question.end.resolve()
      else question.end.reject(new Error('Not allowed'))
      await new Promise(resolve => setTimeout(resolve))
      if (step === 'answered') answered = true
      else newest ??= question.event // to try again
    } else {
      tell(new Event('appinstalled'))
      ;[newest, answered] = [null, true]
    }
    expect([wayToInstall(), isInstallAnswered()]).toEqual([newest === null ? null : 'ask', answered])
  }
  vi.unstubAllGlobals()
}))
