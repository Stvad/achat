import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {createEngineChat} from '@/chat/engineChat'
import {signOut, wipe} from '@/engine/device'
import {startEngine, type Engine} from '@/engine/engine'
import type {SessionInfo} from '@/engine/generated/protocol'
import {completeOAuth, type OAuthCallback} from '@/engine/oauth'
import {retireOldVersion} from '@/engine/oldVersion'
import {watchEncryptionStatus} from '@/engine/recovery'
import {claimTab, isTabFree} from '@/engine/soleTab'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {features} from '@/features'
import {forgetNotifications} from '@/features/messagePush'
import {AppProvider, useChatData} from './context'
import {noticesFacet, sidePanelItemsFacet} from './extensionPoints'
import {RecoveryBanner} from './RecoveryBanner'
import {RoomList} from './RoomList'
import {RoomView} from './RoomView'
import {useRoute} from './route'
import {SignIn, type PasswordSignIn} from './SignIn'
import {useUpdateReady} from './updates'

const Rooms = ({selected}: {selected: string | null}) =>
  useChatData(chat => chat.ready(), []) ? <RoomList selected={selected} /> : <p className="quiet pad">Loading your rooms…</p>

const Shell = ({engine, session, onSignOut}: {engine: Engine; session: SessionInfo; onSignOut: () => void}) => {
  const {roomId: selected, panel, argument} = useRoute()
  const updateReady = useUpdateReady()
  const chat = useMemo(() => createEngineChat(engine, {userId: session.user_id, deviceId: session.device_id}), [engine, session])
  useEffect(() => () => chat.dispose(), [chat])
  useEffect(() => watchEncryptionStatus(engine, status => {
    if (status === 'ready') retireOldVersion(session.user_id).catch(e => console.warn('The old version’s data stays for now', e))
  }), [engine, session])
  const runtime = useMemo(() => resolveAppRuntimeSync(features, {overrides: new Map()}), [])
  return (
    <AppProvider chat={chat} runtime={runtime}>
      <div className="shell" data-view={selected ? 'room' : 'list'}>
        <nav>
          <header className="bar"><h1>achat</h1>
            <button className="chip" onClick={() => confirm('Sign out and delete this device’s messages and keys?') && onSignOut()}>Sign out</button>
          </header>
          {updateReady && <aside className="banner"><span>A new version is ready.</span><button className="chip" onClick={() => location.reload()}>Reload</button></aside>}
          <RecoveryBanner engine={engine} />
          {runtime.read(noticesFacet).map(({id, Component}) => <Component key={id} />)}
          <Rooms selected={selected} />
          {runtime.read(sidePanelItemsFacet).map(({id, Component}) => <Component key={id} />)}
          <small className="quiet pad">{session.user_id} · {__APP_VERSION__}</small>
        </nav>
        <main>{selected ? <RoomView key={selected} roomId={selected} panel={panel} argument={argument} /> : <p className="quiet pad">Pick a room.</p>}</main>
      </div>
    </AppProvider>
  )
}

type Phase =
  | {kind: 'elsewhere' | 'starting' | 'taken-over'}
  | {kind: 'signed-out'; engine: Engine; error?: string}
  | {kind: 'running'; engine: Engine; session: SessionInfo}
  | {kind: 'rejected'; engine: Engine}
  | {kind: 'failed'; message: string}

export const App = ({callback}: {callback: OAuthCallback | null}) => {
  const [phase, setPhase] = useState<Phase>({kind: 'starting'})
  const [wanted, setWanted] = useState(false)
  /** Goes up to start over with a fresh engine, after signing out. */
  const [round, setRound] = useState(0)
  // The code in it works once, so a second start must not use it again.
  const unusedCallback = useRef(callback)
  /** Resolves once this tab's previous engine has let go of everything. */
  const previousEnded = useRef(Promise.resolve())

  const showSession = useCallback(async (engine: Engine) => {
    const session = await engine.rpc.session.restore()
    if (!session) return setPhase({kind: 'signed-out', engine})
    void navigator.storage?.persist?.() // ask the browser not to evict the encryption keys
    setPhase(session.needs_reauth ? {kind: 'rejected', engine} : {kind: 'running', engine, session})
  }, [])

  useEffect(() => {
    let engine: Engine | null = null
    let release: (() => void) | null = null
    let stopped = false
    const stop = () => {
      stopped = true
      // Only once the engine has finished writing may another one start, here or in another tab.
      previousEnded.current = (engine?.stop() ?? Promise.resolve()).then(() => release?.())
    }
    const run = async () => {
      await previousEnded.current
      // After signing out this tab goes on, whoever else is waiting.
      if (!wanted && round === 0 && !(await isTabFree())) return setPhase({kind: 'elsewhere'})
      release = await claimTab(() => {
        stop()
        setPhase({kind: 'taken-over'})
      })
      if (stopped) return release()
      const started = engine = startEngine()
      started.onCrash(message => {
        if (!stopped) setPhase({kind: 'failed', message})
      })
      // Nothing is wiped here: the server can be wrong, and this may be the only copy of some keys.
      started.onEvent(event => {
        if (event.type === 'session_ended' && event.reason === 'token_rejected' && !stopped) setPhase({kind: 'rejected', engine: started})
      })
      const finishing = unusedCallback.current
      unusedCallback.current = null
      if (finishing) {
        try {
          await started.rpc.auth.adoptOauthSession(await completeOAuth(finishing))
        } catch (e) {
          return setPhase({kind: 'signed-out', engine: started, error: (e as Error).message})
        }
      }
      if (!stopped) await showSession(started)
    }
    run().catch(e => !stopped && setPhase({kind: 'failed', message: (e as Error).message}))
    return stop
  }, [wanted, round, showSession])

  const startOver = async (erased: Promise<void>) => {
    forgetNotifications().catch(e => console.warn('Notifications not cleared', e))
    try {
      await erased
    } catch (e) {
      console.warn('Not everything was erased', e)
      return setPhase({kind: 'failed', message: 'You’re signed out, but some messages or keys may still be on this device. To remove them, delete this site’s data in the browser’s settings.'})
    }
    setPhase({kind: 'starting'})
    setRound(n => n + 1)
  }

  switch (phase.kind) {
    case 'starting':
      return <main className="gate"><p className="quiet">Starting…</p></main>
    case 'elsewhere':
      return <main className="gate"><p>achat is open in another tab.</p><button className="primary" onClick={() => { setPhase({kind: 'starting'}); setWanted(true) }}>Use it here</button></main>
    case 'taken-over':
      return <main className="gate"><p>achat moved to another tab.</p><button className="primary" onClick={() => location.reload()}>Check again</button></main>
    case 'failed':
      return <main className="gate"><p className="error" role="alert">{phase.message}</p><button className="primary" onClick={() => location.reload()}>Try again</button></main>
    case 'signed-out': {
      const {engine} = phase
      const signIn = async ({homeserver, user, password}: PasswordSignIn) => {
        await engine.rpc.auth.login({homeserver, identifier: {kind: 'user', user}, password, device_display_name: 'achat'})
        await showSession(engine)
      }
      return <SignIn initialError={phase.error} onPassword={signIn} />
    }
    case 'rejected':
      return (
        <main className="gate">
          <p>The server says this device was signed out.</p>
          <button className="primary" onClick={() => location.reload()}>Try again</button>
          <button className="chip" onClick={() => void startOver(wipe(phase.engine))}>Erase messages and keys here, then sign in</button>
        </main>
      )
    case 'running':
      return <Shell engine={phase.engine} session={phase.session} onSignOut={() => void startOver(signOut(phase.engine))} />
  }
}
