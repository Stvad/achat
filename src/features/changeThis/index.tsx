import {useCallback, useEffect, useState, useSyncExternalStore, type ReactNode} from 'react'
import {doesApply, runAction, useActions, useMeans} from '@/app/actions'
import {useChatData, useFacet, useIsOfPerson, useKept, useSheets, useStill, useWholeChat} from '@/app/context'
import {actionsFacet, backgroundFacet, keyOf, listHeaderFacet, overlaysFacet, panelsFacet, plusMenuFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {RoomPicker} from '@/app/RoomPicker'
import {readRoute, roomHref, roomListHref, useRoute} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {dropSecondTap, isTooSoon, useSettled} from '@/app/settled'
import {closeSheets, OverSheets, Sheet} from '@/app/Sheet'
import {keyboards, showCombination, useKeysOf} from '@/app/shortcuts'
import {useRoomNames} from '../roomNames'
import {useAttempt} from '../useAttempt'
import {Code, Heading, Theirs} from '../extensions/Shown'
import * as texts from '../extensions/texts'
import {Progress, useTransfer} from '../extensions/transfer'
import {plainly} from '../whom'
import {WhoReads} from '../WhoReads'
import './changeThis.css'
import {fitsInOne} from '@/chat/words'
import {canBegin, isLooking, isPointing, pointing, type Picked, type Suggested} from './pointing'
import {isReadWhole, ownNames, pageOf, placeOf, requestFor, suggestionFor, type For} from './request'
import {notePresses, thing} from './thing'
import {workshop, type Whereabouts} from './workshop'

const EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'contextmenu', 'click'] as const

/** The next tap or Enter picks something, and does nothing else. */
const usePick = (isOn: boolean, onPick: (element: Element) => void, onCancel: () => void) => {
  const [over, setOver] = useState<DOMRect | null>(null)
  useEffect(() => {
    if (!isOn) return
    /** The other half of a double click, or a held key, that began the pointing. It does nothing, but isn't meant for what's there. */
    const isLeftOver = (event: MouseEvent | KeyboardEvent) => {
      const bar = document.querySelector('.change-this')
      return !bar || isTooSoon(bar, event)
    }
    const targetOf = ({target}: Event) => (target instanceof Element && !target.closest('.change-this') ? target : null)
    const take = (event: Event) => {
      const target = targetOf(event)
      if (!target) return
      event.stopPropagation()
      if (event.type !== 'touchstart' && event.type !== 'touchend') event.preventDefault() // or there would be no click
      if (event.type === 'click' && !isLeftOver(event as MouseEvent)) onPick(target)
    }
    const look = (event: Event) => setOver(targetOf(event)?.getBoundingClientRect() ?? null)
    /** Escape would close the sheet that somebody points into, and "Send files" throws the files away then. Enter would send them. */
    const takeKey = (event: KeyboardEvent) => {
      const target = targetOf(event)
      if (event.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || !target))) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') onCancel()
      else if (target !== document.body && !event.repeat && !isLeftOver(event)) onPick(target!)
    }
    // On the window, so before React and whatever else listens.
    EVENTS.forEach(name => addEventListener(name, take, true))
    addEventListener('pointermove', look, true)
    addEventListener('keydown', takeKey, true)
    return () => {
      EVENTS.forEach(name => removeEventListener(name, take, true))
      removeEventListener('pointermove', look, true)
      removeEventListener('keydown', takeKey, true)
      setOver(null)
    }
  }, [isOn, onPick, onCancel])
  return over
}

interface Unsent {
  words: string
  whom: For
}
const isWritten = ({words, whom}: Partial<Unsent>) => typeof words === 'string' && words.trim() !== '' && ['me', 'room', 'everyone'].includes(whom!)

const CHOICES: readonly {whom: For; label: string; detail: string}[] = [
  {whom: 'me', label: 'Only for me', detail: 'Claude makes an extension. You look at it, and then decide whether to add it.'},
  {whom: 'room', label: 'For everyone in a chat', detail: 'Claude makes an extension. You look at it, then share it with the chat.'},
  {whom: 'everyone', label: 'For everyone', detail: 'Claude changes achat itself, where anybody can see it. It goes live once it’s approved.'},
]

