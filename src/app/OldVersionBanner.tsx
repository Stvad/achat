import {useEffect, useState} from 'react'
import type {Engine} from '@/engine/engine'
import {hasOldVersion, retireOldVersion} from '@/engine/oldVersion'
import {watchEncryptionStatus} from '@/engine/recovery'
import {useAsk} from './ask'

/** Offers to delete what the matrix-js-sdk version of achat left here. Goes when `oldVersion.ts` does. */
export const OldVersionBanner = ({engine, userId}: {engine: Engine; userId: string}) => {
  const [shown, setShown] = useState(false)
  const [error, setError] = useState('')
  const ask = useAsk()
  useEffect(() => watchEncryptionStatus(engine, status => {
    if (status === 'ready') hasOldVersion(userId).then(setShown, e => console.warn('Can’t tell whether an old version left anything', e))
  }), [engine, userId])

  const erase = async () => {
    if (!(await ask({title: 'Delete what the earlier version of achat left on this device?', about: ['Its messages and keys are gone for good then. Check first that you can read your old messages here.'], yes: 'Delete the old copy', isForGood: true}))) return
    try {
      await retireOldVersion(userId)
      setShown(false)
    } catch (e) {
      setError(`That didn’t work. Try again later. (${(e as Error).message})`)
    }
  }
  if (!shown) return null
  return (
    <aside className="banner">
      <span>An earlier version of achat left its messages and keys on this device. Check that you can read your old messages here, then delete that copy.</span>
      <button className="chip" onClick={() => void erase()}>Delete the old copy</button>
      {error && <p className="error" role="alert">{error}</p>}
    </aside>
  )
}
