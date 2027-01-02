import {useEffect, useState, type MouseEvent} from 'react'
import {useChatData, useExtensions, useWholeChat} from '@/app/context'
import {leaveScreen} from '@/app/leave'
import {goInstead, roomHref, routeBefore, screenHref} from '@/app/route'
import {dropSecondTap, useSettled} from '@/app/settled'
import type {ChatApi, ExtensionCode, ExtensionPicture, Fetching, Message, TrustIssue} from '@/chat/api'
import {LARGE, Larger} from '../../../shared/codeFile'
import {besidesQuotes, extensionsIn, readClaims} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {inTime, SOON_MS} from './inTime'
import {fillIn} from './Own'
import {Review, type Proposal} from './Review'
import {LOOK} from './Shown'
import {Progress, useTransfer} from './transfer'

/** Its address names the message, so it's there again after going back or reloading. No id has a space in it. */
export const lookHref = (roomId: string, eventId: string) => screenHref(LOOK, `${roomId} ${eventId}`)

const HEAVIER: readonly (TrustIssue['level'] | undefined)[] = [undefined, 'sign', 'note', 'warning']
/** The worse of what's known of the message on the screen and of the same as it was found with its file. */
const worse = (one: TrustIssue | null, other: TrustIssue | null) => (HEAVIER.indexOf(other?.level) > HEAVIER.indexOf(one?.level) ? other : one)

type Found = Omit<Proposal, 'from'> & {from: NonNullable<Proposal['from']>}
/** In the line that achat writes into a chat, the code isn't among the words. */
const inNotice = async ({roomExtensions}: ChatApi, message: Message, following: Fetching): Promise<Pick<ExtensionCode, 'source' | 'trustIssue' | 'pictures'> | null> => {
  const {roomId, eventId, senderId: addedBy} = message
  const id = await roomExtensions.putBy(message)
  const code = id === null ? null : await roomExtensions.load(roomId, {id, eventId: eventId!, addedBy}, following)
  if (code && code.writer.id !== addedBy) throw new Error('achat can’t tell any more what’s in this message, so it won’t show it.')
  return code
}
const findIn = async (chat: ChatApi, roomId: string, eventId: string, following: Fetching): Promise<Found> => {
  const message = await chat.oneMessage(roomId, eventId)
  const {kind, body, caption, senderName, senderId, mine, sentAt, edited, trustIssue} = message
  if (kind === 'undecryptable') throw new Error('achat can’t decrypt this message yet.')
  const notice = kind === 'm.notice' ? await inNotice(chat, message, following) : null
  const words = (kind === 'm.file' ? caption : body) ?? ''
  const [inText, another] = extensionsIn(words)
  const [code, pictures] = notice ? [notice, notice.pictures ?? []] : await Promise.all([
    kind === 'm.file' && inText === undefined ? chat.extensionFiles.load(message, following) : inText !== undefined && another === undefined && kind !== 'm.file' ? {source: inText, trustIssue: null} : null,
    inTime(chat.extensionPictures.in(message), SOON_MS).catch((): readonly ExtensionPicture[] => []),
  ])
  if (!code) throw new Error('There’s no extension in this message.')
  const {source} = code
  return {
    source, pictures, replacing: null, rooms: null, here: roomId,
    from: {name: senderName, id: senderId, mine, encrypted: chat.room(roomId)?.encrypted === true, trustIssue: worse(trustIssue, code.trustIssue), besides: notice ? null : besidesQuotes(words), original: source, sentAt, isMessageChanged: edited},
  }
}

const Looking = ({roomId, eventId}: {roomId: string; eventId: string}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const [found, setFound] = useState<Found | null>(null)
  const {busy, error, failure, attempt} = useAttempt()
  /** Whoever leaves while a file is fetched ends that. */
  const transfer = useTransfer()
  const load = (most = LARGE) => attempt(async () => setFound(await transfer.follow(following => findIn(chat, roomId, eventId, {...following, most}))))
  // Once: what's shown is what will be added, whatever becomes of the message.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [])
  const large = failure?.thrown instanceof Larger ? failure.thrown.size : undefined
  if (!found) return error && !busy ? <p className={large === undefined ? 'error' : 'quiet'} role="alert">{error} <button className="chip" onClick={() => void load(large)}>{large === undefined ? 'Try again' : 'Download'}</button></p>
    : <><p className="quiet" role="status">Loading…</p><Progress transfer={transfer} /></>
  const leave = (event: MouseEvent) => {
    dropSecondTap(event) // it would hit something in the conversation
    if (routeBefore().roomId !== null) leaveScreen(event.detail === 0)
    else goInstead(roomHref(roomId))
  }
  return (
    <Review name={readClaims(found.source).name!} proposal={found} isSent back={null} onLeave={leave} onChange={proposal => setFound({...found, ...proposal, from: found.from})} onShared={() => {}}
      onEdit={() => void fillIn(chat, own.list(), {...found, isToEdit: true})}
      onDone={(_, event) => { if (event) leave(event) }} />
  )
}

/** For looking at what a message brings, and adding it. It's in no list, and keeps nothing: each time, the message itself says what it is. */
export const LookPage = ({argument}: {argument: string | null}) => {
  const [roomId, eventId] = (argument ?? '').split(' ')
  const isReady = useChatData(chat => chat.ready(), [])
  return (
    <div className="extensions" {...useSettled<HTMLDivElement>()}>
      {!roomId || !eventId ? <p>There’s nothing here.</p> : isReady ? <Looking roomId={roomId} eventId={eventId} /> : <p className="quiet" role="status">Loading…</p>}
    </div>
  )
}
