import {useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode} from 'react'
import {forgetCalm} from '@/chat/calm'
import {forgetDrafts, hasDrafts} from '@/chat/drafts'
import {forgetEverVerified} from '@/chat/everVerified'
import {forgetJoinedLate} from '@/chat/joinedLate'
import {forgetIgnored} from '@/chat/ignored'
import {forgetLeftRooms} from '@/chat/invitationServers'
import {forgetMarks} from '@/chat/keptMarks'
import {forgetReached} from '@/chat/keptReached'
import {forgetReactions} from '@/chat/keptReactions'
import {forgetBecomingDirect} from '@/chat/staysDirect'
import {createEngineChat} from '@/chat/engineChat'
import {forgetUnstarted} from '@/chat/unstarted'
import {forgetInBackground} from '@/engine/background'
import {afterSignOut, finishErasing, isErasing, NothingLeft, otherLogins, signOut, wipe, type AfterSignOut, type AlsoForget} from '@/engine/device'
import {startEngine, type Engine} from '@/engine/engine'
import type {SessionInfo} from '@/engine/generated/protocol'
import {completeOAuth, type OAuthCallback} from '@/engine/oauth'
import {claimTab, isTabFree, type Claim} from '@/engine/soleTab'
import {forgetListCopies} from '@/engine/listCopies'
import {forgetUploadLimit} from '@/engine/uploadLimit'
import {forgetUploadNotes} from '@/chat/uploadNotes'
import {forgetUploadSpeed} from '@/chat/uploadSpeed'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {features} from '@/features'
import {wayToInstall} from '@/features/installOffer'
import {forgetKept, forgetNotifications, lookAtKept} from '@/features/messagePush'
import {forgetWorkshop} from '@/features/changeThis/workshop'
import {forgetDevicesQuiet} from '@/features/devices/quiet'
import {forgetDefaultReaction} from '@/features/reactions/defaultReaction'
import {forgetQuickReactions} from '@/features/reactions/quick'
import {forgetSkinTone} from '@/features/reactions/skinTone'
import {forgetReminderPushes} from '@/features/reminderPush'
import {forgetShared, hasShared} from '@/features/shareTarget/shared'
import {forgetTranscriptions} from '@/features/transcription/useTranscription'
import {passOnArrivals} from './arrivals'
import {followBackground} from './background'
import {Boundary, Contributions} from './Boundary'
import {AppProvider, RoomProvider, useChatData, useFacet} from './context'
import {listHeaderFacet, noticesFacet, overlaysFacet, screensFacet} from './extensionPoints'
import {canStillDraw} from './drawing'
import {forgetExtensions, mayAnyStart} from './extensions/code'
import {createExtensions, hasRunExtensions} from './extensions/running'
import {takeBadEnding} from './extensions/watch'
import {forgetLeftBeside, keepBeside} from './leftBeside'
import {OldVersionBanner} from './OldVersionBanner'
import {RecoveryBanner} from './RecoveryBanner'
import {isOpenedByTap} from './openedByTap'
import {forgetPutOff} from './recovery/later'
import {RecoveryScreen} from './recovery/RecoveryScreen'
import {RoomList} from './RoomList'
import {RoomView} from './RoomView'
import {goInstead, RECOVERY, roomListHref, SETTINGS, useRoute} from './route'
import {Settled} from './settled'
import {ScreenView} from './ScreenView'
import {Settings, SettingsLink} from './Settings'
import {SignIn, type PasswordSignIn} from './SignIn'
import {useStill} from './still'
import {forgetUnsentHere, hasUnsentHere, mayInterrupt, stayOpen} from './stayOpen'
import {Shortcuts} from './shortcuts'
import {shellShortcuts} from './shortcuts/shell'
import {SyncNotice} from './SyncNotice'
import {Themed} from './Themed'
import {UnkeptNotice} from './UnkeptNotice'
import {UnsentHere} from './UnsentHere'
import {Waiting} from './Waiting'
import {noteStarted, useUpdate} from './updates'

const Rooms = ({selected}: {selected: string | null}) =>
  useChatData(chat => chat.ready(), []) ? <RoomList selected={selected} /> : <p className="quiet pad">Loading your rooms…</p>

