import {useMemo, type ReactNode} from 'react'
import {useExtensions, useStill, useWholeChat} from '@/app/context'
import {panelHref, screenHref} from '@/app/route'
import type {Message, OwnExtension} from '@/chat/api'
import {besidesQuotes, extensionsIn, isSameCode, readClaims} from '../../../shared/extension'
import {useAttempt} from '../useAttempt'
import {useRoomNames} from '../roomNames'
import {fillIn, SCREEN} from './Own'
import {BACK, OFF, PANEL, Theirs} from './Shown'
import {useCodes, useMayChange} from './useCodes'
import {standingOf} from './versions'

const NONE: readonly OwnExtension[] = []
/** The one with this name that the person has, their own or one of a conversation, and what the message's code is to that.
 *  Undefined until that's known. */
const useStanding = (source: string | undefined, message: Message) => {
  const {own} = useExtensions()
  const name = useMemo(() => source && readClaims(source).name, [source])
  const inRooms = own.ofRooms.on()
  const all = name ? own.whole().filter(({name: its, carried, removed}) => (carried ? inRooms.includes(carried) : !removed && its === name)) : NONE
  const codes = useCodes(all.map(({hash}) => hash))
  const named = codes ? all.filter(({carried, hash}) => !carried || readClaims(codes.get(hash) ?? '').name === name) : NONE
  const theirOwn = named.filter(({carried}) => !carried)
  const sameName = theirOwn.length ? theirOwn : named
  const same = codes && named.find(({hash}) => isSameCode(codes.get(hash) ?? '', source ?? ''))
  const found = same ?? (sameName.length === 1 ? sameName[0] : null) // with several, there's no telling which one this is a version of
  const may = useMayChange(found?.carried && !same ? found.carried.roomId : null)
  if (!all.length) return null
  if (!codes || may === undefined) return undefined
  if (!found || source === undefined) return null
  const {carried} = found
  const state = carried ? own.ofRooms.state(carried.roomId, {...carried, addedBy: ''}) : own.state(found.id)
  const standing = standingOf(source, message, found, codes.get(found.hash) ?? null)
  return {extension: found, name: name!, state: state.kind, standing: may ? standing : 'another'}
}

const WORDS = {same: 'You have this version', changed: 'You have this version, with your own changes', older: 'You have a newer version'}
const NOT_WORKING = ['slow', 'broken', 'failed']

/** In a message that has the code of an extension, such as Claude's answer to a request. With several, there's no telling which one is meant. */
export const InMessage = ({message}: {message: Message}) => {
  const chat = useWholeChat()
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const {busy, error, attempt} = useAttempt()
  const [source, another] = useMemo(() => extensionsIn(message.body), [message.body])
  const isOne = source !== undefined && another === undefined
  const found = useStill(useStanding(isOne ? source : undefined, message))
  if (!isOne) return null
  const {senderName, senderId, roomId, trustIssue, body, mine, sentAt, edited} = message
  const isVersion = found && found.standing !== 'another'
  const {carried, id, hash} = isVersion ? found.extension : {carried: null, id: '', hash: ''}
  const look = () => fillIn(chat, own.list(), {
    source, here: roomId, from: {name: senderName, id: senderId, mine, encrypted: chat.room(roomId)?.encrypted === true, trustIssue, besides: besidesQuotes(body), original: source, sentAt, isMessageChanged: edited},
    updating: carried ? {roomId: carried.roomId, id, hash} : undefined,
  })
  const button = (label: ReactNode) => <button className="chip" onClick={look}>{label}</button>
  if (!isVersion) return <p className="extension-version" data-unknown={found === undefined || undefined}>{button('Look at this extension')}</p>
  const {standing, state, name} = found
  const there = carried && <> in “<Theirs text={nameOf(carried.roomId)} />”</>
  if (standing === 'newer' || standing === 'another') return <p className="extension-version">{button(<>Update “<Theirs text={name} />”{there}</>)}</p>
  return (
    <p className="extension-version">
      <span>{WORDS[standing]}{there}{standing === 'same' && OFF.includes(state) ? '. It’s off' : standing === 'same' && NOT_WORKING.includes(state) ? ', but it doesn’t work' : ''}.</span>
      {standing !== 'same' ? button('Look at this one') : <a className="chip" href={carried ? panelHref(carried.roomId, PANEL) : screenHref(SCREEN)}>{carried ? 'Its extensions' : 'Your extensions'}</a>}
      {standing === 'same' && !carried && own.canGoBack(id) && <button className="chip" disabled={busy} onClick={() => void attempt(() => own.goBack(id))}>{BACK}{OFF.includes(state) && ', and turn on'}</button>}
      {error && <span className="error" role="alert">{error}</span>}
    </p>
  )
}
