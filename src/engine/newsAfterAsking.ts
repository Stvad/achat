import {urlOf} from './syncBrake'

/** News of all chats waits for it, so no longer than that. */
export const LONGEST_MS = 15_000

/** Stands between the engine and the network, for when somebody is asked to compare emoji. The engine knows its own question only
 *  once the server has said that it has it, and drops a yes that comes before that. Then both would wait for ever. So what a
 *  sync brings meanwhile reaches the engine only once it's done with asking (`ask`), however that ends. */
export const holdNewsWhileAsking = (send: typeof fetch) => {
  const open = new Set<Promise<unknown>>()
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const answer = await send(input, init)
      if (urlOf(input).pathname.endsWith('/sync')) await Promise.all(open)
      return answer
    },
    ask: <T>(question: Promise<T>): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const ended = Promise.race([question.catch(() => {}), new Promise(resolve => { timer = setTimeout(resolve, LONGEST_MS) })]).finally(() => {
        clearTimeout(timer)
        open.delete(ended)
      })
      open.add(ended)
      return question
    },
  }
}
