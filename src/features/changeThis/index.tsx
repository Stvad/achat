import {useCallback, useEffect, useState, useSyncExternalStore, type MouseEvent} from 'react'
import {useChatData, useFacet, useIsOfPerson, useKept, useWholeChat} from '@/app/context'
import {actionsFacet, keyOf, overlaysFacet, panelsFacet, plusMenuFacet, screensFacet, settingsFacet} from '@/app/extensionPoints'
import {RoomPicker} from '@/app/RoomPicker'
import {readRoute, roomHref, roomListHref} from '@/app/route'
import {SettingsSection} from '@/app/SettingsSection'
import {SECOND_TAP_MS, useSettled} from '@/app/settled'
import {closeSheets, OverSheets, Sheet} from '@/app/Sheet'
import {useAttempt} from '../useAttempt'
import './changeThis.css'
import {pointing} from './pointing'
import {ownNames, pageOf, placeOf, requestFor, type For} from './request'
import {claudesRoom} from './room'

const EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'contextmenu', 'click'] as const

/** After a tap on something that goes away, whatever lies under it would get the second half of a double tap. */
const dropSecondTap = ({timeStamp}: MouseEvent) => {
  const drop = (event: Event) => {
    const since = event.timeStamp - timeStamp
    if (since < 0 || since >= SECOND_TAP_MS) return
    event.stopImmediatePropagation()
    if (event.type === 'click') event.preventDefault() // or a link would still lead away
  }
  EVENTS.forEach(name => addEventListener(name, drop, true))
  // Later than it has to be: a slow device gets to a tap late.
  setTimeout(() => EVENTS.forEach(name => removeEventListener(name, drop, true)), 5 * SECOND_TAP_MS)
}

