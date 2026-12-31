import type {ReactNode} from 'react'
import {useChat, useStayOpen} from '@/app/context'
import {useSettled} from '@/app/settled'
import type {ChatApi, Comparison} from '@/chat/api'
import './devices.css'

export interface ComparingWords {
  question: string
  /** What to look at, and what not to trust. */
  look: string
  almost: string
  /** What else may be the matter once that takes long. */
  slow: string
  why: Record<Exclude<Extract<Comparison, {step: 'ended'}>['why'], 'keyless' | 'unasked'>, string>
}
/** Only one's own device can be left without keys. */
const KEYLESS = 'This device counts as verified now, but your keys didn’t arrive. Compare once more, or use your recovery key.'
const UNASKED = 'The other device can’t be asked right now. Nothing was verified. Try again in a moment.'
export const DEVICES: ComparingWords = {
  question: 'Do both devices show the same?',
  look: 'In the same order. Look at the other device itself, not at a picture of it that somebody sent.',
  almost: 'The other device has to say so too.',
  slow: 'This takes longer than usual. If the other device still shows the emoji, press “They match” there. If it says that it’s verified already, its answer may have got lost on the way: start again.',
  why: {
    declined: 'The other device said no, or it took too long. Nothing was verified.',
    stopped: 'It was stopped on the other device, or took longer than a minute. Nothing was verified.',
    different: 'The emoji weren’t the same on both, so nothing was verified. Someone may be in between, or it’s not the device you think. In Settings, under “Your devices”, sign out any that you don’t know.',
    failed: 'That didn’t finish. Try again, or use your recovery key.',
  },
}

/** What both sides show from the first question to the end. `waiting` and `done` say what that means on this one.
 *  `answers` and `words` are for comparing with someone else than one's own devices. */
export const Comparing = ({now, waiting, done, again, close, answers, words = DEVICES}: {
  now: Comparison
  waiting: ReactNode
  done: ReactNode
  again: () => void
  close: () => void
  answers?: Pick<ChatApi['verification'], 'match' | 'differ'>
  words?: ComparingWords
}) => {
  const {verification} = useChat()
  const {match, differ} = answers ?? verification
  useStayOpen(now.step !== 'done' && now.step !== 'ended')
  // The next step can come at any moment, and would put “They match” under a finger that meant “Cancel”.
  const settled = useSettled<HTMLDivElement>()
  switch (now.step) {
    case 'waiting':
      return <div className="comparing" {...settled}>{waiting}{now.isSlow && <p>If nothing appears there, ask again.</p>}{(!now.asked || now.isSlow) && <button className="secondary" onClick={again}>Ask again</button>}<button className="secondary" onClick={close}>Cancel</button></div>
    case 'compare':
      return (
        <div className="comparing" {...settled}>
          <h3>{words.question}</h3>
          <p>{words.look}</p>
          {now.emoji.length
            ? <ol className="emoji-to-compare">{now.emoji.map(({symbol, name}, i) => <li key={i}><span aria-hidden="true">{symbol}</span>{name}</li>)}</ol>
            : <p className="numbers-to-compare">{now.numbers.join(' ')}</p>}
          <button className="primary" onClick={() => void match()}>They match</button>
          <button className="secondary" onClick={() => void differ()}>They don’t match</button>
        </div>
      )
    case 'matched':
      return (
        <div className="comparing" {...settled}>
          <h3>{now.isKeyless ? 'Not finished' : 'Almost done'}</h3>
          <p role="status">{now.isKeyless ? KEYLESS : now.isSlow ? words.slow : words.almost}</p>
          {now.isSlow && <button className="primary" onClick={again}>Start again</button>}
          <button className="secondary" onClick={close}>Cancel</button>
        </div>
      )
    case 'done':
      return <div className="comparing" {...settled}><h3>Verified</h3><p role="status">{done}</p><button className="primary" onClick={close}>Done</button></div>
    case 'ended':
      return (
        <div className="comparing" {...settled}>
          <h3>{now.why === 'keyless' ? 'Not finished' : 'Not verified'}</h3>
          <p role="alert">{now.why === 'keyless' ? KEYLESS : now.why === 'unasked' ? UNASKED : words.why[now.why]}</p>
          <button className="secondary" onClick={again}>Try again</button>
          <button className="secondary" onClick={close}>Close</button>
        </div>
      )
  }
}
