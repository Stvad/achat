import type {TimelineItemView, UrlPreviewView} from '@/engine/generated/protocol'
import {isFileAddress} from '../../shared/codeFile'
import {webAddress} from './address'
import {isEncryptedSource} from './attachments'
import type {ChatCore} from './core'
import {addressOf, type QuotedPicture} from './quotedPictures'
import {fieldsOf} from './raw'
import {cutShort, linksShownIn, plainLine} from './words'

/** What a message brings along to show of a page that it links to. Its sender wrote all of it, and nobody asked that page. So only `url`
 *  says where it leads, whatever the rest claims. */
export interface LinkPreview {
  /** http or https. */
  url: string
  /** On one line, and empty if there's none. So is `description`. */
  title: string
  description: string
  /** For `attachments.preview`. */
  picture: QuotedPicture | null
}

const MOST = 3
const [LONGEST_TITLE, LONGEST_DESCRIPTION] = [150, 300]

const words = (value: unknown, longest: number): string => cutShort((typeof value === 'string' && plainLine(value)) || '', longest)

const toPicture = (roomId: string, source: string): QuotedPicture =>
  ({kind: 'm.image', roomId, address: addressOf(source), content: {source}, attachment: null})

/** Null if there would be nothing to see but the address. `source` is as the engine has it for files. */
const toPreview = (roomId: string, given: {url: unknown; title: unknown; description: unknown; source: string | null}): LinkPreview | null => {
  const url = webAddress(given.url)
  const [title, description] = [words(given.title, LONGEST_TITLE), words(given.description, LONGEST_DESCRIPTION)]
  return url !== null && (title || description || given.source !== null) ? {url, title, description, picture: given.source === null ? null : toPicture(roomId, given.source)} : null
}

const ofEngine = (roomId: string, {url, title, description, image}: UrlPreviewView) =>
  toPreview(roomId, {url, title, description, source: image !== null && (isEncryptedSource(image) || isFileAddress(image)) ? image : null})

/** Anything else with an address in it, the engine would fetch. */
const sourceIn = (file: unknown, address: unknown): string | null => {
  if (file) return isFileAddress(fieldsOf(file).url) ? JSON.stringify({file}) : null
  return isFileAddress(address) ? address : null
}

/** Those that don't name an address in the text, as the bridge to Messenger sends them. The standard (MSC4095) has them left out, and achat shows
 *  them, because the card says where each leads. Those that do name one are the engine's to judge: it knows whether the text has it. */
export const unmatchedIn = (roomId: string, content: unknown): LinkPreview[] => {
  const {'m.url_previews': standard, 'com.beeper.linkpreviews': older} = fieldsOf(content)
  const given = standard ?? older
  return (Array.isArray(given) ? given : []).map(fieldsOf).flatMap(each => {
    if (each['matrix:matched_url'] || each.matched_url) return []
    // The second is what mautrix's bridges call it in the standard's list.
    const file = each['matrix:image:encrypted'] ?? each['matrix:image:encryption'] ?? each['beeper:image:encryption']
    return toPreview(roomId, {url: each['og:url'], title: each['og:title'], description: each['og:description'], source: sourceIn(file, each['og:image'])}) ?? []
  })
}

const NONE: readonly LinkPreview[] = []
/** As many as the engine gives at once. Further back, those of a bridge don't show. */
const NEARBY = 500

/** The previews that came with messages (docs/architecture.md). achat asks nobody for any. */
export const createLinkPreviews = ({engine, changed}: Pick<ChatCore, 'engine' | 'changed'>) => {
  /** Those the engine doesn't tell of, by the message. Empty for one that turned out to have none. */
  const unmatched = new Map<string, readonly LinkPreview[]>()
  /** One that isn't stored yet is looked for again once it changes. */
  const lookedFor = new WeakSet<TimelineItemView>()
  /** The rooms in which a look is about to begin. */
  const isNext = new Set<string>()

  const look = async (roomId: string) => {
    await Promise.resolve() // all that are listed together have been asked for by then
    isNext.delete(roomId)
    const events = (await engine.rpc.timeline.events({room_id: roomId, event_type: 'm.room.message', limit: NEARBY})).map(fieldsOf)
    let isNews = false
    for (const {event_id: id, content} of events) {
      if (typeof id !== 'string' || unmatched.has(id)) continue
      const previews = unmatchedIn(roomId, content)
      unmatched.set(id, previews)
      isNews ||= previews.length > 0
    }
    if (isNews) void changed(roomId)
  }

  /** The engine says only that there's a list with nothing in it to show. That can also be an empty one: its sender wants no previews. */
  const isUnread = ({link_previews_removed: hasOnlyOthers, event_id: id, content}: TimelineItemView): boolean =>
    !!hasOnlyOthers && id !== null && !('edited' in content && content.edited)
  const unmatchedOf = (roomId: string, item: TimelineItemView): readonly LinkPreview[] => {
    if (!isUnread(item)) return NONE
    const id = item.event_id!
    if (!unmatched.has(id) && !lookedFor.has(item)) {
      lookedFor.add(item)
      if (!isNext.has(roomId)) {
        isNext.add(roomId)
        look(roomId).catch(error => console.warn('Link previews couldn’t be looked up', error))
      }
    }
    return unmatched.get(id) ?? NONE
  }

  return {
    of: (roomId: string, item: TimelineItemView): readonly LinkPreview[] => {
      if (!('html' in item.content)) return NONE // what stands beside something encrypted isn't by its sender
      const read = item.bundled_link_previews.flatMap(each => ofEngine(roomId, each) ?? [])
      const all = read.length ? read : unmatchedOf(roomId, item)
      if (!all.length) return NONE
      const isHiding = !!item.content.html?.includes('data-mx-spoiler')
      const shown = isHiding ? all.filter(({url}) => linksShownIn(item).has(url)) : all
      return [...new Map(shown.map(each => [each.url, each])).values()].slice(0, MOST)
    },
  }
}
