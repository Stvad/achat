import type {RoomAttachmentContentView, RoomAttachmentKind, RoomAttachmentView, TimelineItemContentView} from '@/engine/generated/protocol'
import type {FileOf, TrustIssue} from './api'
import {toAttachment} from './attachments'
import {namesIn, type ChatCore} from './core'
import {inTime} from './replies'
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
  sender: string
  senderName: string
  sentAt: number
  /** A file's name, or the words with the links. */
  body: string
  /** Addresses of the web. The sender may have hidden one behind a spoiler, which only the message itself says. */
  links: readonly string[]
}

export interface Shared {
  /** The newest first, as many as `limit`, or a few less where something was left out. From this device alone, which knows
   *  what `search.index` counts. `more`: a larger limit gives more. */
  list(roomId: string, kind: SharedKind, limit: number): Promise<{items: readonly SharedItem[]; more: boolean}>
  /** What the chat would say beside this message. Asks the server, which can take half a minute. Never rejects. */
  trustIssue(item: SharedItem): Promise<TrustIssue | null>
}

/** The engine gives no more at once, whatever it's asked for. */
const MOST = 200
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

/** What makes one file another: where it is, and for an encrypted one what opens it. */
export const fileIn = (content: unknown): string | null => {
  const {file, url} = (content ?? {}) as {file?: {url?: unknown; key?: {k?: unknown}; iv?: unknown; hashes?: {sha256?: unknown}}; url?: unknown}
  // Without the padding of Base64, which the engine leaves out and some apps write.
  if (file) return JSON.stringify([file.url, file.key?.k, file.iv, file.hashes?.sha256]).replaceAll('=', '')
  return typeof url === 'string' ? url : null
}
/** The same from what the engine gives: an address, or JSON as in the message. */
export const fileOf = (source: unknown): string | null => (typeof source !== 'string' ? null : fileIn(source.startsWith('{') ? JSON.parse(source) : {url: source}))
/** Whether an event that the server found has this file, and is by this person. The server says which event it is, so it could
 *  be any, such as one that's encrypted as it should be. After an edit with another file it doesn't match either. */
const isOf = (found: string, {sender, content: {source}}: SharedItem): boolean => {
  const event = JSON.parse(found) as {sender?: unknown; content?: {itemtypes?: unknown}} | null
  const gallery = event?.content?.itemtypes
  const files = [event?.content, ...(Array.isArray(gallery) ? gallery as unknown[] : [])].map(fileIn)
  const listed = fileOf(source)
  return event?.sender === sender && listed !== null && files.includes(listed)
}

export const createShared = ({engine, rooms}: ChatCore): Shared => {
  const {rpc} = engine
  const toItem = (roomId: string, names: ReadonlyMap<string, string>) => ({event_id: eventId, gallery_index: index, sender, timestamp, content}: RoomAttachmentView): SharedItem[] => {
    const attachment = toAttachment(content as TimelineItemContentView)
    const links = linksOf(content)
    if (attachment ? isVoice(attachment) : !links.length) return []
    return [{
      id: index === null ? eventId : `${eventId}/${index}`, eventId, roomId, sender, senderName: names.get(sender) ?? sender, sentAt: possibleTime(timestamp),
      kind: attachment ? `m.${content.kind}` : 'm.text', body: attachment?.filename ?? String((content as {body?: unknown}).body), attachment, links, content,
    }]
  }
  return {
    list: async (roomId, kind, limit) => {
      const names = namesIn(engine, roomId)
      const found: RoomAttachmentView[] = []
      let from: string | null = null
      do {
        const page: Awaited<ReturnType<typeof rpc.rooms.attachments>> = await rpc.rooms.attachments({room_id: roomId, kind: KIND[kind], limit: Math.min(MOST, limit - found.length), from})
        found.push(...page.items)
        from = page.next_batch
      } while (from !== null && found.length < limit)
      return {items: found.flatMap(toItem(roomId, await names)), more: from !== null}
    },
    trustIssue: async item => {
      const {roomId, eventId} = item
      if (rooms().find(({room_id}) => room_id === roomId)?.encrypted === false) return null
      // The engine says how it was encrypted only together with the original.
      return inTime(rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false}))
        .then(found => (found.encrypted && !isOf(found.source, item) ? UNCHECKED : trustIssueOfSource(found))).catch(() => UNCHECKED)
    },
  }
}
