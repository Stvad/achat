// What a browser keeps for `caches`: by its address, on the device and not in a page.
import {ORIGIN} from './bundle.ts'

type Kept = Map<string, {body: ArrayBuffer; status: number; headers: [string, string][]}>

export const createCaches = () => {
  const all = new Map<string, Kept>()
  const addressOf = (what: RequestInfo | URL) => new URL(what instanceof Request ? what.url : what, ORIGIN).href
  const find = (kept: Kept | undefined, what: RequestInfo | URL) => {
    const found = kept?.get(addressOf(what))
    return found && new Response(found.body, {status: found.status, headers: found.headers})
  }
  const open = async (name: string) => {
    const kept = all.get(name) ?? new Map() as Kept
    all.set(name, kept)
    return {
      match: async (what: RequestInfo | URL) => find(kept, what),
      put: async (what: RequestInfo | URL, answer: Response) => void kept.set(addressOf(what), {body: await answer.arrayBuffer(), status: answer.status, headers: [...answer.headers]}),
      keys: async () => [...kept.keys()].map(address => new Request(address)),
      delete: async (what: RequestInfo | URL) => kept.delete(addressOf(what)),
    }
  }
  return {
    open,
    match: async (what: RequestInfo | URL) => [...all.values()].map(kept => find(kept, what)).find(Boolean),
    has: async (name: string) => all.has(name),
    keys: async () => [...all.keys()],
    delete: async (name: string) => all.delete(name),
  }
}
