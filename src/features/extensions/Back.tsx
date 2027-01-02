import {useState} from 'react'
import {useExtensions} from '@/app/context'
import {dropSecondTap} from '@/app/settled'
import {useAttempt} from '../useAttempt'
import {OFF} from './Shown'
import * as texts from './texts'
import {nameOfBefore} from './versions'

/** To the version that the person had before, which can also be a newer one that they went back from. Only once: afterwards the same
 *  button would mean the opposite, under the finger or for a held key. */
export const Back = ({id}: {id: string}) => {
  const {own} = useExtensions()
  const {busy, error, attempt} = useAttempt()
  const [done, setDone] = useState<string | null>(null)
  if (done) return <span role="status">{texts.youAreBackTo(done)}</span>
  const previous = own.previous(id)
  if (!previous) return null
  const which = nameOfBefore(previous.from, own.list().find(each => each.id === id)?.from)
  return (
    <>
      <button className="chip" disabled={busy} onClick={event => {
        dropSecondTap(event)
        void attempt(async () => {
          await own.goBack(id)
          setDone(which)
        })
      }}>{texts.goBackTo(which)}{previous.wasOff ? ` ${texts.ifOff}` : OFF.includes(own.state(id).kind) && ` ${texts.andTurnItOn}`}</button>
      {error && <span className="error" role="alert">{error}</span>}
    </>
  )
}
