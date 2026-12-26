import {useMemo, type ReactNode} from 'react'
import {useRoomFacet} from '@/app/context'
import {textLinksFacet, type TextLink, type TextLinks} from '@/app/extensionPoints'
import {Link, safeLink, type DrawWords} from './Formatted'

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
const usable = (found: readonly TextLink[], text: string) => found.flatMap(({start, end, href}) => {
  const url = typeof href === 'string' ? safeLink(href) : null
  const inside = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= text.length
  return url && url.protocol !== 'mailto:' && inside ? [{start, end, url}] : []
})

/** Where two want the same words, the one contributed last has them, so a room's own beats achat's. */
export const linkWords = (text: string, contributed: readonly TextLinks[]): ReactNode => {
  const links: ReturnType<typeof usable> = []
  for (const link of contributed.toReversed().flatMap(each => usable(foundBy(each, text), text))) {
    if (links.length < MOST && links.every(({start, end}) => link.end <= start || link.start >= end)) links.push(link)
  }
  if (!links.length) return text
  const parts: ReactNode[] = []
  let drawn = 0
  for (const {start, end, url} of links.sort((a, b) => a.start - b.start)) {
    const words = text.slice(start, end)
    parts.push(text.slice(drawn, start), <Link key={start} url={url} words={words}>{words}</Link>)
    drawn = end
  }
  return [...parts, text.slice(drawn)]
}

export const useTextLinks = (roomId: string): DrawWords => {
  const contributed = useRoomFacet(textLinksFacet, roomId)
  return useMemo(() => text => linkWords(text, contributed), [contributed])
}
