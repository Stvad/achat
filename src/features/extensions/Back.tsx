import {useState} from 'react'
import {useExtensions} from '@/app/context'
import {dropSecondTap} from '@/app/settled'
import {useAttempt} from '../useAttempt'
import {OFF} from './Shown'

/** To the version that the person had before, which can also be a newer one that they went back from. Only once: afterwards the same
 *  button would mean the opposite, under the finger or for a held key. */
export const Back = ({id}: {id: string}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [isDone, setDone] = useState(false)
  if (isDone) return <span role="status">That’s the one you had before.</span>
  const previous = own.previous(id)
  if (!previous) return null
  return (
    <>
      <button className="chip" disabled={busy} onClick={event => {
        dropSecondTap(event)
        void attempt(async () => {
          await own.goBack(id)
          setDone(true)
        })
      }}>Back to the one you had before{previous.wasOff ? ', which was off' : OFF.includes(own.state(id).kind) && ', and turn on'}</button>
      {error && <span className="error" role="alert">{error}</span>}
    </>
  )
}