const useWhere = (): Whereabouts => useSyncExternalStore(workshop.subscribe, workshop.where)

const WHY_NOT: Record<Whereabouts, ReactNode> = {
  in: 'Now Claude takes requests from you. Close this, and point at what you’d like to change.',
  out: 'Claude changes achat only for its owner and the people they invited to that, and this account isn’t one of them. If you’d like to be, ask whoever gave you achat.',
  off: 'Claude takes no requests for changes at the moment.',
  looking: 'Looking for where Claude takes requests…',
  unreachable: 'achat couldn’t find out where Claude takes requests. Are you online?',
}
/** Why somebody can't ask, or not yet. It doesn't say more of a conversation that they may not be in. */
const WhyNot = ({where}: {where: Whereabouts}) => {
  useEffect(() => workshop.askAgain(), [])
  return (
    <>
      <p role="status">{WHY_NOT[where]}</p>
      {where === 'unreachable' && <button className="chip" onClick={workshop.askAgain}>Try again</button>}
    </>
  )
}

const Ask = ({about, onClose}: {about: Picked | Suggested; onClose: () => void}) => {
  const extension = 'source' in about ? about : null
  const chat = useWholeChat()
  const where = useWhere()
  const workshopId = useSyncExternalStore(workshop.subscribe, () => workshop.room()?.id ?? null)
  /** Only for this request. */
  const [otherId, setOtherId] = useState<string | null>(null)
  const [isChoosing, setChoosing] = useState(false)
  const roomId = otherId ?? workshopId
  const room = useChatData(() => (roomId === null ? null : chat.room(roomId)), [chat, roomId])
  const {nameOf, rooms} = useRoomNames()
  const [unsent, setUnsent] = useKept<Unsent>('change-this', extension ? `${extension.roomId} ${extension.id}` : 'words', isWritten)
  const {words, whom} = unsent ?? {words: '', whom: 'me'}
  const {busy, error, attempt} = useAttempt()
  const transfer = useTransfer()
  useEffect(() => workshop.askAgain(), [])
  if (where !== 'in') return <>
    <WhyNot where={where} />
    {extension && (where === 'out' || where === 'off') && <p>You can still change it yourself: first “{texts.useEverywhere}”, then open it in “{texts.yourExtensions}” and choose “{texts.editCode}”.</p>}
  </>
  if (isChoosing || !room) return (
    <>
      <p className="pad">Which chat should it go to?</p>
      <RoomPicker onPick={id => {
        setOtherId(id)
        setChoosing(false)
      }} />
    </>
  )
  const {text: request, source} = 'source' in about ? suggestionFor({words, source: about.source}) : {text: requestFor({words, whom, ...about}, __APP_VERSION__)}
  const isTooLong = !isReadWhole(request)
  const send = () => attempt(async () => {
    if (source === undefined) await chat.sendText(room.id, {body: request, ...(!fitsInOne(request) && {plain: true as const})})
    else await transfer.follow(following => chat.extensionFiles.send(room.id, {source, words: request}, following))
    setUnsent(null)
    onClose()
    closeSheets() // the one they pointed into would lie over what was sent, except "Send files", which stays while there are some
    location.hash = roomHref(room.id)
  })
  return (
    <form key={room.id} onSubmit={event => {
      event.preventDefault()
      void send()
    }}>
      {extension && <Heading>Ask Claude to change “<Theirs text={extension.name} />”</Heading>}
      <label>What should be different?<textarea rows={3} value={words} autoFocus disabled={busy} onChange={e => setUnsent({words: e.target.value, whom})} /></label>
      {!extension && <fieldset disabled={busy}>
        <legend>For whom?</legend>
        {CHOICES.map(choice => (
          <label key={choice.whom}><input type="radio" name="whom" checked={whom === choice.whom} onChange={() => setUnsent({words, whom: choice.whom})} /><span>{choice.label}<small className="quiet">{choice.detail}</small></span></label>
        ))}
      </fieldset>}
      {extension && <p>Claude answers with a new version. Nothing changes until someone who may change the extensions of {rooms.some(({id}) => id === extension.roomId) ? <>“<Theirs text={nameOf(extension.roomId)} />”</> : 'that chat'} shares it there.</p>}
      {extension && <p className="quiet">{texts.checkFirst}</p>}
      <figure>
        <figcaption><WhoReads room={room} isForClaude={room.id === workshopId} />{room.id !== workshopId && ' Claude may not be there to answer.'}</figcaption>
        <pre>{extension ? <Theirs text={request} /> : request}</pre>
      </figure>
      {source !== undefined && <div className="extensions"><Code source={source} title="The file that goes along" /></div>}
      <div className="sheet-end">
        {isTooLong && <p className="error" role="alert">That’s too long: Claude would get only the beginning. Say it in fewer words.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <Progress transfer={transfer} />
        <div className="answers">
          <button type="button" className="chip" disabled={busy} onClick={() => setChoosing(true)}>Another chat</button>
          <button className="primary" onClick={dropSecondTap} disabled={busy || !words.trim() || isTooLong}>{busy ? 'Sending…' : 'Send'}</button>
        </div>
      </div>
    </form>
  )
}

const stop = () => pointing.set('off')

const ChangeThis = () => {
  const now = useSyncExternalStore(pointing.subscribe, pointing.read)
  const where = useWhere()
  const [panels, screens, actions, plus] = [useFacet(panelsFacet), useFacet(screensFacet), useFacet(actionsFacet), useFacet(plusMenuFacet)]
  const isOfPerson = useIsOfPerson()
  const name = useCallback((element: Element): Picked => {
    // An extension's ids can say anything, such as whom it's about, and this goes into a chat.
    const [pages, known] = [[...panels, ...screens, {id: 'settings'}], [...actions, ...plus]].map(all => all.filter(one => !isOfPerson(one)))
    return {place: placeOf(element, ownNames(), new Set(known.flatMap(one => [one.id, keyOf(one)]))), page: pageOf(readRoute(location.hash), new Set(pages.map(({id}) => id)))}
  }, [panels, screens, actions, plus, isOfPerson])
  useEffect(() => pointing.pickWith(name), [name])
  useEffect(() => stop, []) // whoever signs in next didn't ask for it
  const [settled, settledBar] = [useSettled<HTMLDivElement>(), useSettled<HTMLElement>()]
  /** Then there's no use in pointing. While achat only couldn't ask, there is. */
  const isRefused = isLooking(now) && (where === 'out' || where === 'off')
  // It stays that until somebody closes it, or a tap could pick something once Claude listens to them.
  useEffect(() => { if (isRefused) pointing.set('refused') }, [isRefused])
  const over = usePick(isPointing(now) && !isRefused, pointing.pick, stop)
  if (now === 'off' || isRefused) return null
  if (!isLooking(now)) return (
    <Sheet label={typeof now === 'object' && 'source' in now ? `Ask Claude to change “${plainly(now.name)}”` : 'Change this'} wide onClose={stop}>{close => (
      <div className="change-this-ask" {...settled}>{typeof now === 'object' ? <Ask about={now} onClose={close} /> : <WhyNot where={where} />}</div>
    )}</Sheet>
  )
  return (
    <OverSheets>
      {over && <div className="change-this-frame" style={{left: over.left, top: over.top, width: over.width, height: over.height}} />}
      <aside className="change-this" role="status" data-pointing={isPointing(now) || undefined} {...settledBar}>
        <span>{now === 'ready' ? 'Go to what you’d like to change.' : now === 'there' ? `Now ${keyboards.matches ? 'click' : 'tap'} it.` : `${keyboards.matches ? 'Click' : 'Tap'} what to change.`}</span>
        {now === 'ready' && <button className="primary" onClick={() => pointing.set('there')}>I’m there</button>}
        {now === 'pointing' && <button className="chip" onClick={event => {
          dropSecondTap(event)
          pointing.set('ready')
        }}>Go elsewhere</button>}
        <button className="chip" onClick={event => {
          dropSecondTap(event)
          stop()
        }}>Cancel</button>
      </aside>
    </OverSheets>
  )
}

/** Beside the settings wheel. It does what the keys do. */
const Pen = () => {
  const [chat, sheets, meansNow, {roomId, threadId}] = [useWholeChat(), useSheets(), useMeans(), useRoute()]
  const action = useActions('app').find(({id}) => id === POINT)
  const keys = useKeysOf()('app', POINT)
  const canAsk = useStill(useWhere()) === 'in'
  const isBusy = !canBegin(useSyncExternalStore(pointing.subscribe, pointing.read)) // then a sheet lies over it, and it stays where it is
  const at = {chat, roomId, threadId, rooms: []}
  if (!canAsk || !action || !(isBusy || doesApply(action, at))) return null
  const title = keyboards.matches && keys ? `${action.label} (${showCombination(keys)})` : action.label
  return (
    <button className="icon-button change-this-pen" aria-label={action.label} title={title}
      onClick={() => void runAction(action, {...at, ...meansNow()}).catch(sheets.failed)}>
      <svg viewBox="0 0 24 24" aria-hidden><path d="M4 20l1-4.500L15.500 5a2.100 2.100 0 0 1 3 0l.500.500a2.100 2.100 0 0 1 0 3L8.500 19zM13.500 7l3.500 3.500" /></svg>
    </button>
  )
}

const Start = () => {
  const where = useStill(useWhere())
  const keys = useKeysOf()('app', POINT)
  return (
    <SettingsSection title="Change achat">
      <p>Tell Claude what should be different in achat, for you, for one chat or for everyone.</p>
      {where !== 'in' ? <WhyNot where={where} /> : (
        <>
          <p>Choose “{LABEL}” in the menu of a message, a chat or a person. Or point at anything else, with the pen above your chats{keyboards.matches && keys && ` or with ${showCombination(keys)} from anywhere`}.</p>
          <button className="chip" onClick={() => {
            pointing.set('ready')
            location.hash = roomListHref
          }}>Change something</button>
        </>
      )}
    </SettingsSection>
  )
}

const LABEL = 'Change this…'
const POINT = 'point-to-change'
/** In a menu it's for those whom Claude listens to. The keys and Settings say to others what it takes. */
const canAsk = () => workshop.where() === 'in'
const inMenu = {id: 'change-this', label: LABEL, notIn: ['shortcuts', 'jump']} as const

export const changeThisFeature = [
  overlaysFacet.of({id: 'change-this', Component: ChangeThis}),
  listHeaderFacet.of({id: 'change-this', Component: Pen}),
  settingsFacet.of({id: 'change-this', Component: Start}, {precedence: 0.5}),
  backgroundFacet.of({id: 'workshop', start: workshop.start}),
  backgroundFacet.of({id: 'change-this-presses', start: notePresses}),
  actionsFacet.of({
    about: 'app', id: POINT, label: 'Point at something to change it', searchWords: 'change this claude customize', group: 'Getting around', keys: ['Mod+\'', 'F2'], overSheets: true,
    applies: () => canBegin(pointing.read()),
    run: () => pointing.set(isPointing(pointing.read()) ? 'off' : 'pointing'),
  }),
  // Last of what's harmless in each menu, because it's for now and then.
  // Fixed, so that no extension of a conversation learns who may ask Claude, or takes the words meant for it. With an id of its own, because
  // a person's own extension can change the others.
  actionsFacet.of({...inMenu, id: 'change-this-message', fixed: true, about: 'message', applies: canAsk, run: at => pointing.pick(thing.message(at))}, {precedence: 1}),
  actionsFacet.of({...inMenu, about: 'room', applies: ({room}) => !room.invited && canAsk(), run: at => pointing.pick(thing.room(at))}, {precedence: 1}),
  actionsFacet.of({...inMenu, about: 'person', applies: canAsk, run: () => pointing.pick(thing.person())}, {precedence: 1}),
]
