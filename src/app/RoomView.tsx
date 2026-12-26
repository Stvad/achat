import {useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent} from 'react'
import {Boundary, Contributions} from './Boundary'
import {useChat, useChatData, useComposers, useDraft, useFacet} from './context'
import {composerActionsFacet, panelsFacet, roomActionsFacet, roomStatusFacet} from './extensionPoints'
import {roomHref} from './route'
import {Timeline} from './Timeline'
import {useSuggestions} from './useSuggestions'

const touch = matchMedia('(pointer: coarse)')

const Composer = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const actions = useFacet(composerActionsFacet)
  const composers = useComposers()
  const {text, mode, mentions} = useDraft(roomId)
  const [error, setError] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (mode) box.current?.focus()
  }, [mode])
  const [cursor, setCursor] = useState(text.length)
  const [moveTo, setMoveTo] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (moveTo === null) return
    box.current!.setSelectionRange(moveTo, moveTo)
    setCursor(moveTo)
    setMoveTo(null)
  }, [moveTo])
  const suggestions = useSuggestions(roomId, cursor, setMoveTo)
  const send = () => {
    const body = text.trim()
    if (!body) return
    composers.finish(roomId, {sent: true})
    setError('')
    const outgoing = {body, mentions}
    const sent = mode ? mode.send(outgoing) : chat.sendText(roomId, outgoing)
    sent.catch(() => {
      setError('That didn’t send. Your text is back in the box.')
      composers.restore(roomId, outgoing, mode)
    })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || suggestions.onKey(event)) return
    if (event.key === 'Escape' && mode) return composers.finish(roomId)
    // On phones Enter makes a new line, as in every other phone chat app.
    if (event.key !== 'Enter' || event.shiftKey || touch.matches) return
    event.preventDefault()
    send()
  }
  return (
    <footer className="composer">
      {error && <p className="error" role="alert">{error}</p>}
      {suggestions.list}
      {mode && <p className="mode" data-replying={mode.replyTo ? true : undefined}><span>{mode.label}{mode.quote && <q>{mode.quote}</q>}</span><button className="chip" onClick={() => composers.finish(roomId)}>Cancel</button></p>}
      <Contributions items={actions} props={{roomId}} />
      <textarea ref={box} rows={1} value={text} onKeyDown={onKeyDown}
        onChange={e => { composers.setText(roomId, e.target.value); setCursor(e.target.selectionStart) }} onSelect={e => setCursor(e.currentTarget.selectionStart)}
        placeholder="Message" aria-label="Message" enterKeyHint={touch.matches ? 'enter' : 'send'} />
      <button className="primary" onClick={send} disabled={!text.trim()}>Send</button>
    </footer>
  )
}

const PanelView = ({roomId, panel, argument, onBack}: {roomId: string; panel: string; argument: string | null; onBack: () => void}) => {
  const found = useFacet(panelsFacet).find(({id}) => id === panel)
  return (
    <section className="panel" aria-label={found?.title}>
      <header className="bar">
        <button className="icon-button back" aria-label="Back to the conversation" onClick={onBack}>‹</button>
        <h2>{found?.title ?? 'Nothing here'}</h2>
      </header>
      <Boundary key={`${panel}/${argument}`} fallback={<p className="error pad">This didn’t work. Go back and try again.</p>}>
        {found && <found.Component roomId={roomId} argument={argument} />}
      </Boundary>
    </section>
  )
}

const Invitation = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const [error, setError] = useState('')
  return (
    <div className="gate">
      <p>You’re invited to this room.</p>
      <button className="primary" onClick={() => void chat.join(roomId).catch((e: Error) => setError(e.message))}>Join</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

export const RoomView = ({roomId, panel, argument}: {roomId: string; panel: string | null; argument: string | null}) => {
  const roomActions = useFacet(roomActionsFacet)
  const statuses = useFacet(roomStatusFacet)
  const room = useChatData(c => c.room(roomId), [roomId])
  /** Whether the entry before this one in the history is the room itself. */
  const [cameFromRoom, setCameFromRoom] = useState(!panel)
  useEffect(() => {
    if (!panel) setCameFromRoom(true)
  }, [panel])
  const closePanel = () => (cameFromRoom ? history.back() : location.replace(roomHref(roomId)))
  if (!room) return <p className="quiet pad">You’re not in this room, or it hasn’t loaded yet. <a href="#/">All rooms</a></p>
  return (
    <>
      <header className="bar">
        <a href="#/" className="icon-button back" aria-label="Back to rooms">‹</a>
        <h2>{room.name}</h2>
        <span className="quiet">{room.encrypted ? 'Encrypted' : 'Not encrypted'}</span>
        <Contributions items={roomActions} props={{roomId}} />
      </header>
      {room.invited ? <Invitation roomId={roomId} /> : <><Timeline roomId={roomId} covered={!!panel} /><Contributions items={statuses} props={{roomId}} /><Composer roomId={roomId} /></>}
      {panel && <PanelView roomId={roomId} panel={panel} argument={argument} onBack={closePanel} />}
    </>
  )
}
