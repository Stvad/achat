import {isLinkPicture, previewFor} from '@/engine/linkPictures'
import {webAddress} from './address'
import type {ChatCore} from './core'
import type {LinkPreview} from './linkPreviews'

/** A preview that goes along with a text. `picture` is what `uploadPicture` gave. */
export type OutgoingPreview = Pick<LinkPreview, 'url' | 'title' | 'description'> & {picture: string | null}

/** For previews of links that somebody sends. Nobody is asked about one here: what shows the text box does that. */
export interface OwnLinkPreviews {
  /** The first address in what somebody writes that can have a preview, as they wrote it. Not one in code. */
  linkIn(body: string): string | null
  /** Puts a small picture (JPEG) on the server, encrypted if the chat is, and gives what `OutgoingText.linkPreview` needs. Until it has resolved, the
   *  message goes without it. */
  uploadPicture(roomId: string, picture: Blob): Promise<string>
}

const ADDRESS = /https:\/\/[^\s<>"`\p{C}]+/gu
/** What ends a sentence isn't part of an address. A closing bracket is, if it's opened in there. */
const withoutEnd = (found: string): string => {
  const start = found.replace(/[.,;:!?'’”»…*_~]+$/, '')
  const isClosed = start.endsWith(')') && start.split(')').length > start.split('(').length
  return isClosed || /[\]}]$/.test(start) ? withoutEnd(start.slice(0, -1)) : start
}

const isToPeople = (address: string) => new URL(address).hostname === 'matrix.to'
export const linkIn = (body: string): string | null => {
  if (!body.includes('https://')) return null
  const words = body.replace(/(`+)[\s\S]*?\1/g, ' ')
  return [...words.matchAll(ADDRESS)].map(([found]) => withoutEnd(found))
    .find(link => webAddress(link) !== null && !isToPeople(link)) ?? null
}

/** What `messages.send` needs for it. Null says that the sender wants none, so that nobody's app makes one. */
export const previewParams = (preview: OutgoingPreview | null | undefined) => {
  if (preview === undefined) return {}
  return preview ? {link_previews: [previewFor({url: preview.url, title: preview.title || null, description: preview.description || null, image: preview.picture !== null && isLinkPicture(preview.picture) ? preview.picture : null})]} : {no_link_previews: true}
}

export const createOwnLinkPreviews = ({engine}: Pick<ChatCore, 'engine'>): OwnLinkPreviews => ({
  linkIn,
  uploadPicture: async (roomId, picture) => engine.uploadLinkPicture(roomId, new Uint8Array(await picture.arrayBuffer())),
})
