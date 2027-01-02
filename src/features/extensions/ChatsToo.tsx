import {useEffect, useState} from 'react'
import {useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import {panelHref} from '@/app/route'
import type {ExtensionPicture} from '@/chat/api'
import {listed} from '../listed'
import {useRoomNames} from '../roomNames'
import {readers} from '../WhoReads'
import {lookInChat, lookInChats, type ChatToo, type Mine} from './chatsToo'
import {SendPictures} from './Pictures'
import {Send} from './Send'
import {PANEL, Theirs, TOLD_THERE, UPDATES_YOURS} from './Shown'

const ORDER: readonly ChatToo['is'][] = ['mine', 'other', 'twice', 'unknown', 'closed', 'same']
/** Undefined until it's known which chats have one with this name, and what. Nothing as long as `mine` is null. */
export const useChatsToo = (name: string, source: string, mine: Mine | null) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const [found, setFound] = useState<{of: string; all: readonly ChatToo[]} | null>(null)
  /** Against theirs. They can tick others, too. */
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map())
  const of = JSON.stringify([name, mine?.hash, mine?.source === null])
  useEffect(() => {
    if (!mine) return
    let left = false
    void lookInChats(chat, own, {name, source}, mine).then(all => {
      if (!left) setFound({of, all: all.toSorted((a, b) => ORDER.indexOf(a.is) - ORDER.indexOf(b.is))})
    })
    return () => { left = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, own, of, source])
  const all = useStill(found?.of === of ? found.all : undefined)
  const again = async (roomId: string) => {
    const now = await lookInChat(chat, own, roomId, {name, source}, mine!)
    setFound(before => before && {...before, all: before.all.flatMap(each => (each.roomId !== roomId ? [each] : now ?? []))})
  }
  /** A chat can be there before the engine has its roles, and until then nobody may change anything. */
  const closed = JSON.stringify(all?.flatMap(({roomId, is}) => (is === 'closed' ? [roomId] : [])) ?? [])
  const version = useChatData(chat => (closed === '[]' ? 0 : chat.version()), [closed])
  useEffect(() => {
    for (const roomId of JSON.parse(closed) as string[]) void chat.roomExtensions.mayChange(roomId).then(may => (may ? again(roomId) : undefined), () => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, closed, version])
  return {
    all, again,
    chosen: all?.flatMap(each => ((each.is === 'mine' || each.is === 'other') && (ticks.get(each.roomId) ?? each.is === 'mine') ? [each] : [])) ?? [],
    tick: (roomId: string, isOn: boolean) => setTicks(new Map([...ticks, [roomId, isOn]])),
  }
}
export type Chats = ReturnType<typeof useChatsToo>

const Look = ({roomId}: {roomId: string}) => <a className="chip" href={panelHref(roomId, PANEL)}>Take a look</a>

/** The chats that have it, each with what it has now, and which of them get this version along with the person. `writer` is somebody else whose code it is. */
export const ChatsToo = ({chats: {all, chosen, tick, again}, has, isThere, name, source, pictures, writer, disabled, sendsPictures, onSendPictures}: {
  chats: Chats
  /** Those that have got it from this page already, though theirs isn't updated yet. */
  has: ReadonlyMap<string, unknown>
  /** The person has this version. */
  isThere: boolean
  name: string
  source: string
  pictures: readonly ExtensionPicture[]
  writer: string | null
  disabled: boolean
  sendsPictures: boolean
  onSendPictures: (isOn: boolean) => void
}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const [sendingTo, setSendingTo] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const yours = isThere ? '' : `${UPDATES_YOURS} `
  if (!all) return <p>{yours}<span className="quiet" role="status">Checking which chats have it…</span></p>
  const open = all.flatMap(each => ((each.is === 'mine' || each.is === 'other') && !has.has(each.roomId) ? [each] : []))
  /** Where theirs works and they haven't decided about the chat's one, that's on for them once they've sent it. */
  const comesOn = open.filter(each => chosen.includes(each) && !own.whole().some(({id}) => id === own.ofRooms.idOf(each.roomId, each.there.before!))
    && own.placesOf(name).some(({carried, isOn, rooms}) => !carried && isOn && (rooms?.includes(each.roomId) ?? true)))
  return (
    <>
      {(yours || open.length > 0) && <p>{yours}{open.length > 0 && `Share it with ${open.length === 1 ? 'this chat' : 'these chats'}${isThere ? '' : ' too'}? Each person there decides.`}</p>}
      {open.length > 0 && <fieldset className="chats-too" disabled={disabled} aria-label="Chats that get it, too">{open.map(each => (
        <div key={each.roomId}>
          <label><input type="checkbox" checked={chosen.includes(each)} onChange={event => tick(each.roomId, event.target.checked)} /><span><Theirs text={nameOf(each.roomId)} /><small>{each.is === 'mine' ? 'Has the version you have now.'
            : <>Has another version, from {each.by === null ? 'you' : <Theirs text={each.by} />}.{!each.isAgreed && ' You haven’t said yes to that one.'}</>}{chat.room(each.roomId)?.encrypted !== true && ` ${readers(chat.room(each.roomId)?.encrypted ?? null)}`}</small></span></label>
          {each.is === 'other' && <Look roomId={each.roomId} />}
        </div>
      ))}</fieldset>}
      {comesOn.length > 0 && <p>For you, the one in <Theirs text={listed(comesOn.map(({roomId}) => nameOf(roomId)))} /> is on right away. {TOLD_THERE}</p>}
      {open.length > 0 && <p>The code goes out in your name to each chat you tick. People who update without asking get it before they’ve seen it. Check it for private things first.</p>}
      {open.length > 0 && writer !== null && <p>They’ll see that you shared it, but not that it came from <Theirs text={writer} />.</p>}
      {open.length > 0 && pictures.length > 0 && <SendPictures isOn={sendsPictures} disabled={disabled} onChange={onSendPictures} />}
      {all.map(({roomId, is}) => {
        const room = <Theirs text={nameOf(roomId)} />
        if (is === 'same' || has.has(roomId)) return <p key={roomId}>{room} already has this version.</p>
        if (is === 'twice') return <p key={roomId}>{room} has “<Theirs text={name} />” more than once, so it can’t be updated from here. <Look roomId={roomId} /></p>
        if (is === 'closed') return <p key={roomId}>You can’t change extensions in {room}. There, the new one is only for you. <button className="chip" disabled={disabled} onClick={() => setSendingTo(roomId)}>Send a copy there</button></p>
        return is === 'unknown' && <p key={roomId}>achat couldn’t find out what {room} has, so it won’t get this version. <button className="chip" disabled={disabled || asking === roomId} onClick={() => {
          setAsking(roomId)
          void again(roomId).finally(() => setAsking(null))
        }}>Try again</button></p>
      })}
      {sendingTo !== null && <Send name={name} pictures={pictures} to={sendingTo} load={async () => source} onClose={() => setSendingTo(null)} />}
    </>
  )
}
