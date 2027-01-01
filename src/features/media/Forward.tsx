import {useEffect, useRef} from 'react'
import {composersOf, useChat, useChatData, useWholeChat} from '@/app/context'
import {RoomPicker} from '@/app/RoomPicker'
import {goInstead, panelHref, roomHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {documentName, isMarked} from '@/chat/words'
import {isText, mayGoInBox, mentionedIn} from '../messageActions'
import {hide} from '../keptFile'
import {useAttempt} from '../useAttempt'
import {nameOf} from './covered'
import {stagingOf} from './staging'

const KINDS = ['m.image', 'm.video', 'm.file']
export const canForward = (message: Message) => message.eventId !== null && (isText(message) || (KINDS.includes(message.kind) && !!message.attachment))

/** What a picture or video is called if its sender gave no usable type. Which kind matters less: whatever
 *  shows it looks at the bytes. */
const USUAL: Record<string, string> = {'m.image': 'image/jpeg', 'm.video': 'video/mp4'}

/** `chat.media` keeps only types that are safe to show. Other apps still need the rest, to know what opens the
 *  file. A picture or video has to stay one whatever its sender said, or it goes as a file, and its place may
 *  not be found. */
const typeOf = ({kind, attachment}: Message, {type}: Blob): string => {
  const said = attachment?.mime?.toLowerCase() ?? ''
  const usual = USUAL[kind]
  if (usual) return type.startsWith(usual.split('/')[0]) || said.includes('svg') ? type : usual
  return type !== 'application/octet-stream' || /^(image|video|audio)\//.test(said) ? type : said || type
}

/** With the same ends of a line as `toOutgoing`, or what follows another one would be outside of the quote, as this person's own words. */
export const quoted = (text: string) => text.split(/\r\n?|[\n\u2028\u2029]/).map(line => `> ${line}`.trimEnd() + '\n').join('')

export const FORWARD = 'forward'
export const openForward = ({roomId, eventId, threadId}: Message) => { location.hash = panelHref(roomId, FORWARD, eventId!, threadId) }

/** Picking a conversation only puts it there, ready to send. Words of somebody else must not go out as this
 *  person's own, so a text becomes a quote, and those under a file stay behind. */
export const Forward = ({roomId, argument}: {roomId: string; argument: string | null}) => {
  const chat = useChat()
  // In a thread, the other one would put the file into that thread.
  const wholeChat = useWholeChat()
  const message = useChatData(c => c.messages(roomId).find(({eventId}) => argument !== null && eventId === argument), [roomId, argument])
  const {busy, error, attempt} = useAttempt()
  const forwardable = !!message && canForward(message)
  /** Whether what was picked is still wanted once it has loaded: not if someone left, or its sender deleted it. */
  const wanted = useRef(false)
  useEffect(() => {
    wanted.current = forwardable
    return () => { wanted.current = false }
  }, [forwardable])
  if (!forwardable) return <p className="quiet pad">This isn’t loaded. Go back and forward it from the conversation.</p>
  const pickForText = async (target: string) => {
    const body = message.mine ? message.body : quoted(message.body)
    if (!(await mayGoInBox({...message, body}, chat, 'Forward')) || !wanted.current) return
    composersOf(wholeChat).restore(target, {body, mentions: message.mine ? mentionedIn(message) : []}, null) // in a quote they're only words
    goInstead(roomHref(target))
  }
  const pickForFile = (target: string) => void attempt(async () => {
    const blob = await chat.media(message)
    if (!wanted.current) return
    const file = new File([blob], documentName(message.attachment!.filename), {type: typeOf(message, blob)})
    void stagingOf(wholeChat).add(target, [isMarked(message) ? hide(file) : file])
    // In place of this panel, so that going back leads to where the file came from.
    goInstead(roomHref(target))
  })
  if (busy) return <p className="quiet pad" role="status">Loading {isMarked(message) ? `the hidden ${nameOf(message)}` : documentName(message.attachment!.filename)}…</p>
  return (
    <>
      {error && <p className="error pad" role="alert">{error}</p>}
      <RoomPicker onPick={isText(message) ? target => void pickForText(target) : pickForFile} />
    </>
  )
}