/** The next tap or Enter picks something, and does nothing else. */
const usePick = (isOn: boolean, onPick: (element: Element) => void, onCancel: () => void) => {
  const [over, setOver] = useState<DOMRect | null>(null)
  useEffect(() => {
    if (!isOn) return
    const targetOf = ({target}: Event) => (target instanceof Element && !target.closest('.change-this') ? target : null)
    const take = (event: Event) => {
      const target = targetOf(event)
      if (!target) return
      event.stopPropagation()
      if (event.type !== 'touchstart' && event.type !== 'touchend') event.preventDefault() // or there would be no click
      if (event.type === 'click') onPick(target)
    }
    const look = (event: Event) => setOver(targetOf(event)?.getBoundingClientRect() ?? null)
    /** Escape would close the sheet that somebody points into, and "Send files" throws the files away then. Enter would send them. */
    const takeKey = (event: KeyboardEvent) => {
      const target = targetOf(event)
      if (event.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || !target))) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') onCancel()
      else if (target !== document.body) onPick(target!)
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

interface Picked {
  place: string
  page: string
}
interface Unsent {
  words: string
  whom: For
}
const isWritten = ({words, whom}: Partial<Unsent>) => typeof words === 'string' && words.trim() !== '' && ['me', 'room', 'everyone'].includes(whom!)

const CHOICES: readonly {whom: For; label: string; detail: string}[] = [
  {whom: 'me', label: 'Only for me', detail: 'You get an extension to look at and turn on.'},
  {whom: 'room', label: 'For one conversation', detail: 'You get an extension, and can then offer it there.'},
  {whom: 'everyone', label: 'For everyone', detail: 'Claude changes achat itself. It goes live once it’s approved.'},
]

const Ask = ({picked, onClose}: {picked: Picked; onClose: () => void}) => {
  const chat = useWholeChat()
  const [roomId, setRoomId] = useState(() => claudesRoom.read(chat.people.me))
  const room = useChatData(() => (roomId === null ? null : chat.room(roomId)), [chat, roomId])
  const [unsent, setUnsent] = useKept<Unsent>('change-this', 'words', isWritten)
  const {words, whom} = unsent ?? {words: '', whom: 'me'}
  const {busy, error, attempt} = useAttempt()
  if (!room) return (
    <>
      <p className="pad">Where is Claude? Pick the conversation where you ask it for changes.</p>
      <RoomPicker onPick={id => {
        claudesRoom.save(chat.people.me, id)
        setRoomId(id)
      }} />
    </>
  )
  const request = requestFor({words, whom, ...picked}, __APP_VERSION__)
  const send = () => attempt(async () => {
    await chat.sendText(room.id, {body: request})
    setUnsent(null)
    onClose()
    closeSheets() // the one they pointed into would lie over what was sent, except "Send files", which stays while there are some
    location.hash = roomHref(room.id)
  })
  return (
    <form onSubmit={event => {
      event.preventDefault()
      void send()
    }}>
      <label>What should be different?<textarea rows={3} value={words} autoFocus disabled={busy} onChange={e => setUnsent({words: e.target.value, whom})} /></label>
      <fieldset disabled={busy}>
        <legend>For whom?</legend>
        {CHOICES.map(choice => (
          <label key={choice.whom}><input type="radio" name="whom" checked={whom === choice.whom} onChange={() => setUnsent({words, whom: choice.whom})} /><span>{choice.label}<small className="quiet">{choice.detail}</small></span></label>
        ))}
      </fieldset>
      <figure>
        <figcaption>This is sent to “{room.name}”, and nothing else. {room.encrypted ? 'Everyone there can read it.' : 'It isn’t encrypted: everyone there, its server and Claude can read it.'}</figcaption>
        <pre>{request}</pre>
      </figure>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button type="button" className="chip" onClick={() => setRoomId(null)}>Another conversation</button>
        <button className="primary" disabled={busy || !words.trim()}>{busy ? 'Sending…' : 'Send'}</button>
      </div>
    </form>
  )
}

const stop = () => pointing.set('off')

const ChangeThis = () => {
  const now = useSyncExternalStore(pointing.subscribe, pointing.read)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [panels, screens, actions, plus] = [useFacet(panelsFacet), useFacet(screensFacet), useFacet(actionsFacet), useFacet(plusMenuFacet)]
  const isOfPerson = useIsOfPerson()
  const pick = useCallback((element: Element) => {
    // An extension's ids can say anything, such as whom it's about, and this goes into a chat.
    const [pages, known] = [[...panels, ...screens, {id: 'settings'}], [...actions, ...plus]].map(all => all.filter(one => !isOfPerson(one)))
    setPicked({place: placeOf(element, ownNames(), new Set(known.flatMap(one => [one.id, keyOf(one)]))), page: pageOf(readRoute(location.hash), new Set(pages.map(({id}) => id)))})
    stop()
  }, [panels, screens, actions, plus, isOfPerson])
  useEffect(() => stop, []) // whoever signs in next didn't ask for it
  const settled = useSettled<HTMLDivElement>()
  const over = usePick(now === 'pointing', pick, stop)
  if (picked) return <Sheet label="Change this" wide onClose={() => setPicked(null)}>{close => <div className="change-this-ask" {...settled}><Ask picked={picked} onClose={close} /></div>}</Sheet>
  if (now === 'off') return null
  return (
    <OverSheets>
      {over && <div className="change-this-frame" style={{left: over.left, top: over.top, width: over.width, height: over.height}} />}
      <aside className="change-this" role="status">
        <span>{now === 'ready' ? 'Go to what you’d like to change.' : 'Now tap it.'}</span>
        {now === 'ready' && <button className="primary" onClick={() => pointing.set('pointing')}>I’m there</button>}
        <button className="chip" onClick={event => {
          dropSecondTap(event)
          stop()
        }}>Cancel</button>
      </aside>
    </OverSheets>
  )
}

const Start = () => (
  <SettingsSection title="Change achat">
    <p>Tap something in achat and tell Claude what should be different, for you, for one conversation or for everyone. For now Claude does that only for achat’s owner and the people they invited.</p>
    <button className="chip" onClick={() => {
      pointing.set('ready')
      location.hash = roomListHref
    }}>Change something</button>
  </SettingsSection>
)

export const changeThisFeature = [
  overlaysFacet.of({id: 'change-this', Component: ChangeThis}),
  settingsFacet.of({id: 'change-this', Component: Start}, {precedence: 0.5}),
]
