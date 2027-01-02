import {useEffect, useState} from 'react'
import {useExtensions, useStill} from '@/app/context'
import type {RoomExtension} from '@/chat/api'
import {listed} from '../listed'
import {useRoomNames} from '../roomNames'
import {allOf, codeIdOf, shortOf} from './codeId'
import {Theirs} from './Shown'
import * as texts from './texts'
import {useCodeIds, useKnownRooms} from './useCodes'

/** Undefined until it's known. */
const useCodeIdOf = (source: string): string | undefined => {
  const [found, setFound] = useState<{source: string; id: string} | null>(null)
  useEffect(() => {
    let left = false
    void codeIdOf(source).then(id => left || setFound({source, id}))
    return () => { left = true }
  }, [source])
  return found?.source === source ? found.id : undefined
}
/** Which of the chats where the person has one on have this code, and whether what they have on for `extension` is other code. */
const useSameCode = (id: string | undefined, here: {roomId: string; extension: RoomExtension} | undefined) => {
  const {own} = useExtensions()
  const {rooms} = useRoomNames()
  const on = own.ofRooms.on()
  const all = own.whole().filter(({carried}) => carried && on.includes(carried) && rooms.some(room => room.id === carried.roomId))
  const ids = useCodeIds(all.map(({hash}) => hash))
  const idOf = ({hash}: {hash: string}) => ids?.get(hash) ?? null
  const same = all.filter(each => id !== undefined && idOf(each) === id && each.carried!.roomId !== here?.roomId).map(({carried}) => carried!)
  useKnownRooms(same)
  const yours = here && all.find(each => each.id === own.ofRooms.idOf(here.roomId, here.extension))
  const itsId = yours ? idOf(yours) : null
  return {
    rooms: [...new Set(same.filter(carried => own.ofRooms.knownNow(carried)?.eventId === carried.eventId).map(({roomId}) => roomId))],
    isOther: id !== undefined && itsId !== null && itsId !== id,
  }
}
/** For comparing with somebody else, beside the code. achat itself compares all of it. `here` is where that code is from. Without that it's the person's own, and the page says
 *  already in which chats they have it. */
export const CodeId = ({source, here}: {source: string; here?: {roomId: string; extension: RoomExtension}}) => {
  const id = useCodeIdOf(source)
  const {nameOf} = useRoomNames()
  const [isAll, setAll] = useState(false)
  const {rooms, isOther} = useStill(useSameCode(id, here))
  return ( // it takes its room before it's known, or the buttons below would move
    <div className="code-id quiet">
      <p>{texts.codeId} <code>{id === undefined ? '…' : isAll ? allOf(id) : shortOf(id)}</code> <button className="chip" disabled={id === undefined} aria-expanded={isAll} onClick={() => setAll(!isAll)}>{isAll ? texts.showLess : texts.showAll}</button></p>
      <p>{texts.codeIdMeans}</p>
      {here && rooms.length > 0 && <p><Theirs text={texts.sameCodeAsIn(listed(rooms.map(nameOf)))} /></p>}
      {isOther && <p>{texts.notYourCode}</p>}
    </div>
  )
}
