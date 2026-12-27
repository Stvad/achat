import {useSyncExternalStore} from 'react'
import * as device from './device'

export const CRASHED = 'achat ended while it was transcribing or about to, probably because this device ran out of memory. It no longer does that by itself.'

export const CrashNotice = () => {
  const {crashed} = useSyncExternalStore(device.subscribe, device.current)
  if (!crashed) return null
  return (
    <aside className="banner">
      <span>{CRASHED}</span>
      <button className="chip" onClick={() => device.setAutomatic(false)}>OK</button>
    </aside>
  )
}
