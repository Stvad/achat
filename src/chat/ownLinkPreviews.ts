import {isLinkPicture, previewFor} from '@/engine/linkPictures'
import type {ChatCore} from './core'
import type {LinkPreview} from './linkPreviews'

/** A preview that goes along with a text. `picture` is what `uploadPicture` gave. */
export type OutgoingPreview = Pick<LinkPreview, 'url' | 'title' | 'description'> & {picture: string | null}

/** For previews of links that somebody sends. Which link that is, `linkIn` says (src/chat/words.ts). */
export interface OwnLinkPreviews {
  /** Puts a small picture (JPEG) on the server, encrypted if the chat is, and gives what `OutgoingText.linkPreview` needs. Until it has resolved, the
   *  message goes without it. */
  uploadPicture(roomId: string, picture: Blob): Promise<string>
}

/** What `messages.send` needs for it. Null says that the sender wants none, so that nobody's app makes one. */
export const previewParams = (preview: OutgoingPreview | null | undefined) => {
  if (preview === undefined) return {}
  return preview ? {link_previews: [previewFor({url: preview.url, title: preview.title || null, description: preview.description || null, image: preview.picture !== null && isLinkPicture(preview.picture) ? preview.picture : null})]} : {no_link_previews: true}
}

export const createOwnLinkPreviews = ({engine}: Pick<ChatCore, 'engine'>): OwnLinkPreviews => ({
  uploadPicture: async (roomId, picture) => engine.uploadLinkPicture(roomId, new Uint8Array(await picture.arrayBuffer())),
})