const Overlays = () => <Contributions items={useFacet(overlaysFacet)} props={{}} />
const ListHeaderControls = () => <Contributions items={useFacet(listHeaderFacet)} props={{}} />
const Notices = () => <Contributions items={useFacet(noticesFacet)} props={{}} />
const BECOMES_OF_MESSAGES: Record<AfterSignOut, string> = {
  'nothing-encrypted': '',
  recoverable: 'Your messages come back when you sign in again and enter your recovery key. If you don’t have it, cancel, and make a new one under “Recovery” in Settings first.',
  'needs-old-key': 'Your messages come back only with your recovery key, when you sign in again. If you don’t have it, cancel.',
  'not-uploaded': 'Some keys aren’t in your backup yet. Without them you can never read those messages again. Cancel, keep achat open with a connection for a while, and try again.',
  'only-here': 'Some keys may exist only here. Without them you can never read those messages again. To keep them, cancel, and open “Recovery” in Settings first.',
}

/** An installed achat has no address bar, so this may be the only way to start without extensions. */
const Broken = () => (
  <p className="error pad">Something in achat broke. <button className="chip" onClick={() => location.reload()}>Open it again</button>{' '}
    {hasRunExtensions() && <a className="chip" href="/?safe">Without extensions</a>}</p>
)

/** An extension can hang long after it started, and an installed achat has no address to add `?safe` to. Asked only once this
 *  page is the one that runs, because another one that's fine takes its note away when it hands over. */
const AskAfterBadEnding = ({children}: {children: ReactNode}) => {
  const [asks, setAsks] = useState(() => takeBadEnding() && mayAnyStart())
  if (!asks) return children
  return (
    <main className="gate">
      <p>achat was stopped last time while it was open. One of your extensions may have got it stuck.</p>
      <a className="chip" href="/?safe">Start without extensions</a>
      <button className="primary" onClick={() => setAsks(false)}>Start as usual</button>
    </main>
  )
}

/** For a question whether to erase this device, which has only one place for everybody's keys. */
const alsoOthers = async (engine: Engine, own: SessionInfo): Promise<string> => {
  const all = await otherLogins(engine, own)
  if (!all) return ' If someone else was signed in here before, their messages and keys are deleted too.'
  const others = all.filter(id => id !== own.user_id)
  return [
    all.includes(own.user_id) && ' So are those of an earlier login of yours on this device.',
    others.length && ` ${others.join(' and ')} ${others.length > 1 ? 'were' : 'was'} signed in here before, and their messages and keys are deleted too. A recovery key brings those messages back, except any whose keys are only on this device.`,
  ].filter(Boolean).join('')
}

/** Asks what takes a moment to put together: once, however often it's pressed, and not any more if what asked is gone. */
const useQuestion = () => {
  const [isThere, isAsking] = [useRef(true), useRef(false)]
  useEffect(() => {
    isThere.current = true
    return () => { isThere.current = false }
  }, [isThere])
  return async (question: () => Promise<string>): Promise<boolean> => {
    if (isAsking.current) return false
    isAsking.current = true
    const asked = stayOpen()
    try {
      const text = await question()
      return isThere.current && confirm(text)
    } finally {
      isAsking.current = false
      asked()
    }
  }
}

/** There the app on the home screen has storage of its own, so whoever signs in before would have to do it all again. */
const HomeScreenFirst = () => (
  <p className="home-screen-first">First add achat to your home screen: tap Share, then Add to Home Screen. Open it from there and sign in. It doesn’t know what you do in this browser.</p>
)

const Rejected = ({engine, account, onSignIn, onErase}: {engine: Engine; account: SessionInfo; onSignIn: () => void; onErase: () => void}) => {
  const ask = useQuestion()
  const askToErase = () => ask(async () =>
    `Delete the messages and keys on this device? Keys that aren’t in your backup are lost for good, and so is what you haven’t sent.${await alsoOthers(engine, account)}`)
  return (
    <main className="gate">
      <p>The server says this device was signed out. Your messages and keys are still here.</p>
      <UnsentHere />
      <button className="primary" onClick={onSignIn}>Sign in again</button>
      <small className="quiet">As {account.user_id}, to keep them.</small>
      <button className="chip" onClick={() => void askToErase().then(yes => yes && onErase())}>Erase them instead</button>
    </main>
  )
}

