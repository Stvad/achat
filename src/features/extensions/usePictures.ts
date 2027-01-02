import {useEffect, useState} from 'react'
import {useExtensions, useStill, useWholeChat} from '@/app/context'
import type {ExtensionAbout, ExtensionPicture, OwnExtension, RoomExtension} from '@/chat/api'
import {inTime} from './inTime'
import {fromOf, isFromSame} from './versions'

type Pictures = readonly ExtensionPicture[]
const NONE: Pictures = []
const LOOK_MS = 20_000
/** So many versions back. Each is a question to the server. */
const MOST_BACK = 3
export const asEarlier = (pictures: Pictures): Pictures => pictures.map(picture => ({...picture, isEarlier: true}))

/** What `read` gives, once for each `key`. Nothing until then, without a key, and if it can't be had: nobody misses pictures that they don't know of. */
const useFound = (key: string | null, read: () => Promise<Pictures>): Pictures => {
  const [found, setFound] = useState<{key: string; pictures: Pictures} | null>(null)
  useEffect(() => {
    if (key === null) return
    let left = false
    inTime(read(), LOOK_MS).then(pictures => left || setFound({key, pictures}), (error: unknown) => console.warn('Which pictures an extension has couldn’t be read', error))
    return () => { left = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return useStill(found?.key === key && found ? found.pictures : NONE)
}

/** Those of one of the person's own. */
export const useOwnPictures = (extension: Pick<OwnExtension, 'at' | 'hash'> | null | undefined): Pictures => {
  const {own} = useExtensions()
  return useFound(extension ? JSON.stringify([extension.at, extension.hash]) : null, () => own.pictures(extension!))
}

const whose = (about: ExtensionAbout) => fromOf({id: about.writer.id, name: ''}, {...about, isUnverified: false})
/** Those of a conversation's version, or else the last ones from before it, by the same person. Each version has to be the one that the next one names. */
export const findPictures = async (look: (eventId: string) => Promise<ExtensionAbout>, about: ExtensionAbout): Promise<Pictures> => {
  let now = about
  for (let back = 0; !now.pictures?.length && back < MOST_BACK && now.after && now.afterId; back++) {
    const before = await look(now.afterId)
    if (before.version !== now.after || !(about.writer.mine || isFromSame(whose(before), whose(about)))) return NONE
    now = before
  }
  return now === about ? now.pictures ?? NONE : asEarlier(now.pictures ?? NONE)
}
export const useRoomPictures = (roomId: string, extension: RoomExtension, about: ExtensionAbout | undefined): Pictures => {
  const {roomExtensions} = useWholeChat()
  return useFound(about ? about.version : null, () => findPictures(eventId => roomExtensions.look(roomId, {...extension, eventId}), about!))
}
