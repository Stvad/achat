import {useCallback, useEffect, useId, useRef, type MouseEvent} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {GONE} from './actions'
import {dropSecondTap, useSettled} from './settled'
import {Sheet} from './Sheet'
import {wakeTextBox} from './shortcuts/focus'
import {stayOpen} from './stayOpen'
import './ask.css'

// achat's own questions, in place of the browser's `confirm`. That stops the page, and this doesn't: anything can change while one is open.

export interface Question {
  title: string
  /** Somebody's whole id, on a line of its own, where no name can pass for it. */
  id?: string
  /** What happens then, a paragraph each. */
  about?: readonly (string | false | null | undefined)[]
  /** What the button does, in the words of the title. */
  yes: string
  no?: string
  /** It can't be undone. */
  isForGood?: boolean
}
/** Put together anew after a yes: what's done is what the question said. Null if it isn't possible any more. */
type Asking = Question | (() => Question | null | Promise<Question | null>)
/** Null if it was closed without an answer. */
export type Answer = 'yes' | 'no' | null

/** `showModal` goes by the attribute, which React's `autoFocus` doesn't set. */
const focusFirst = (button: HTMLButtonElement | null) => button?.setAttribute('autofocus', '')

/** The two buttons below a question in a sheet. Enter does what can be undone, and nothing else. */
export const Answers = ({yes, no = 'Cancel', isForGood = false, onAnswer}: Pick<Question, 'yes' | 'no' | 'isForGood'> & {onAnswer: (answer: 'yes' | 'no') => void}) => {
  const press = (answer: 'yes' | 'no') => (event: MouseEvent) => {
    if (event.detail > 0) dropSecondTap(event)
    onAnswer(answer)
  }
  return (
    <div className="answers">
      <button className="secondary" ref={isForGood ? focusFirst : undefined} onClick={press('no')}>{no}</button>
      <button className={isForGood ? 'primary destructive' : 'primary'} ref={isForGood ? undefined : focusFirst} onClick={press('yes')}>{yes}</button>
    </div>
  )
}

const Asked = ({question: {title, id, about, ...buttons}, hasChanged, onAnswer}: {question: Question; hasChanged: boolean; onAnswer: (answer: Answer) => void}) => {
  const described = useId()
  const settled = useSettled<HTMLDivElement>()
  return (
    <Sheet label={title} describedBy={described} onClose={() => onAnswer(null)}>{() => (
      <div className="question" {...settled}>
        <h3>{title}</h3>
        <div id={described}>
          {id && <p className="quiet">{id}</p>}
          {hasChanged && <p>Something has changed since you were asked.</p>}
          {about?.map(text => text && <p key={text}>{text}</p>)}
        </div>
        <Answers {...buttons} onAnswer={onAnswer} />
      </div>
    )}</Sheet>
  )
}

/** What closes each one that's open, by what it says. */
const open = new Map<string, () => void>()
/** Whoever asked is gone, such as with a new sign-in. */
export const callOffQuestions = () => open.forEach(callOff => callOff())

const put = (question: Question, hasChanged: boolean, at: string, signal?: AbortSignal) => new Promise<Answer>(resolve => {
  const words = JSON.stringify(question)
  if (open.has(words)) return resolve(null)
  const place = document.body.appendChild(document.createElement('div'))
  const root = createRoot(place)
  const answer = (given: Answer) => {
    if (!open.delete(words)) return
    removeEventListener('hashchange', onMove)
    signal?.removeEventListener('abort', callOff)
    place.querySelector('dialog')?.close() // first, because nothing under it can take the focus while it's open
    resolve(given)
    queueMicrotask(() => { // not in the middle of drawing, which can be what calls it off
      root.unmount()
      place.remove()
      if (document.activeElement instanceof HTMLTextAreaElement) wakeTextBox()
    })
  }
  const callOff = () => answer(null)
  const onMove = () => { if (location.hash !== at) callOff() }
  open.set(words, callOff)
  addEventListener('hashchange', onMove)
  signal?.addEventListener('abort', callOff)
  flushSync(() => root.render(<Asked question={question} hasChanged={hasChanged} onAnswer={answer} />)) // or a tap could go through to what it lies over
})

/** For where “no” leads somewhere, too. Otherwise it's `ask`. */
export const choose = async (asking: Asking, signal?: AbortSignal): Promise<Answer> => {
  const at = location.hash
  const build = typeof asking === 'function' ? asking : () => asking
  const ended = stayOpen()
  try {
    let question = await build()
    for (let hasChanged = false; ; hasChanged = true) {
      if (signal?.aborted || location.hash !== at) return null
      if (!question) throw new Error(GONE)
      const answer = await put(question, hasChanged, at, signal)
      if (answer !== 'yes') return answer
      const now = await build()
      if (signal?.aborted) return null
      if (JSON.stringify(now) === JSON.stringify(question)) return 'yes'
      question = now
    }
  } finally {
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
