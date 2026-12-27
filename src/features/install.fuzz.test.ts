import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'

type Step = 'offered' | 'pressed' | 'answered' | 'refused' | 'installed'
const steps = fc.array(fc.constantFrom<Step>('offered', 'pressed', 'answered', 'refused', 'installed'), {maxLength: 25})

fuzz('each of the browser’s events is good for one question, and the newest is never lost', 150, fc.asyncProperty(steps, async all => {
  vi.resetModules()
  vi.stubGlobal('matchMedia', () => ({matches: false}))
  localStorage.clear()
  const heard = new Map<string, (event: Event) => void>() // not the window's, where those of every case before would stay
  vi.stubGlobal('addEventListener', (type: string, listener: (event: Event) => void) => heard.set(type, listener))
  const tell = (event: Event) => heard.get(event.type)!(event)
  const {install, isInstallAnswered, wayToInstall} = await import('./installOffer')
  /** By the number of the event. */
  const [asked, open]: [number[], {answer: () => void}[]] = [[], []]
  /** What should be: the event to ask with next, and whether the line may still show. */
  let [events, newest, answered, refuses]: [number, number | null, boolean, boolean] = [0, null, false, false]
  const press = async () => {
    const before = asked.length
    const done = install().then(() => 'answered', () => 'refused')
    expect(asked.slice(before), 'asks at once, or the browser wouldn’t count it as a tap').toEqual(newest === null ? [] : [newest])
    return done
  }
  for (const step of all) {
    if (step === 'offered') {
      const mine = newest = ++events
      tell(Object.assign(new Event('beforeinstallprompt'), {prompt: () => {
        asked.push(mine)
        return refuses ? Promise.reject(new Error('Not allowed')) : new Promise<void>(resolve => open.push({answer: resolve}))
      }}))
    } else if (step === 'pressed') {
      void press()
      newest = null
    } else if (step === 'refused') {
      refuses = true
      expect(await press()).toBe(newest === null ? 'answered' : 'refused')
      refuses = false
    } else if (step === 'answered') {
      answered ||= open.length > 0
      open.shift()?.answer()
      await new Promise(resolve => setTimeout(resolve))
    } else {
      tell(new Event('appinstalled'))
      ;[newest, answered] = [null, true]
    }
    expect([wayToInstall(), isInstallAnswered()]).toEqual([newest === null ? null : 'ask', answered])
  }
  vi.unstubAllGlobals()
}))
