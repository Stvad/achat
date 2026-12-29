import {useEffect, useState} from 'react'
import type {Me} from '@/engine/recovery'
import {forgetPutOffOf, isPutOff, putOff} from './recovery/later'
import {UnlockForm} from './recovery/UnlockForm'
import {UnlockWays} from './recovery/UnlockWays'
import {useHeld, useRecovery, type RecoveryState} from './recovery/useRecovery'
import {recoveryHref} from './route'
import {useStill} from './still'
import {useLasting} from './useLasting'

/** After a comparison of emoji, the other keys are here before the backup is. */
const CONNECTS_WITHIN_MS = 5000
const UNOPENED = 'This device is verified, but not connected to the backup of your messages. Older ones may stay locked, and new ones may be lost with this device.'

/** Always the same component, so that an open form stays open when only the state changes. */
const Unlock = ({me, text, isWaiting = false, onHold, onLater}: {me: Me; text: string; isWaiting?: boolean; onHold: (on: boolean) => void; onLater?: () => void}) => {
  const [open, setOpen] = useState(false)
  const later = onLater && <button type="button" className="chip" onClick={onLater}>Later</button>
  if (open) return <UnlockForm me={me} className="banner" onHold={onHold}><a href={recoveryHref}>I can’t find it</a>{later}</UnlockForm>
  return (
    <aside className="banner">
      <span>{text}</span>
      {!isWaiting && <span className="choices"><UnlockWays />{later}<button className="chip" onClick={() => setOpen(true)}>Enter recovery key</button></span>}
    </aside>
  )
}

const INVITATION: [text: string, action: string] = ['If you lose this device, you lose your messages. A recovery key brings them back.', 'Set it up']
const INVITATIONS: Partial<Record<RecoveryState, [text: string, action: string]>> = {
  new: INVITATION,
  unfinished: INVITATION,
  unsaved: ['Your recovery key isn’t saved yet. Without it, losing this device means losing your messages.', 'Save one'],
  stranded: ['Your encryption keys aren’t on this device, and there’s no recovery key for them.', 'What to do'],
}

export const RecoveryBanner = ({me}: {me: Me}) => {
  // Still on both sides: what's held is what the person saw when they pressed, and letting go of it moves the list below.
  const [held, hold] = useHeld(useStill(useRecovery(me)))
  const state = useStill(held)
  const isLasting = useStill(useLasting(state === 'unopened', CONNECTS_WITHIN_MS))
  const [, setPutOff] = useState(0)
  const userId = me.session.user_id
  // Once it's solved, or it would hide the next time, too.
  useEffect(() => { if (state && state !== 'unopened') forgetPutOffOf(userId, 'unopened') }, [state, userId])
  if (state === 'locked') return <Unlock me={me} text="Unlock your encrypted history on this device." onHold={hold} />
  if (!state || isPutOff(userId, state)) return null
  const later = () => {
    putOff(userId, state)
    setPutOff(n => n + 1)
  }
  if (state === 'unopened') return <Unlock me={me} text={isLasting ? UNOPENED : 'Connecting to the backup of your messages…'} isWaiting={!isLasting} onHold={hold} onLater={later} />
  const invitation = INVITATIONS[state]
  return invitation && (
    <aside className="banner">
      <span>{invitation[0]}</span>
      <span className="choices"><button className="chip" onClick={later}>Later</button><a className="chip" href={recoveryHref}>{invitation[1]}</a></span>
    </aside>
  )
}
