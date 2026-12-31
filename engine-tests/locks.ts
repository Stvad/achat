// The browser's locks, for the pages and workers of one device: https://w3c.github.io/web-locks. Node has its own, but for the whole process,
// and gives none back when a page ends.
interface Ask {name: string; mode: LockMode; clientId: string; grant: () => void; refuse: (why: Error) => void}
interface Held extends Ask {steal: () => void}

const stolen = () => new DOMException('The lock was stolen.', 'AbortError')

export const createLocks = () => {
  const held = new Set<Held>()
  const waiting: Ask[] = []
  const mayHave = ({name, mode}: Ask) => [...held].every(one => one.name !== name || (mode === 'shared' && one.mode === 'shared'))
  const next = () => {
    const blocked = new Set<string>()
    for (const ask of [...waiting]) {
      if (blocked.has(ask.name) || !mayHave(ask)) blocked.add(ask.name)
      else {
        waiting.splice(waiting.indexOf(ask), 1)
        ask.grant()
      }
    }
  }
  /** What one page or worker sees as `navigator.locks`. */
  const forClient = (clientId: string) => ({
    query: async () => ({
      held: [...held].map(({name, mode, clientId}) => ({name, mode, clientId})),
      pending: waiting.map(({name, mode, clientId}) => ({name, mode, clientId})),
    }),
    request: (name: string, ...given: [LockOptions, LockGrantedCallback<unknown>] | [LockGrantedCallback<unknown>]): Promise<unknown> => {
      const [{mode = 'exclusive', steal = false, ifAvailable = false, signal} = {}, act] = given.length === 1 ? [{}, given[0]] : given
      return new Promise((resolve, reject) => {
        const ask: Ask = {name, mode, clientId, refuse: reject, grant: () => {
          const mine: Held = {...ask, steal: () => { if (held.delete(mine)) reject(stolen()) }}
          held.add(mine)
          signal?.removeEventListener('abort', leave)
          void Promise.resolve().then(() => act({name, mode} as Lock)).then(resolve, reject).finally(() => { if (held.delete(mine)) next() })
        }}
        const leave = () => {
          if (!waiting.includes(ask)) return
          waiting.splice(waiting.indexOf(ask), 1)
          reject(signal!.reason as Error)
          next()
        }
        if (signal?.aborted) return reject(signal.reason as Error)
        if (steal) {
          held.forEach(one => one.name === name && one.steal())
          return ask.grant()
        }
        if (ifAvailable && (!mayHave(ask) || waiting.some(one => one.name === name))) return void Promise.resolve(act(null)).then(resolve, reject)
        signal?.addEventListener('abort', leave)
        waiting.push(ask)
        next()
      })
    },
  })
  /** As when a page is closed or a worker ends: whatever it had or waited for is over, and nobody there hears of it. */
  const end = (clientId: string) => {
    held.forEach(one => one.clientId === clientId && held.delete(one))
    waiting.splice(0, Infinity, ...waiting.filter(one => one.clientId !== clientId))
    next()
  }
  return {forClient, end}
}
