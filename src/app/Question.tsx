import {useId, type MouseEvent} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {dropSecondTap, useSettled} from './settled'
import {Sheet} from './Sheet'
import {wakeTextBox} from './shortcuts/focus'
import './Question.css'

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
    <div className="answers to-question">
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

/** In a root of its own, because whoever asks can be anywhere, also outside of any component. Once they're no longer `at` that address, it closes. */
export const showQuestion = (question: Question, {hasChanged, at, signal}: {hasChanged: boolean; at: string; signal?: AbortSignal}) => new Promise<Answer>(resolve => {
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

