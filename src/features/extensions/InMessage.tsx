import {useMemo} from 'react'
import {useExtensions, useStill, useWholeChat} from '@/app/context'
import {screenHref} from '@/app/route'
import type {Message, OwnExtension} from '@/chat/api'
import {besidesQuotes, extensionsIn, isSameCode, readClaims} from '../../../shared/extension'
import {fillIn, SCREEN} from './Own'
import {OFF, Theirs} from './Shown'
import {useCodes} from './useCodes'
import {standingOf} from './versions'

const NONE: readonly OwnExtension[] = []
/** The one with this name that the person has, and what the message's code is to that. Undefined until its code is read. */
const useStanding = (source: string | undefined, message: Message) => {
  const {own} = useExtensions()
  const name = useMemo(() => source && readClaims(source).name, [source])
  const sameName = name ? own.list().filter(each => each.name === name) : NONE
  const codes = useCodes(sameName.map(({hash}) => hash))
  if (source === undefined || !sameName.length) return null
  if (!codes) return undefined
  const same = sameName.find(({hash}) => isSameCode(codes.get(hash) ?? '', source))
  const theirs = same ?? (sameName.length === 1 ? sameName[0] : null) // with several, there's no telling which one this is a version of
  return theirs && {extension: theirs, state: own.state(theirs.id).kind, standing: standingOf(source, message, theirs, codes.get(theirs.hash) ?? null)}
}

const WORDS = {same: 'You have this version', changed: 'You have this version, with your own changes', older: 'You have a newer version'}
const NOT_WORKING = ['slow', 'broken', 'failed']

/** In a message that has the code of an extension, such as Claude's answer to a request. With several, there's no telling which one is meant. */
export const InMessage = ({message}: {message: Message}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const [source, another] = useMemo(() => extensionsIn(message.body), [message.body])
  const isOne = source !== undefined && another === undefined
  const found = useStill(useStanding(isOne ? source : undefined, message))
  if (!isOne) return null
  const {senderName, senderId, roomId, trustIssue, body, mine, sentAt, edited} = message
  const look = () => fillIn(chat, own.list(), {source, here: roomId, from: {name: senderName, id: senderId, mine, encrypted: chat.room(roomId)?.encrypted === true, trustIssue, besides: besidesQuotes(body), original: source, sentAt, isMessageChanged: edited}})
  const button = (label: React.ReactNode) => <button className="chip" onClick={look}>{label}</button>
  if (!found || found.standing === 'another') return <p className="extension-version" data-unknown={found === undefined || undefined}>{button('Look at this extension')}</p>
  const {standing, state, extension} = found
  if (standing === 'newer') return <p className="extension-version">{button(<>Update “<Theirs text={extension.name} />”</>)}</p>
  return (
    <p className="extension-version">
      <span>{WORDS[standing]}{standing === 'same' && OFF.includes(state) ? '. It’s off' : standing === 'same' && NOT_WORKING.includes(state) ? ', but it doesn’t work' : ''}.</span>
      {standing === 'same' ? <a className="chip" href={screenHref(SCREEN)}>Your extensions</a> : button('Look at this one')}
    </p>
  )
}
