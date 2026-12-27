// Installing achat as an app, where it runs in a browser. No UI framework, so that a shortcut or another button can do it too.
import {isInstalled, pushSupport} from './pushSubscription'

/** Only Chromium has it, so TypeScript doesn't. */
interface InstallEvent extends Event {
  /** Works once for each event. */
  prompt(): Promise<unknown>
  userChoice: Promise<unknown>
}

const ANSWERED_KEY = 'achat.install-answered'

let ready: InstallEvent | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())
export const subscribeToInstalling = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether achat can bring up the browser's question, or can only say how it's done. Null where it's installed, or can't be. */
export const wayToInstall = (): 'ask' | 'by-hand' | null => {
  if (isInstalled()) return null
  if (pushSupport() === 'needs-home-screen') return 'by-hand'
  return ready && 'ask'
}

/** About this device and not the account, so it stays after signing out. */
export const isInstallAnswered = (): boolean => localStorage.getItem(ANSWERED_KEY) !== null
export const answerInstall = (): void => {
  localStorage.setItem(ANSWERED_KEY, 'yes')
  tell()
}

const ask = async () => {
  const asked = ready
  if (!asked) return
  try {
    await asked.prompt()
  } catch (cause) {
    throw new Error('The browser didn’t ask. Try again, or look for “Install” in the browser’s menu.', {cause})
  }
  await asked.userChoice
  if (ready === asked) ready = null // after a no, the browser may already have sent the next one
  answerInstall()
}
let asking: Promise<void> | null = null
/** Call this directly from a tap: the browser asks only then. Done once the person has answered. */
export const install = (): Promise<void> => (asking ??= ask().finally(() => { asking = null }))

// Not in a component, because the browser can be ready before React is, and says so only once.
addEventListener('beforeinstallprompt', event => {
  event.preventDefault() // or Chrome on Android shows a bar of its own, too
  ready = event as InstallEvent
  tell()
})
addEventListener('appinstalled', () => {
  ready = null
  answerInstall()
})
