// Lets one worker end with another, however that one ends: by its page, by itself, or because another tab took its place.

/** Resolves with the name of a lock that this worker has from now on. The browser frees it when the worker is gone. */
export const holdLifeline = (): Promise<string> => new Promise((held, failed) => {
  const name = `achat-lifeline ${Math.random()}`
  navigator.locks.request(name, () => {
    held(name)
    return new Promise<never>(() => {})
  }).catch(failed)
})

/** Resolves once the worker with that lifeline is gone. */
export const untilGone = (lifeline: string): Promise<void> => navigator.locks.request(lifeline, () => {})
