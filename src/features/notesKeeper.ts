// What Settings says about whoever notes things about notifications here: the service worker (public/sw/notes.js). An empty list alone doesn't
// tell whether nothing happened, an older one was at work that noted nothing, or nothing can be kept.
import {timeOf} from './notificationNotes'

interface Answer { since?: number; ms: number; failure?: string }

const ANSWERS_WITHIN_MS = 12_000
const WHO = 'What shows notifications here'

const ask = (worker: ServiceWorker): Promise<Answer | null> => new Promise(resolve => {
  const {port1, port2} = new MessageChannel()
  const end = (answer: Answer | null) => {
    clearTimeout(timer)
    port1.close()
    resolve(answer)
  }
  const timer = setTimeout(end, ANSWERS_WITHIN_MS, null)
  port1.onmessage = ({data}: MessageEvent<Answer>) => end(data)
  worker.postMessage('how-notes-go', [port2])
})

/** Nothing where there's no service worker, as in a development build. */
export const aboutNotesKeeper = async (): Promise<string | undefined> => {
  const registration = await navigator.serviceWorker?.getRegistration()
  if (!registration?.active) return undefined
  const answer = await ask(registration.active)
  // However new the page is: the browser lets the one before finish first, and hands it every push until then.
  const waits = registration.waiting && 'A newer one is here, and waits until this one is done.'
  if (!answer) return [`${WHO} didn’t answer. It may be from an older version of achat, which noted less. Close achat completely and open it again.`, waits].filter(Boolean).join(' ')
  const {since, ms, failure} = answer
  return [
    since !== undefined && `${WHO} is from ${timeOf({at: since})}. An earlier one may have noted less.`,
    `${since === undefined ? WHO : 'It'} ${failure === undefined ? `can keep notes (${ms} ms).` : `can’t keep notes now (${ms} ms): ${failure.replace(/\.$/, '')}.`}`,
    waits,
  ].filter(Boolean).join(' ')
}