const Shell = ({engine, session, onSignOut}: {engine: Engine; session: SessionInfo; onSignOut: () => void}) => {
  const {screen, roomId: selected, around, threadId, panel, argument} = useRoute()
  const update = useStill(useUpdate())
  const chat = useMemo(() => createEngineChat(engine, {userId: session.user_id, deviceId: session.device_id}), [engine, session])
  const me = useMemo(() => ({engine, session}), [engine, session])
  const runtime = useMemo(() => resolveAppRuntimeSync([features, shellShortcuts], {overrides: new Map()}), [])
  const extensions = useMemo(() => createExtensions({runtime, userId: session.user_id}), [runtime, session])
  useEffect(() => extensions.dispose, [extensions])
  // Before any part of it listens for the width of the window, or what came back would cover a conversation for a moment once that gets narrow.
  useLayoutEffect(() => keepBeside({chat, layers: extensions.layers, userId: session.user_id}), [chat, extensions, session])
  useEffect(() => {
    const endings = [followBackground(extensions.contributed, chat), extensions.connect(chat), passOnArrivals(extensions.contributed, chat, session.user_id)]
    return () => {
      endings.forEach(end => end())
      chat.dispose()
    }
  }, [extensions, chat, session])
  const ask = useQuestion()
  const askToSignOut = () => ask(async () => {
    const [messages, others, unsent] = await Promise.all([afterSignOut(engine, session.user_id), alsoOthers(engine, session), hasUnsentHere() || hasDrafts().then(has => has || hasShared())])
    return [
      `Sign out and delete this device’s messages and keys?${others}`,
      BECOMES_OF_MESSAGES[messages],
      unsent && 'What you started writing and haven’t sent is deleted too.',
      engine.hasUndelivered() && 'A file you sent isn’t on the server yet. If you sign out now, it won’t get there, and the others can’t open it.',
    ].filter(Boolean).join('\n\n')
  })
  const {layers} = extensions
  const isWide = useSyncExternalStore(layers.subscribe, () => layers.read(screensFacet, null).find(({id}) => id === screen)?.wide === true)
  const view = screen && <ScreenView key={screen} screen={screen} argument={argument} />
  /** What has the place of a conversation. Other screens go over the room list. */
  const beside = screen === SETTINGS ? <Settings me={me} onSignOut={() => void askToSignOut().then(yes => yes && onSignOut())} /> : screen === RECOVERY ? <RecoveryScreen me={me} />
    : isWide ? view : null
  return (
    <AppProvider chat={chat} runtime={runtime} extensions={extensions}>
      <Themed />
      <div className="shell" data-view={selected || beside ? 'main' : 'list'}>
        <SyncNotice engine={engine} />
        <UnkeptNotice chat={chat} />
        <nav>
          <Boundary fallback={<Broken />}>
          <div className="under-screen" inert={!!screen && !beside}>
            <header className="bar"><h1>achat</h1><ListHeaderControls /><SettingsLink open={screen === SETTINGS} /></header>
            <Settled>
              {update === 'no-room' && <aside className="banner"><span>There isn’t enough room on this device for the new version of achat.</span></aside>}
            {update === 'ready' && <aside className="banner"><span>A new version is ready.</span><button className="chip" onClick={() => location.reload()}>Reload</button></aside>}
              {screen !== RECOVERY && <RecoveryBanner me={me} />}
              <OldVersionBanner engine={engine} userId={session.user_id} />
              <Notices />
            </Settled>
            <Rooms selected={selected} />
          </div>
          {!beside && view}
          </Boundary>
        </nav>
        <main>
          {/* For what breaks while the room below is being left. Its own boundary goes with it. */}
          <Boundary fallback={<Broken />}>
          {beside ?? (selected ? <Boundary key={selected} fallback={<p className="error pad">achat can’t show this room. <a href={roomListHref}>All rooms</a></p>}><RoomProvider value={selected}><RoomView roomId={selected} around={around} threadId={threadId} panel={panel} argument={argument} /></RoomProvider></Boundary>
            : !screen && <p className="quiet pad">Pick a room.</p>)}
          </Boundary>
        </main>
      </div>
      <Boundary fallback={null}><Shortcuts /></Boundary>
      <Overlays />
    </AppProvider>
  )
}

