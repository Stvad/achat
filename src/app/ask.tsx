import {useCallback, useEffect, useRef} from 'react'
import {GONE} from './actions'
import {showQuestion, type Answer, type Question} from './Question'
import {hasLedOn} from './route'
import {stayOpen} from './stayOpen'

export {Answers, type Answer, type Question} from './Question'

// achat's own questions, in place of the browser's `confirm`. That stops the page, and this doesn't: anything can change while one is open.

/** Put together anew after a yes: what's done is what the question said. Null if it isn't possible any more. */
type Asking = Question | (() => Question | null | Promise<Question | null>)
const underWay = new Set<AbortController>()
/** Once the login has ended, also those that are still being put together. */
export const callOffQuestions = () => underWay.forEach(each => each.abort())
const startHere = () => {
  let at = location.hash
  return () => {
    if (hasLedOn(at, location.hash)) at = location.hash
    return location.hash === at
  }
}
/** For where “no” leads somewhere, too. Otherwise it's `ask`. */
export const choose = async (asking: Asking, ofWhatAsks?: AbortSignal): Promise<Answer> => {
  const isHere = startHere()
  const calledOff = new AbortController() // and not `AbortSignal.any`: WebKit forgets those
  const {signal} = calledOff
  const callOff = () => calledOff.abort()
  underWay.add(calledOff)
  ofWhatAsks?.addEventListener('abort', callOff)
  const build = async () => (typeof asking === 'function' ? asking() : asking)
  const ended = stayOpen()
  try {
    let question = await build()
    for (let hasChanged = false; ; hasChanged = true) {
      if (signal.aborted || !isHere()) return null
      if (!question) throw new Error(GONE)
      const given = await showQuestion(question, {hasChanged, isHere, signal, again: build})
      if (given.answer !== 'yes') return given.answer
      if (JSON.stringify(given.now) === JSON.stringify(question)) return 'yes'
      question = given.now
    }
  } finally {
    underWay.delete(calledOff)
    ofWhatAsks?.removeEventListener('abort', callOff)
    ended()
  }
}
/** Whether somebody said yes. Once they're elsewhere, or the same is asked already, it's a no. */
export const ask = async (asking: Asking, signal?: AbortSignal): Promise<boolean> => await choose(asking, signal) === 'yes'

/** `ask` for something on the screen: one at a time, and it's a no once that's gone. */
export const useAsk = () => {
  const there = useRef<AbortController | null>(null)
  const isAsking = useRef(false)
  useEffect(() => {
    const here = there.current = new AbortController()
    return () => here.abort()
  }, [])
  return useCallback(async (asking: Asking): Promise<boolean> => {
    if (isAsking.current) return false
    isAsking.current = true
    try {
      return await ask(asking, there.current!.signal)
    } finally {
      isAsking.current = false
    }
  }, [])
}
