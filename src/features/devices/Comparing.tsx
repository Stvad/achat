import type {ReactNode} from 'react'
import {useChat, useStayOpen} from '@/app/context'
import type {Comparison} from '@/chat/api'

const WHY: Record<Extract<Comparison, {step: 'ended'}>['why'], string> = {
  declined: 'The other device said no, or it took too long. Nothing was verified.',
  stopped: 'It was stopped on the other device, or took longer than a minute. Nothing was verified.',
  different: 'The emoji weren’t the same on both, so nothing was verified. Someone may be in between, or it’s not the device you think. In Settings, under “Your devices”, sign out any that you don’t know.',
  failed: 'That didn’t finish. Try again, or use your recovery key.',
}

/** What both devices show from the first question to the end. `waiting` and `done` say what that means on this one. */
export const Comparing = ({now, waiting, done, again, close}: {now: Comparison; waiting: ReactNode; done: ReactNode; again: () => void; close: () => void}) => {
  const {verification} = useChat()
  useStayOpen(now.step !== 'done' && now.step !== 'ended')
  switch (now.step) {
    case 'waiting':
      return <div className="comparing">{waiting}{!now.asked && <button className="secondary" onClick={again}>Ask again</button>}<button className="secondary" onClick={close}>Cancel</button></div>
    case 'compare':
      return (
        <div className="comparing">
          <h3>Do both devices show the same?</h3>
          <p>In the same order. Look at the other device itself, not at a picture of it that somebody sent.</p>
          {now.emoji.length
            ? <ol className="emoji-to-compare">{now.emoji.map(({symbol, name}, i) => <li key={i}><span aria-hidden="true">{symbol}</span>{name}</li>)}</ol>
            : <p className="numbers-to-compare">{now.numbers.join(' ')}</p>}
          <button className="primary" onClick={() => void verification.match()}>They match</button>
          <button className="secondary" onClick={() => void verification.differ()}>They don’t match</button>
        </div>
      )
    case 'matched':
      return <div className="comparing"><h3>Almost done</h3><p role="status">The other device has to say so too.</p><button className="secondary" onClick={close}>Cancel</button></div>
    case 'done':
      return <div className="comparing"><h3>Verified</h3><p role="status">{done}</p><button className="primary" onClick={close}>Done</button></div>
    case 'ended':
      return (
        <div className="comparing">
          <h3>Not verified</h3>
          <p role="alert">{WHY[now.why]}</p>
          <button className="secondary" onClick={again}>Try again</button>
          <button className="secondary" onClick={close}>Close</button>
        </div>
      )
  }
}
