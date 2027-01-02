import {useEffect, useState} from 'react'
import {useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import {panelHref} from '@/app/route'
import {useLasting} from '@/app/useLasting'
import type {Message, RoomExtension} from '@/chat/api'
import {isInUse, PANEL} from './Shown'
import * as texts from './texts'

/** A new version is sent first, and only then the chat is told that it has it. So what has just been sent isn't called another one right away. */
const [JUST_SENT_MS, UNTIL_TOLD_MS] = [60_000, 5000]
/** What the chat has, once that's settled, and then what it had last until it is again. Undefined before. */
export const useSettledList = (roomId: string): readonly RoomExtension[] | undefined => {
  const now = useChatData(({roomExtensions}) => (roomExtensions.isSettled(roomId) ? roomExtensions.list(roomId) : undefined), [roomId])
  const [last, setLast] = useState(now)
  if (now && now !== last) setLast(now)
  return now ?? last
}
/** The id of the extension that a message put into the chat. Null if it's none, and as long as nobody needs to know. */
export const useIdPut = ({kind, roomId, eventId, body}: Message, list: readonly RoomExtension[] | undefined): string | null => {
  const {roomExtensions} = useWholeChat()
  const [id, setId] = useState<string | null>(null)
  const known = list?.find(each => each.eventId === eventId)?.id ?? id
  const isWanted = !!list?.length && known === null
  useEffect(() => {
    if (!isWanted) return
    let left = false
    roomExtensions.putBy({kind, roomId, eventId, body}).then(found => left || setId(found), error => console.warn('Which extension a message is about isn’t known', error))
    return () => { left = true }
  }, [isWanted, roomExtensions, kind, roomId, eventId, body])
  return known
}
/** Under the message of a version that the chat doesn't use: an older one, or one that it never had. `now` is what the chat has of that extension. */
export const AnotherNow = ({message, now}: {message: Message; now: RoomExtension | undefined}) => {
  const {own} = useExtensions()
  const {roomId, eventId, sentAt} = message
  const [waitMs] = useState(() => (Date.now() - sentAt < JUST_SENT_MS ? UNTIL_TOLD_MS : 0)) // once, or the line would go and come back when the message gets older than that
  const isAnother = useLasting(now !== undefined && now.eventId !== eventId, waitMs)
  const stateOf = (now: RoomExtension) => {
    const state = own.ofRooms.state(roomId, now)
    return {
      hasIt: isInUse(state) && own.whole().find(each => each.id === own.ofRooms.idOf(roomId, now))?.carried?.eventId === now.eventId,
      isOpen: ['new', 'changed'].includes(state.kind),
    }
  }
  const shown = useStill(now && isAnother ? stateOf(now) : null)
  return shown && <p className="extension-version"><span>{texts.chatUsesAnother}{shown.hasIt && ` ${texts.youHaveThatOne}`}</span><a className="chip" href={panelHref(roomId, PANEL)}>{shown.isOpen ? texts.takeALook : texts.open}</a></p>
}
