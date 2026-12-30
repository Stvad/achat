/** One that the browser never answers would hold up every end. */
const HEARD_MS = 5000

/**
 * Knows which databases are just being opened, for the end of the engine's worker. If a worker is ended before it has heard that a database is open,
 * WebKit keeps that open for nobody until its tab is closed, also when the page is loaded anew. Then nothing can delete it, and signing out fails.
 */
export const watchOpenings = (databases: IDBFactory) => {
  const underWay = new Set<Promise<void>>()
  let isEnding = false
  const open = databases.open.bind(databases)
  databases.open = (...about) => {
    if (isEnding) throw new DOMException('The engine is ending.', 'InvalidStateError')
    const request = open(...about)
    const heard = new Promise<void>(resolve => {
      request.addEventListener('success', () => resolve())
      request.addEventListener('error', () => resolve())
    }).then(() => void underWay.delete(heard))
    underWay.add(heard)
    return request
  }
  return {
    /** Lets nothing be opened any more, and resolves once all that was is open, or it takes too long. The worker may be ended then: what it has open is closed with it. */
    end: async () => {
      isEnding = true
      await Promise.race([Promise.all(underWay), new Promise(resolve => setTimeout(resolve, HEARD_MS))])
    },
  }
}
