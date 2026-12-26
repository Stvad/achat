import type {ChatApi} from '@/chat/api'
import type {BackgroundWork} from './extensionPoints'

/** Starts all of it, and returns what ends it. One that fails doesn't stop the others. */
export const startBackground = (work: readonly BackgroundWork[], chat: ChatApi): (() => void) => {
  const attempt = (act: () => void) => {
    try {
      act()
    } catch (error) {
      console.warn('A feature’s work in the background failed', error)
    }
  }
  const endings: (() => void)[] = []
  for (const {start} of work) attempt(() => endings.push(start(chat)))
  return () => endings.forEach(attempt)
}
