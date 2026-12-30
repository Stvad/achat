// What Settings says about whoever notes things about notifications here: the service worker (public/sw/notes.js). An empty list alone doesn't
// tell whether nothing happened, an older one was at work that noted nothing, or nothing can be kept.
interface Answer { since?: number; ms: number; failure?: string }

const ANSWERS_WITHIN_MS = 12_000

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
  const worker = (await navigator.serviceWorker?.getRegistration())?.active
  if (!worker) return undefined
  const answer = await ask(worker)
  if (!answer) return 'What shows notifications here didn’t answer. It may be from an older version of achat, which noted less. Close achat completely and open it again.'
  const {since, ms, failure} = answer
  return [
    since !== undefined && `What shows notifications here is from ${new Date(since).toLocaleString([], {dateStyle: 'short', timeStyle: 'short'})}. The one before may have noted less.`,
    failure === undefined ? `It can keep notes (${ms} ms).` : `It can’t keep notes now: ${failure}, after ${ms} ms.`,
  ].filter(Boolean).join(' ')
}
