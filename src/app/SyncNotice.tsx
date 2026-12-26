import {useEffect, useState} from 'react'
import type {Engine} from '@/engine/engine'
import {useNoConnection} from './connection'
import {useStill} from './still'

/** Over everything else, because without it a conversation only looks quiet. */
export const SyncNotice = ({engine}: {engine: Engine}) => {
  const [failing, setFailing] = useState(false)
  useEffect(() => engine.onSyncState(state => {
    if (state !== 'stuck') setFailing(state === 'failing')
  }), [engine])
  const noConnection = useNoConnection(engine)
  const shown = useStill(failing ? 'failing' : noConnection ? 'offline' : null)
  if (shown === null) return null
  if (shown === 'offline') return <p className="sync-notice offline" role="status">No connection. What you write goes out when it’s back.</p>
  return (
    <aside className="banner sync-notice" role="status">
      <span>New messages aren’t arriving. achat keeps trying.</span>
      <button className="chip" onClick={() => location.reload()}>Restart achat</button>
    </aside>
  )
}
