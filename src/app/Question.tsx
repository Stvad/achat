import {useId, useState, type MouseEvent} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {dropSecondTap, settle, useSettled} from './settled'
import {Sheet} from './Sheet'
import {wakeTextBox} from './shortcuts/focus'
import {useLasting} from './useLasting'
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
export const Answers = ({yes, no = 'Cancel', isForGood = false, isSure = false, onAnswer}: Pick<Question, 'yes' | 'no' | 'isForGood'> & {/** They've said yes, and it isn't done yet. */ isSure?: boolean; onAnswer: (answer: 'yes' | 'no') => void}) => {
  const press = (answer: 'yes' | 'no') => (event: MouseEvent) => {
    dropSecondTap(event)
    onAnswer(answer)
  }
  return (
    <div className="answers to-question">
      <button className="secondary" ref={isForGood ? focusFirst : undefined} onClick={press('no')}>{no}</button>
      <button className={isForGood ? 'primary destructive' : 'primary'} ref={isForGood ? undefined : focusFirst} disabled={isSure} onClick={press('yes')}>{yes}</button>
    </div>
  )
}

/** So that something quick doesn't flicker. */
const PATIENCE_MS = 500
const Asked = ({question: {title, id, about, yes, ...buttons}, hasChanged, onYes, onNo}: {question: Question; hasChanged: boolean; onYes: () => void; onNo: (answer: 'no' | null) => void}) => {
  const described = useId()
  const settled = useSettled<HTMLDivElement>()
  const [isSure, setSure] = useState(false)
  const isSlow = useLasting(isSure, PATIENCE_MS)
  const says = [hasChanged && 'This has changed since you were asked, so please read it again.', ...about ?? []].filter(Boolean) as string[]
  return (
    <Sheet label={title} describedBy={id || says.length ? described : undefined} onClose={() => onNo(null)}>{() => (
      <div className="question" {...settled}>
        <h3>{title}</h3>
        {(id || says.length > 0) && <div id={described}>
          {id && <p className="quiet">{id}</p>}
          {says.map(text => <p key={text}>{text}</p>)}
        </div>}
        <Answers {...buttons} yes={isSlow ? 'One moment…' : yes} isSure={isSure} onAnswer={answer => {
          if (answer === 'no') return onNo(answer)
          setSure(true)
          onYes()
        }} />
      </div>
    )}</Sheet>
  )
}

/** What's asked at the moment. */
const open = new Set<string>()

/** In a root of its own, because whoever asks can be anywhere, also outside of any component. After a yes it waits for `again`, which says what would be asked
 *  by now, and gives that as well. Until then, closing it is still a no. It closes by itself with `signal`, and once `isHere` says that somebody is elsewhere. */
export const showQuestion = <Now,>(question: Question, {hasChanged, isHere, signal, again}: {hasChanged: boolean; isHere: () => boolean; signal: AbortSignal; again: () => Promise<Now>}) => new Promise<{answer: 'yes'; now: Now} | {answer: 'no' | null}>((resolve, reject) => {
  const words = JSON.stringify(question)
  if (open.has(words)) return resolve({answer: null})
  const place = document.body.appendChild(document.createElement('div'))
  const root = createRoot(place)
  /** Only the first counts. */
  const close = (tell: () => void) => {
    if (!open.delete(words)) return
    removeEventListener('hashchange', onMove)
    signal.removeEventListener('abort', callOff)
    place.querySelector('dialog')?.close() // first, because nothing under it can take the focus while it's open
    tell()
    queueMicrotask(() => { // not in the middle of drawing, which can be what calls it off
      root.unmount()
      place.remove()
      if (document.activeElement instanceof HTMLTextAreaElement) wakeTextBox()
    })
  }
  const callOff = () => close(() => {
    resolve({answer: null})
    settle([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body) // or a tap on its way to an answer would hit what lies there
  })
  const onMove = () => { if (!isHere()) callOff() }
  open.add(words)
  addEventListener('hashchange', onMove)
  signal.addEventListener('abort', callOff)
  flushSync(() => root.render(<Asked question={question} hasChanged={hasChanged} onNo={answer => close(() => resolve({answer}))}
    onYes={() => void again().then(now => close(() => resolve({answer: 'yes', now})), error => close(() => reject(error)))} />)) // or a tap could go through to what it lies over
})
