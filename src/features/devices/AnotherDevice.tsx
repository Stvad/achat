import {useEffect} from 'react'
import {useChat, useChatData} from '@/app/context'
import {goInstead, roomListHref} from '@/app/route'
import {useAttempt} from '../useAttempt'
import {Comparing} from './Comparing'

/** The screen on a new device that gets the keys from another one. As long as it's open, it takes up what that one starts. */
export const AnotherDevice = () => {
  const {verification} = useChat()
  const now = useChatData(chat => chat.verification.current(), [])
  const isKeyless = useChatData(chat => chat.verification.isKeyless(), [])
  const {busy, error, attempt} = useAttempt()
  useEffect(() => () => verification.stop(), [verification])
  const ask = () => void attempt(verification.join)
  if (now) {
    return (
      <Comparing now={now} again={ask} close={() => goInstead(roomListHref)} done="This device gets your keys now. Older messages open in a moment."
        waiting={<>
          <h3 role="status">Waiting for your other device</h3>
          <ul>
            <li><b>achat:</b> open Settings there. Under “Your devices”, {isKeyless ? 'press “Verify again” beside this one. If it isn’t there, first press “It’s one that’s verified already”.' : 'press “Verify” beside this one.'}</li>
            <li><b>Element:</b> accept the question that appears there, and choose to compare emoji.</li>
          </ul>
        </>} />
    )
  }
  return (
    <div className="comparing">
      <h3>Unlock with another device</h3>
      <p>If you’re signed in on another phone or computer, it can give this one your keys. Have it at hand: you’ll compare a few emoji on both.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy} onClick={ask}>Ask my other devices</button>
    </div>
  )
}
