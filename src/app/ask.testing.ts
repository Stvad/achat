import {act} from 'react'
import {vi} from 'vitest'
import {SECOND_TAP_MS} from './settled'

const open = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].findLast(sheet => sheet.querySelector('.question'))
/** What the question that's open says, a line for each part, without its buttons. Null if there's none. */
export const asked = (): string | null => {
  const sheet = open()
  return sheet ? [...sheet.querySelectorAll('.question h3, .question p')].map(({textContent}) => textContent).join('\n') : null
}
const buttonsOf = (sheet: HTMLElement) => [...sheet.querySelectorAll('.question button')] as HTMLButtonElement[]

/** As from a person who has read it: not within the time in which a press is taken for the second half of the one before. Each is at a place of
 *  its own, or the next one could be taken for the second half of this one. */
let place = 5000
const press = (button: HTMLButtonElement) =>
  button.dispatchEvent(Object.defineProperty(new MouseEvent('click', {bubbles: true, cancelable: true, clientX: place += 100}), 'timeStamp', {value: performance.now() + SECOND_TAP_MS}))

/** Waits for a question, presses the button that says this, and gives what was asked. Null is for closing it without an answer. */
export const answer = async (words: string | null): Promise<string> => {
  const sheet = await vi.waitFor(() => open() ?? Promise.reject(new Error(`Nothing is asked that “${words}” could answer.`)))
  const question = asked()!
  const button = buttonsOf(sheet).find(({textContent}) => textContent === words)
  if (words !== null && !button) throw new Error(`“${question}” can’t be answered with “${words}”, only with ${buttonsOf(sheet).map(({textContent}) => `“${textContent}”`).join(' or ')}.`)
  await act(async () => { if (button) press(button); else sheet.close() })
  return question
}
/** The same while `work` goes on, which waits for the answer. Gives both. */
export const answering = async <Result>(words: string | null, work: () => Result | Promise<Result>): Promise<{question: string; result: Result}> => {
  let working!: Promise<Result>
  await act(async () => { working = Promise.resolve(work()); working.catch(() => {}) })
  const question = await answer(words)
  let result!: Result
  await act(async () => { result = await working })
  return {question, result}
}
