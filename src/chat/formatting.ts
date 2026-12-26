import {addressIn} from './address'
import type {Mention, Message} from './api'
import {toOutgoing} from '../../shared/markdown'

const SAME: Partial<Record<string, string>> = {b: 'strong', i: 'em', s: 'del'}
/** Says nothing about how the text looks, or can't be told from what the engine adds. Lists are seen by their items. */
const IGNORED = new Set(['p', 'br', 'div', 'span', 'ul', 'ol'])

const shapeOf = (html: string): string[] =>
  [...new DOMParser().parseFromString(html, 'text/html').body.querySelectorAll('*')].flatMap(element => {
    const tag = element.localName
    if (element.hasAttribute('data-mx-spoiler')) return ['spoiler']
    if (tag === 'a') {
      const href = element.getAttribute('href') ?? ''
      const words = element.textContent
      const address = addressIn(href)
      // An address written out becomes a link again.
      const isWrittenOut = element.hasAttribute('data-bare-user-id') || href.replace(/^mailto:/, '').replace(/\/$/, '') === words.replace(/\/$/, '')
        || (address?.kind === 'room' && address.address === words)
      return isWrittenOut ? [] : [`link ${address?.kind === 'person' ? address.id : href.replace(/^matrix:u\//, '@')}`]
    }
    return IGNORED.has(tag) ? [] : [SAME[tag] ?? tag]
  })

/** Whether editing a message here would drop formatting, because its plain text and `mentions` don't say it all.
 *  Another app's hidden words, for example, would be there for everyone to read. */
export const losesFormatting = ({body, caption, content: {html}}: Message, mentions: readonly Mention[] = []): boolean => {
  if (typeof html !== 'string') return false
  // More than there was is no loss: an older achat didn't format everything that this one does.
  const kept = shapeOf(toOutgoing({body: caption ?? body, mentions}).formatted ?? '')
  return shapeOf(html).some(kind => {
    const at = kept.indexOf(kind)
    if (at >= 0) kept.splice(at, 1)
    return at < 0
  })
}
