import type {RoomAttachmentContentView, RoomAttachmentKind, RoomAttachmentView, TimelineItemContentView} from '@/engine/generated/protocol'
import type {FileOf, TrustIssue} from './api'
import {toAttachment} from './attachments'
import {namesIn, type ChatCore} from './core'
import {possibleTime} from './time'
import {trustIssueOfSource, UNCHECKED} from './trust'

export type SharedKind = 'photos' | 'files' | 'links'

/** A photo, a video, a file, or a message with links. It doesn't say whether it can be trusted: what opens it asks
 *  `trustIssue`, or leads to the message. */
export interface SharedItem extends FileOf {
  /** For telling them apart: one message can have several files. */
  id: string
  eventId: string
  roomId: string
  senderName: string
  sentAt: number
  /** A file's name, or the words with the links. */
  body: string
  /** Addresses of the web. */
  links: readonly string[]
}

export interface Shared {
  /** The newest first, as many as `limit`, or a few less where something was left out. From this device alone, which knows
   *  what `search.index` counts. `more`: a larger limit gives more. */
  list(roomId: string, kind: SharedKind, limit: number): Promise<{items: readonly SharedItem[]; more: boolean}>
  /** What the chat would say beside this message. Asks the server. Never rejects. */
  trustIssue(item: SharedItem): Promise<TrustIssue | null>
}

const KIND: Record<SharedKind, RoomAttachmentKind> = {photos: 'media', files: 'file', links: 'link'}

/** Not links to people and rooms, which every mention has. */
const webAddress = (written: unknown): string[] => {
  try {
    const url = new URL(written as string)
    return ['http:', 'https:'].includes(url.protocol) && url.hostname !== 'matrix.to' ? [url.href] : []
  } catch {
    return []
  }
}
const linksOf = (content: RoomAttachmentContentView) => (content.kind === 'link' ? [...new Set(content.urls.flatMap(webAddress))] : [])

/** What achat and Element call them. The engine doesn't tell them from other sounds. */
const isVoice = ({mime, filename}: {mime: string | null; filename: string}) => !!mime?.startsWith('audio/') && /^voice message\b/i.test(filename)

export const createShared = ({engine, rooms}: ChatCore): Shared => {
  const {rpc} = engine
  const toItem = (roomId: string, names: ReadonlyMap<string, string>) => ({event_id: eventId, gallery_index: index, sender, timestamp, content}: RoomAttachmentView): SharedItem[] => {
    const attachment = toAttachment(content as TimelineItemContentView, null)
    const links = linksOf(content)
    if (attachment ? isVoice(attachment) : !links.length) return []
    return [{
      id: index === null ? eventId : `${eventId}/${index}`, eventId, roomId, senderName: names.get(sender) ?? sender, sentAt: possibleTime(timestamp),
      kind: attachment ? `m.${content.kind}` : 'm.text', body: attachment?.filename ?? String((content as {body?: unknown}).body), attachment, links, content,
    }]
  }
  return {
    list: async (roomId, kind, limit) => {
      const [{items, next_batch: next}, names] = await Promise.all([rpc.rooms.attachments({room_id: roomId, kind: KIND[kind], limit, from: null}), namesIn(engine, roomId)])
      return {items: items.flatMap(toItem(roomId, names)), more: next !== null}
    },
    trustIssue: async ({roomId, eventId}) => {
      if (rooms().find(({room_id}) => room_id === roomId)?.encrypted === false) return null
      // The engine says how it was encrypted only together with the original.
      return rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: true}).then(source => trustIssueOfSource(source), () => UNCHECKED)
    },
  }
}
