import {urlOf} from './syncBrake'

const IS_MESSAGE = /\/rooms\/[^/]+\/send\//
const IS_NEWS = /\/sync$/
const LONGEST_MS = 10_000

/** The engine knows a question to compare emoji, asked in a chat, only once the server has said that it took it, and drops what the other person answers before.
 *  News can bring that sooner, by another connection. So they wait for the question, from when it goes out until the engine is through with it. */
export const createQuestionFirst = () => {
  /** How many the engine is asking right now, and what news wait for. */
  let asking = 0
  let isKnown: PromiseWithResolvers<void> | null = null
  let tooLong: ReturnType<typeof setTimeout> | undefined
  const goOn = () => {
    clearTimeout(tooLong)
    isKnown?.resolve()
    isKnown = null
  }
  return {
    /** Around the call to the engine that asks. */
    ask: async <Answer>(question: () => Promise<Answer>): Promise<Answer> => {
      asking++
      try {
        return await question()
      } finally {
        asking--
        goOn()
      }
    },
    around: (send: typeof fetch): typeof fetch => async (input, init) => {
      const {pathname} = urlOf(input)
      if (asking && !isKnown && IS_MESSAGE.test(pathname)) {
        isKnown = Promise.withResolvers()
        tooLong = setTimeout(goOn, LONGEST_MS)
      }
      const answer = await send(input, init)
      if (IS_NEWS.test(pathname)) await isKnown?.promise
      return answer
    },
  }
}
