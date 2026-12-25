import {useEffect, useMemo, useState} from 'react'
import {HttpApiEvent} from 'matrix-js-sdk'
import {createMatrixChat} from '@/chat/matrixChat'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {features} from '@/features'
import {completeOAuth, type OAuthCallback} from '@/matrix/auth'
import {connect, signOut, startSync, whenSynced, type Connection} from '@/matrix/client'
import {clearSession, loadSession, saveSession, type Session} from '@/matrix/session'
import {AppProvider} from './context'
import {RecoveryBanner} from './RecoveryBanner'
import {RoomList} from './RoomList'
import {RoomView} from './RoomView'
import {useSelectedRoom} from './route'
import {SignIn} from './SignIn'
import {useUpdateReady} from './updates'

const Shell = ({connection, onSignOut}: {connection: Connection; onSignOut: () => void}) => {
  const selected = useSelectedRoom()
  const updateReady = useUpdateReady()
  const chat = useMemo(() => createMatrixChat(connection.client), [connection])
  useEffect(() => () => chat.dispose(), [chat])
  const runtime = useMemo(() => resolveAppRuntimeSync(features, {overrides: new Map()}), [])
  return (
    <AppProvider chat={chat} runtime={runtime}>
      <div className="shell" data-view={selected ? 'room' : 'list'}>
        <nav>
          <header className="bar"><h1>achat</h1>
            <button className="chip" onClick={() => confirm('Sign out and delete this device’s messages and keys?') && onSignOut()}>Sign out</button>
          </header>
          {updateReady && <aside className="banner"><span>A new version is ready.</span><button className="chip" onClick={() => location.reload()}>Reload</button></aside>}
          <RecoveryBanner connection={connection} />
          <RoomList selected={selected} />
          <small className="quiet pad">{connection.client.getUserId()} · {__APP_VERSION__}</small>
        </nav>
        <main>{selected ? <RoomView key={selected} roomId={selected} /> : <p className="quiet pad">Pick a room.</p>}</main>
      </div>
    </AppProvider>
  )
}

const Connected = ({session, onSignedOut}: {session: Session; onSignedOut: (reason?: string) => void}) => {
  const [connection, setConnection] = useState<Connection | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live: Connection | null = null
    let cancelled = false
    const run = async () => {
      live = await connect(session)
      if (cancelled) return live.client.stopClient()
      live.client.on(HttpApiEvent.SessionLoggedOut, () => onSignedOut('You were signed out. Sign in again to continue.'))
      await startSync(live.client)
      await whenSynced(live.client)
      if (!cancelled) setConnection(live)
    }
    run().catch(e => !cancelled && setError((e as Error).message))
    return () => {
      cancelled = true
      live?.client.stopClient()
    }
  }, [session, onSignedOut])
  if (error) return <main className="gate"><p className="error" role="alert">{error}</p><button className="primary" onClick={() => location.reload()}>Try again</button></main>
  if (!connection) return <main className="gate"><p className="quiet">Loading your rooms… The first time can take a minute or two.</p></main>
  return <Shell connection={connection} onSignOut={() => void signOut(connection, session).finally(() => onSignedOut())} />
}

export const App = ({callback}: {callback: OAuthCallback | null}) => {
  const [session, setSession] = useState(loadSession)
  const [finishing, setFinishing] = useState(!!callback)
  const [error, setError] = useState('')

  const start = (next: Session) => {
    saveSession(next)
    void navigator.storage?.persist?.() // ask the browser not to evict the encryption keys
    setError('')
    setSession(next)
  }
  const [ended] = useState(() => (reason?: string) => {
    clearSession()
    setError(reason ?? '')
    setSession(null)
  })
  useEffect(() => {
    if (callback) completeOAuth(callback).then(start, e => setError((e as Error).message)).finally(() => setFinishing(false))
  }, [callback])

  if (finishing) return <main className="gate"><p className="quiet">Signing you in…</p></main>
  if (!session) return <SignIn key={error} initialError={error} onSession={start} />
  return <Connected session={session} onSignedOut={ended} />
}
