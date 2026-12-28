import {useMemo, type ReactNode} from 'react'
import {useExtensions, useStill, useWholeChat} from '@/app/context'
import {panelHref, screenHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {besidesQuotes, extensionsIn, isSameCode, readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {Back} from './Back'
import {fillIn, SCREEN} from './Own'
import {OFF, PANEL, Theirs} from './Shown'
import {useCodes, useMayChange} from './useCodes'
import {standingOf} from './versions'

/** The one with this name that the person has, their own or one of a conversation, and what the message's code is to that.
 *  Undefined until that's known, and null if there's none. */
const useStanding = (source: string, message: Message) => {
  const {own} = useExtensions()
  const name = useMemo(() => readClaims(source).name, [source])
  const opened = own.ofRooms.opened()
  /** Not once the conversation has another one, or none. */
  const inRooms = own.ofRooms.on().filter(({roomId, id, eventId}) => opened.get(roomId)?.some(each => each.id === id && each.eventId === eventId) ?? true)
  const all = own.whole().filter(({name: its, carried, removed}) => (carried ? inRooms.includes(carried) : !removed && its === name))
  const codes = useCodes(all.map(({hash}) => hash))
  const named = codes ? all.filter(({carried, hash}) => !carried || readClaims(codes.get(hash) ?? '').name === name) : []
  const theirOwn = named.filter(({carried}) => !carried)
  const sameName = theirOwn.length ? theirOwn : named
  const same = named.find(({hash}) => isSameCode(codes?.get(hash) ?? '', source))
  const extension = same ?? (sameName.length === 1 ? sameName[0] : null) // with several, there's no telling which one this is a version of
  const may = useMayChange(extension?.carried && !same ? extension.carried.roomId : null)
  if (!all.length) return null
  if (!codes || may === undefined) return undefined
  if (!extension || !may) return null
  const {carried} = extension
  const standing = standingOf(source, message, extension, codes.get(extension.hash) ?? null)
  const {kind} = carried ? own.ofRooms.state(carried.roomId, {...carried, addedBy: ''}) : own.state(extension.id)
  return standing === 'another' ? null : {extension, name: name!, state: kind, standing}
}

const WORDS = {same: 'You have this version', changed: 'You have this version, with your own changes', older: 'You have a newer version'}
const NOT_WORKING = ['slow', 'broken', 'failed']

const Version = ({source, message}: {source: string; message: Message}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const found = useStill(useStanding(source, message))
  const {senderName, senderId, roomId, trustIssue, body, mine, sentAt, edited} = message
  const button = (label: ReactNode) => <button className="chip" onClick={() => fillIn(chat, own.list(), {
    source, here: roomId, from: {name: senderName, id: senderId, mine, encrypted: chat.room(roomId)?.encrypted === true, trustIssue, besides: besidesQuotes(body), original: source, sentAt, isMessageChanged: edited},
    updating: found?.extension.carried ? {roomId: found.extension.carried.roomId, id: found.extension.id} : undefined,
  })}>{label}</button>
  if (!found) return <p className="extension-version" data-unknown={found === undefined || undefined}>{button('Look at this extension')}</p>
  const {standing, state, name, extension: {carried, id}} = found
  const there = carried && <> in “<Theirs text={nameOf(carried.roomId)} />”</>
  if (standing === 'newer' || standing === 'unsure') return <p className="extension-version">{button(<>{standing === 'newer' ? 'Update' : 'Look at this version of'} “<Theirs text={name} />”{there}</>)}</p>
  const isSame = standing === 'same'
  const endsMore = own.answers.rooms(id).length > 0 || own.waitingIn(id).length > 0 // which only their page says
  return (
    <p className="extension-version">
      <span>{WORDS[standing]}{there}{isSame && OFF.includes(state) ? '. It’s off' : isSame && NOT_WORKING.includes(state) ? ', but it doesn’t work' : ''}.</span>
      {!isSame ? button('Look at this one') : <a className="chip" href={carried ? panelHref(carried.roomId, PANEL) : screenHref(SCREEN)}>{carried ? 'Its extensions' : 'Your extensions'}</a>}
      {isSame && !carried && !endsMore && <Back id={id} />}
    </p>
  )
}

/** In a message that has the code of an extension, such as Claude's answer to a request. With several, there's no telling which one is meant. */
export const InMessage = ({message}: {message: Message}) => {
  const [source, another] = useMemo(() => extensionsIn(message.body), [message.body])
  return source !== undefined && another === undefined && <Version source={source} message={message} />
}