/** If a fresh engine gets stuck too, starting one after the other would only be in the way. */
const RESTART_AGAIN_MS = 10 * 60_000

/** Forgets what features keep outside the engine's databases. At once: what shows also while achat is closed. */
const outsideEngine: AlsoForget = {
  atOnce: [forgetNotifications, forgetReminderPushes],
  atTheEnd: [forgetBecomingDirect, forgetCalm, forgetDefaultReaction, forgetPutOff, forgetDevicesQuiet, forgetDrafts, forgetEverVerified, forgetExtensions, forgetIgnored, forgetInBackground, forgetJoinedLate, forgetLeftBeside, forgetLeftRooms, forgetListCopies, forgetMarks, forgetQuickReactions, forgetReached, forgetReactions, forgetShared, forgetSkinTone, forgetTranscriptions, forgetUnstarted, forgetUploadLimit, forgetUploadNotes, forgetUploadSpeed, forgetWorkshop],
}
const ERASING_FAILED = 'Some messages or keys may still be on this device. Close achat everywhere, here too, and open it again, or delete this site’s data in the browser’s settings.'
const CLOSE_FIRST = 'Your messages, keys and login are erased from this device. Before anybody signs in again, close achat everywhere, here too, and open it again.'
/** A page that can't draw asks before it's loaded again. By itself that could go on forever. */
const sayErasingFailed = async (show: (phase: Phase) => void, failure: unknown) => {
  const message = failure instanceof NothingLeft ? CLOSE_FIRST : ERASING_FAILED
  show({kind: 'failed', message})
  if (!(await canStillDraw()) && confirm(`${message}\n\nTry again now?`)) location.reload()
}

const LOADED_AGAIN = 'achat.could-not-draw'
/** For a page that can't draw. By itself only once, or that could go on forever. The page's name says so to the next one,
 *  because Safari keeps `sessionStorage` in the process that has ended. */
const mayLoadAgain = () => {
  const may = window.name !== LOADED_AGAIN || confirm('achat can’t show anything any more. Load it again?')
  window.name = LOADED_AGAIN
  return may
}

type Phase =
  | {kind: 'elsewhere' | 'starting' | 'erasing' | 'taken-over'}
  /** `hasKeys`: an account that the server signed out still has its messages and keys here. */
  | {kind: 'signed-out'; engine: Engine; error?: string; hasKeys?: boolean}
  | {kind: 'running'; engine: Engine; session: SessionInfo}
  | {kind: 'rejected'; engine: Engine; account: SessionInfo}
  | {kind: 'failed'; message: string}

const SIGN_IN = 'achat.sign-in-again'
/** Extensions stay in a page that ran some, and mustn't see anyone sign in. So the next page asks, and is told here. */
const signInOnNewPage = () => {
  sessionStorage.setItem(SIGN_IN, 'yes')
  location.reload()
}
const wantsToSignIn = () => {
  const wanted = sessionStorage.getItem(SIGN_IN) !== null
  sessionStorage.removeItem(SIGN_IN)
  return wanted
}

/** Where a started engine leaves the person: in their account, or at a way into one. */
const findSession = async (engine: Engine, error?: string): Promise<Phase> => {
  const signIn = wantsToSignIn()
  const session = await engine.rpc.session.restore()
  if (session) {
    forgetUnsentHere()
    void navigator.storage?.persist?.() // ask the browser not to evict the encryption keys
    return {kind: 'running', engine, session}
  }
  // After a forced sign-out the engine keeps the account's messages and keys.
  const ended = (await engine.rpc.session.listAccounts()).findLast(account => account.needs_reauth)
  if (!ended || error || signIn) return {kind: 'signed-out', engine, error, hasKeys: !!ended}
  // Our own server doesn't know about it, and would go on. Signing in again brings them back.
  void forgetReminderPushes(() => true).catch(e => console.warn('Reminders may still arrive', e))
  return {kind: 'rejected', engine, account: ended}
}

