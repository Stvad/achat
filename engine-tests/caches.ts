// What a browser keeps for `caches`: by its address, on the device and not in a page.
import {ORIGIN} from './bundle.ts'

type Kept = Map<string, {body: ArrayBuffer; status: number; headers: [string, string][]}>
type Asked = RequestInfo | URL

/** `caches` for one page, which gets its answers by way of `answer`. */
export const createCaches = () => {
  const all = new Map<string, Kept>()
  const addressOf = (what: Asked) => new URL(what instanceof Request ? what.url : what, ORIGIN).href
  const find = (kept: Kept, what: Asked) => {
    const found = kept.get(addressOf(what))
    return found && new Response(found.body, {status: found.status, headers: found.headers})
  }
  return (answer: <T>(work: Promise<T>) => Promise<T> = work => work) => ({
    open: (name: string) => {
      const kept = all.get(name) ?? new Map() as Kept
      all.set(name, kept)
      const put = async (what: Asked, response: Response) => void kept.set(addressOf(what), {body: await response.arrayBuffer(), status: response.status, headers: [...response.headers]})
      return answer(Promise.resolve({
        match: (what: Asked) => answer(Promise.resolve(find(kept, what))),
        put: (what: Asked, response: Response) => answer(put(what, response)),
        delete: (what: Asked) => answer(Promise.resolve(kept.delete(addressOf(what)))),
      }))
    },
    match: (what: Asked) => answer(Promise.resolve([...all.values()].map(kept => find(kept, what)).find(Boolean))),
    keys: () => answer(Promise.resolve([...all.keys()])),
    delete: (name: string) => answer(Promise.resolve(all.delete(name))),
  })
}
