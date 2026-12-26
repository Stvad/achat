import type {Message} from './api'
import {toHtml} from './markdown'

const SAME: Partial<Record<string, string>> = {b: 'strong', i: 'em', s: 'del'}
/** Says nothing about how the text looks, or can't be told from what the engine adds. */
const IGNORED = new Set(['p', 'br', 'div', 'span'])

const shapeOf = (html: string): string[] =>
  [...new DOMParser().parseFromString(html, 'text/html').body.querySelectorAll('*')].flatMap(element => {
    const tag = element.localName
    if (element.hasAttribute('data-mx-spoiler')) return ['spoiler']
    if (tag === 'a') {
      const href = element.getAttribute('href') ?? ''
      // Mentions are kept by themselves, and an address written out becomes a link again.
      const kept = /^(https:\/\/matrix\.to\/|matrix:)/.test(href) || href.replace(/^mailto:/, '').replace(/\/$/, '') === element.textContent.replace(/\/$/, '')
      return kept ? [] : [`link ${href}`]
    }
    return IGNORED.has(tag) ? [] : [SAME[tag] ?? tag]
  })

/** Whether editing a message here would drop formatting, because its plain text doesn't say it all.
 *  Another app's hidden words, for example, would be there for everyone to read. */
export const losesFormatting = ({body, caption, content: {html}}: Message): boolean =>
  typeof html === 'string' && shapeOf(html).join() !== shapeOf(toHtml(caption ?? body) ?? '').join()
