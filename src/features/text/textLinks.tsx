import {useMemo} from 'react'
import {useRoomFacet} from '@/app/context'
import {textLinksFacet, type TextLink, type TextLinks} from '@/app/extensionPoints'
import {safeLink, type FindLinks, type Found} from './Formatted'

/** In one stretch of text. More would only make a message slow to draw. */
const MOST = 200

const foundBy = ({find}: TextLinks, text: string): readonly TextLink[] => {
  try {
    return find(text).slice(0, MOST)
  } catch (error) {
    console.warn('No links could be made in a message', error)
    return []
  }
}

/** Those that can be drawn. What finds them may be an extension that achat knows nothing about. */
const usable = (found: readonly TextLink[], text: string): Found[] => found.flatMap(({start, end, href}) => {
  const url = typeof href === 'string' ? safeLink(href) : null
  const inside = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= text.length
  return url && url.protocol !== 'mailto:' && inside ? [{start, end, url}] : []
})

/** Where two want the same words, the one contributed last has them, so a room's own beats achat's. */
export const linksFor = (text: string, contributed: readonly TextLinks[]): readonly Found[] => {
  const links: Found[] = []
  for (const link of contributed.toReversed().flatMap(each => usable(foundBy(each, text), text))) {
    if (links.length < MOST && links.every(({start, end}) => link.end <= start || link.start >= end)) links.push(link)
  }
  return links.sort((a, b) => a.start - b.start)
}

export const useTextLinks = (roomId: string): FindLinks => {
  const contributed = useRoomFacet(textLinksFacet, roomId)
  return useMemo(() => text => linksFor(text, contributed), [contributed])
}
