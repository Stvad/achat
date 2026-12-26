import {useMemo, useSyncExternalStore, type ReactNode} from 'react'
import {useChat, useFacet} from '@/app/context'
import {textLinksFacet, type TextLinks} from '@/app/extensionPoints'
import type {DrawWords} from './Formatted'

type Links = Pick<TextLinks, 'pattern'> & {address: string}

/** Cuts text at what `links` match. The first that finds something in a stretch of text has it. */
export const linkWords = (text: string, [links, ...others]: readonly Links[]): ReactNode => {
  if (!links) return text
  const parts: ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(links.pattern)) {
    const href = links.address + encodeURIComponent(match[1])
    parts.push(linkWords(text.slice(end, match.index), others),
      <a key={match.index} href={href} title={href} target="_blank" rel="noreferrer noopener">{match[0]}</a>)
    end = match.index + match[0].length
  }
  return end ? [...parts, linkWords(text.slice(end), others)] : linkWords(text, others)
}

export const useTextLinks = (roomId: string): DrawWords => {
  const chat = useChat()
  const contributed = useFacet(textLinksFacet)
  // As one string, so that a message is drawn again only when an address changes.
  const addresses = useSyncExternalStore(chat.subscribe, () => JSON.stringify(contributed.map(({address}) => address(roomId, chat))))
  return useMemo(() => {
    const known = JSON.parse(addresses) as (string | null)[]
    const links = contributed.flatMap(({pattern}, i) => (known[i] === null ? [] : [{pattern, address: known[i]}]))
    return text => linkWords(text, links)
  }, [contributed, addresses])
}
