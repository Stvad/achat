import {useEffect, useState} from 'react'
import {useExtensions, useWholeChat} from '@/app/context'
import {panelHref} from '@/app/route'
import type {ExtensionPicture} from '@/chat/api'
import {useRoomNames} from '../roomNames'
import {lookInChat, lookInChats, type ChatToo, type Mine} from './chatsToo'
import {SendPictures} from './Pictures'
import {Send} from './Send'
import {PANEL, Theirs} from './Shown'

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
  const all = found?.of === of ? found.all : undefined
  return {
    all,
    chosen: all?.flatMap(each => ((each.is === 'mine' || each.is === 'other') && (ticks.get(each.roomId) ?? each.is === 'mine') ? [each] : [])) ?? [],
    tick: (roomId: string, isOn: boolean) => setTicks(new Map([...ticks, [roomId, isOn]])),
    again: async (roomId: string) => {
      const now = await lookInChat(chat, own, roomId, {name, source}, mine!)
      setFound(before => before && {...before, all: before.all.flatMap(each => (each.roomId !== roomId ? [each] : now ?? []))})
    },
  }
}
export type Chats = ReturnType<typeof useChatsToo>

const Look = ({roomId}: {roomId: string}) => <a className="chip" href={panelHref(roomId, PANEL)}>Take a look</a>

/** The chats that have it, each with what it has now, and which of them get this version along with the person. `writer` is somebody else whose code it is. */
export const ChatsToo = ({chats: {all, chosen, tick, again}, name, source, pictures, writer, disabled, sendsPictures, onSendPictures}: {
  chats: Chats
  name: string
  source: string
  pictures: readonly ExtensionPicture[]
  writer: string | null
  disabled: boolean
  sendsPictures: boolean
  onSendPictures: (isOn: boolean) => void
}) => {
  const {nameOf} = useRoomNames()
  const [sendingTo, setSendingTo] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  if (!all) return <p>This updates yours, wherever you have it. <span className="quiet" role="status">Checking which chats have it…</span></p>
  const open = all.flatMap(each => (each.is === 'mine' || each.is === 'other' ? [each] : []))
  return (
    <>
      <p>This updates yours, wherever you have it.{open.length > 0 && ` Share it with ${open.length === 1 ? 'this chat' : 'these chats'} too? Each person there decides.`}</p>
      {open.length > 0 && <fieldset className="chats-too" disabled={disabled} aria-label="Chats that get it, too">{open.map(each => (
        <div key={each.roomId}>
          <label><input type="checkbox" checked={chosen.includes(each)} onChange={event => tick(each.roomId, event.target.checked)} /><span><Theirs text={nameOf(each.roomId)} /><small>{each.is === 'mine' ? 'Has the version you have now.'
            : <>Has another version, from {each.by === null ? 'you' : <Theirs text={each.by} />}.{!each.isAgreed && ' You haven’t said yes to that one.'}</>}</small></span></label>
          {each.is === 'other' && <Look roomId={each.roomId} />}
        </div>
      ))}</fieldset>}
      {open.length > 0 && <p>The code is sent to the chats you tick in your name. People who update without asking get it before they’ve seen it. Check it for private things first.</p>}
      {open.length > 0 && writer !== null && <p>They’ll see that you shared it, but not that it came from <Theirs text={writer} />.</p>}
      {open.length > 0 && pictures.length > 0 && <SendPictures isOn={sendsPictures} disabled={disabled} onChange={onSendPictures} />}
      {all.map(({roomId, is}) => {
        const room = <Theirs text={nameOf(roomId)} />
        if (is === 'same') return <p key={roomId}>{room} already has this version.</p>
        if (is === 'twice') return <p key={roomId}>{room} has “<Theirs text={name} />” more than once, so it can’t be updated from here. <Look roomId={roomId} /></p>
        if (is === 'closed') return <p key={roomId}>You can’t change extensions in {room}. There, the new one is only for you. <button className="chip" disabled={disabled} onClick={() => setSendingTo(roomId)}>Send a copy there</button></p>
        return is === 'unknown' && <p key={roomId}>achat couldn’t find out which version {room} has, so it won’t get this one. <button className="chip" disabled={disabled || asking === roomId} onClick={() => {
          setAsking(roomId)
          void again(roomId).finally(() => setAsking(null))
        }}>Try again</button></p>
      })}
      {sendingTo !== null && <Send name={name} pictures={pictures} to={sendingTo} load={async () => source} onClose={() => setSendingTo(null)} />}
    </>
  )
}
