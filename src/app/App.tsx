import {useCallback, useEffect, useMemo, useState} from 'react'
import {HttpApiEvent} from 'matrix-js-sdk'
import {createMatrixChat} from '@/chat/matrixChat'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {features} from '@/features'
import {forgetNotifications} from '@/features/messagePush'
import {completeOAuth, type OAuthCallback} from '@/matrix/auth'
import {connect, signOut, startSync, whenSynced, wipe, type Connection} from '@/matrix/client'
import {clearSession, loadSession, saveSession, type Session} from '@/matrix/session'
import {claimTab, isTabFree} from '@/matrix/soleTab'
import {AppProvider} from './context'
import {noticesFacet, sidePanelItemsFacet} from './extensionPoints'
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
          {runtime.read(noticesFacet).map(({id, Component}) => <Component key={id} />)}
          <RoomList selected={selected} />
          {runtime.read(sidePanelItemsFacet).map(({id, Component}) => <Component key={id} />)}
          <small className="quiet pad">{connection.client.getUserId()} · {__APP_VERSION__}</small>
        </nav>
        <main>{selected ? <RoomView key={selected} roomId={selected} /> : <p className="quiet pad">Pick a room.</p>}</main>
      </div>
    </AppProvider>
  )
}

type Phase =
  | {kind: 'elsewhere' | 'starting' | 'taken-over'}
  | {kind: 'running' | 'rejected'; connection: Connection}
  | {kind: 'failed'; message: string}

const Connected = ({onSignedOut}: {onSignedOut: () => void}) => {
  const [phase, setPhase] = useState<Phase>({kind: 'starting'})
  const [wanted, setWanted] = useState(false)
  useEffect(() => {
    let live: Connection | null = null
    let release: (() => void) | null = null
    let stopped = false
    const stop = () => {
      stopped = true
      live?.client.stopClient()
      release?.()
    }
    const run = async () => {
      if (!wanted && !(await isTabFree())) return setPhase({kind: 'elsewhere'})
      release = await claimTab(() => {
        stop()
        setPhase({kind: 'taken-over'})
      })
      if (stopped) return release()
      // Read only now: another tab may have refreshed the tokens or signed out meanwhile.
      const session = loadSession()
      if (!session) return onSignedOut()
      const connection = await connect(session)
      live = connection
      if (stopped) return connection.client.stopClient()
      // Not wiped here: the server can be wrong, and this may be the only copy of some keys.
      connection.client.on(HttpApiEvent.SessionLoggedOut, () => {
        stop()
        setPhase({kind: 'rejected', connection})
      })
      await startSync(connection.client)
      await whenSynced(connection.client)
      if (!stopped) setPhase({kind: 'running', connection})
    }
    run().catch(e => !stopped && setPhase({kind: 'failed', message: (e as Error).message}))
    return stop
  }, [wanted, onSignedOut])

  switch (phase.kind) {
    case 'starting':
      return <main className="gate"><p className="quiet">Loading your rooms… The first time can take a minute or two.</p></main>
    case 'elsewhere':
      return <main className="gate"><p>achat is open in another tab.</p><button className="primary" onClick={() => { setPhase({kind: 'starting'}); setWanted(true) }}>Use it here</button></main>
    case 'taken-over':
      return <main className="gate"><p>achat moved to another tab.</p><button className="primary" onClick={() => location.reload()}>Check again</button></main>
    case 'failed':
      return <main className="gate"><p className="error" role="alert">{phase.message}</p><button className="primary" onClick={() => location.reload()}>Try again</button></main>
    case 'rejected':
      return (
        <main className="gate">
          <p>The server says this device was signed out.</p>
          <button className="primary" onClick={() => location.reload()}>Try again</button>
          <button className="chip" onClick={() => void wipe(phase.connection).finally(onSignedOut)}>Erase messages and keys here, then sign in</button>
        </main>
      )
    case 'running':
      return <Shell connection={phase.connection} onSignOut={() => void signOut(phase.connection).finally(onSignedOut)} />
  }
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
  const ended = useCallback(() => {
    clearSession()
    forgetNotifications().catch(e => console.warn('Notifications not cleared', e))
    setError('')
    setSession(null)
  }, [])
  useEffect(() => {
    if (callback) completeOAuth(callback).then(start, e => setError((e as Error).message)).finally(() => setFinishing(false))
  }, [callback])

  if (finishing) return <main className="gate"><p className="quiet">Signing you in…</p></main>
  if (!session) return <SignIn key={error} initialError={error} onSession={start} />
  return <Connected onSignedOut={ended} />
}