export const App = ({callback}: {callback: OAuthCallback | null}) => {
  const [phase, setPhase] = useState<Phase>({kind: 'starting'})
  /** How much of the engine is here, in percent, if that takes a while. */
  const [loaded, setLoaded] = useState<number | null>(null)
  const [wanted, setWanted] = useState(false)
  /** Goes up to start over with a fresh engine, after signing out or when it's stuck. */
  const [round, setRound] = useState(0)
  // The code in it works once, so a second start must not use it again.
  const unusedCallback = useRef(callback)
  /** Resolves once this tab's previous engine has let go of everything. */
  const previousEnded = useRef(Promise.resolve())
  const claim = useRef<Claim | null>(null)
  const restartedAt = useRef(-Infinity)
  /** The note about erasing doesn't do for this: Safari can lose it. */
  const erasing = useRef(false)
  /** The page is about to be loaded again, which would cut off erasing. */
  const leaving = useRef(false)

  useEffect(() => {
    let engine: Engine | null = null
    let mine: Claim | null = null
    let erased: Promise<unknown> | null = null
    let stopped = false
    const show = (next: Phase) => {
      // Whatever else happens to the engine: who signed in now, or tried again, would do so in the middle of erasing.
      if (stopped || erasing.current) return
      if (next.kind === 'signed-out' && hasRunExtensions()) return location.reload()
      setPhase(next)
    }
    /** Where the start has led. The process that React needs for drawing can end while the engine is read from the
     *  device, and then it would say “Starting…” forever. */
    const arrive = async (next: Phase) => {
      const draws = canStillDraw() // asked before React begins, because drawing can take longer than the answer may
      show(next)
      // A busy page can answer late, so it's asked twice.
      if (await draws || await canStillDraw()) window.name = ''
      else if (!stopped && !erasing.current && mayLoadAgain()) {
        console.warn('React can’t draw any more, so the page is loaded again')
        leaving.current = true
        await stop() // the login may be being saved
        location.reload()
      }
    }
    const stop = (atOnce = false) => {
      stopped = true
      // Only once the engine has finished writing may another one start, here or in another tab.
      return previousEnded.current = Promise.all([engine?.stop(atOnce), erased]).then(() => mine?.release())
    }
    const run = async () => {
      await previousEnded.current
      // After signing out this tab goes on, whoever else is waiting.
      if (!wanted && round === 0 && !(await isTabFree()) && !(await isOpenedByTap(lookAtKept))) return show({kind: 'elsewhere'})
      mine = claim.current = await claimTab(tooLate => {
        show({kind: 'taken-over'})
        return stop(tooLate)
      })
      if (stopped) return mine.release()
      if (isErasing()) {
        show({kind: 'erasing'})
        const finished = finishErasing(outsideEngine, mine.isHeld).then(() => null, (e: Error) => e)
        erased = finished
        const failure = await finished
        if (failure) {
          console.warn('Not everything was erased', failure)
          return sayErasingFailed(show, failure)
        }
        if (!(await canStillDraw())) return location.reload()
        // Last, because another tab can take over during any of that.
        if (stopped || !(await mine.isHeld())) return mine.release()
        show({kind: 'starting'})
      }
      const started = engine = startEngine()
      started.onLoaded(setLoaded)
      started.onCrash(message => show({kind: 'failed', message}))
      // As reloading the page would do. What's stored is fine, but the engine lost track of it.
      started.onSyncState(state => {
        if (state !== 'stuck' || stopped || isErasing() || !mayInterrupt() || Date.now() - restartedAt.current < RESTART_AGAIN_MS) return
        console.warn('Syncing is stuck, so the engine starts again')
        restartedAt.current = Date.now()
        show({kind: 'starting'})
        setRound(n => n + 1)
      })
      // Nothing is wiped here: the server can be wrong, and this may be the only copy of some keys.
      started.onEvent(event => {
        if (event.type !== 'session_ended' || isErasing()) return
        if (event.reason === 'lifecycle_failed') show({kind: 'failed', message: 'Something in achat got stuck.'})
        else findSession(started).then(show, e => show({kind: 'failed', message: (e as Error).message}))
      })
      const finishing = unusedCallback.current
      unusedCallback.current = null
      const error = finishing && await completeOAuth(finishing).then(started.rpc.auth.adoptOauthSession).then(() => null, (e: Error) => e.message)
      if (stopped) return
      const found = await findSession(started, error ?? undefined)
      // A version of achat that kept this elsewhere leaves it behind on signing out. Waited for, so that it can't meet the next login.
      if (found.kind === 'signed-out' && !found.hasKeys && await mine.isHeld()) await forgetKept(() => !stopped).catch(e => console.warn('What notifications knew is still here', e))
      await arrive(found)
    }
    run().catch(e => arrive({kind: 'failed', message: (e as Error).message}))
    return () => void stop()
  }, [wanted, round])

  const hasStarted = 'engine' in phase
  useEffect(() => { if (hasStarted) noteStarted() }, [hasStarted])

  const startOver = async (erase: typeof signOut, engine: Engine) => {
    const isMine = async () => !!(await claim.current?.isHeld())
    if (erasing.current || leaving.current) return // the former if asked twice
    erasing.current = true
    const done = stayOpen()
    try {
      // While the question was open, another tab may have taken over, and may have another login by now.
      if (!(await isMine())) return setPhase({kind: 'taken-over'})
      setPhase({kind: 'erasing'})
      goInstead(roomListHref) // or the next one to sign in would start where this one was
      await erase(engine, outsideEngine, isMine).finally(forgetUnsentHere) // also what came while the app was going away
      if (hasRunExtensions() || !(await canStillDraw())) return location.reload()
      if (!(await isMine())) return setPhase({kind: 'taken-over'}) // and must not lose its place to this one
    } catch (e) {
      console.warn('Not everything was erased', e)
      if (isErasing()) return location.reload() // which finishes it
      return await sayErasingFailed(setPhase, e)
    } finally {
      erasing.current = false
      done()
    }
    setPhase({kind: 'starting'})
    setRound(n => n + 1)
  }

  switch (phase.kind) {
    case 'starting':
      return <Waiting key="starting" what="Starting…" loaded={loaded} />
    case 'erasing':
      return <Waiting key="erasing" what="Erasing this device’s messages and keys…" />
    case 'elsewhere':
      return <main className="gate"><p>achat is open in another tab.</p><button className="primary" onClick={() => { setPhase({kind: 'starting'}); setWanted(true) }}>Use it here</button></main>
    case 'taken-over':
      return <main className="gate"><p>achat moved to another tab.</p><UnsentHere /><button className="primary" onClick={() => location.reload()}>Check again</button></main>
    case 'failed':
      return <main className="gate"><p className="error" role="alert">{phase.message}</p><UnsentHere /><button className="primary" onClick={() => location.reload()}>Try again</button></main>
    case 'signed-out': {
      const {engine} = phase
      const signIn = async ({homeserver, user, password}: PasswordSignIn) => {
        await engine.rpc.auth.login({homeserver, identifier: {kind: 'user', user}, password, device_display_name: 'achat'})
        const found = await findSession(engine)
        setPhase(now => (now.kind === 'signed-out' ? found : now)) // another tab can have taken over
      }
      return <SignIn initialError={phase.error} onPassword={signIn}>{!phase.hasKeys && wayToInstall() === 'by-hand' && <HomeScreenFirst />}<UnsentHere /></SignIn>
    }
    case 'rejected':
      return <Rejected engine={phase.engine} account={phase.account} onErase={() => void startOver(wipe, phase.engine)}
        onSignIn={() => (hasRunExtensions() ? signInOnNewPage() : setPhase({kind: 'signed-out', engine: phase.engine, hasKeys: true}))} />
    case 'running':
      return <AskAfterBadEnding><Shell engine={phase.engine} session={phase.session} onSignOut={() => void startOver(signOut, phase.engine)} /></AskAfterBadEnding>
  }
}
