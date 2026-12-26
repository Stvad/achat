import {createElement, Fragment, useMemo, useState, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import type {Mention} from '@/chat/api'
import './text.css'

// Senders write this HTML. It's read as data and rebuilt from the elements below, never inserted:
// what isn't listed here loses its tag and keeps its words, and only the attributes named in
// `draw` are looked at.
const SAME = new Set([
  'b', 'strong', 'i', 'em', 'u', 'del', 's', 'sub', 'sup', 'code', 'pre', 'blockquote', 'p', 'ul', 'li',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'thead', 'tbody', 'tr', 'th', 'td',
])
const DROPPED = 'script, style, template, textarea, mx-reply, title, noscript, iframe, object, svg, math'
const DEEPEST = 40

/** Leaves in the document only words that will be shown, so that its text is what the reader sees. */
const parse = (html: string) => {
  const {body} = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll(DROPPED).forEach(element => element.remove())
  // Pictures in the text are custom emoji, which would have to be loaded. Their names will do.
  body.querySelectorAll('img').forEach(image => image.replaceWith(image.getAttribute('alt') || image.getAttribute('title') || ''))
  return body
}

const safeLink = (href: string): URL | null => {
  try {
    const url = new URL(href)
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url : null
  } catch {
    return null
  }
}

/** The person a link stands for, in either of the two ways Matrix writes that. */
export const mentionedUser = (href: string): string | null => {
  try {
    const [, id] = /^https:\/\/matrix\.to\/#\/([^/?]+)/.exec(href) ?? []
    const [, name] = /^matrix:u\/([^/?]+)/.exec(href) ?? []
    const user = id ? decodeURIComponent(id) : name ? `@${decodeURIComponent(name)}` : ''
    return user.startsWith('@') ? user : null
  } catch {
    return null
  }
}

const Spoiler = ({children}: {children: ReactNode}) => {
  const [shown, setShown] = useState(false)
  return shown ? <span className="spoiler">{children}</span> : <button className="spoiler" aria-label="Show what’s hidden" onClick={() => setShown(true)}><span aria-hidden="true">{children}</span></button>
}

const INVISIBLE = /[\u00AD\u200B\u200C\u2060-\u2064\uFEFF]/g
const REORDERING = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/
const ADDRESS = /[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu

/** Whether the words name an address that isn't the one they lead to. */
const misleads = (words: string, {protocol, hostname}: URL) => {
  if (protocol === 'mailto:') return false
  const named = words.replace(INVISIBLE, '').toLowerCase().match(ADDRESS) ?? []
  // The address itself may contain others, for example of a file.
  return REORDERING.test(words) || (named.length > 0 && named[0] !== hostname)
}

const drawAll = (parent: Node, me: string, depth: number): ReactNode[] => [...parent.childNodes].map((node, i) => <Fragment key={i}>{draw(node, me, depth + 1)}</Fragment>)

const draw = (node: Node, me: string, depth: number): ReactNode => {
  if (node.nodeType === Node.TEXT_NODE || depth > DEEPEST) return node.textContent
  if (!(node instanceof Element)) return null
  const tag = node.localName
  const children = () => drawAll(node, me, depth)
  if (SAME.has(tag)) return createElement(tag, null, ...children())
  switch (tag) {
    case 'br': return <br />
    case 'hr': return <hr />
    case 'div': return <div>{children()}</div>
    case 'ol': return <ol start={Number(node.getAttribute('start')) || undefined}>{children()}</ol>
    case 'table': return <div className="wide"><table>{children()}</table></div>
    case 'span':
      if (node.hasAttribute('data-mx-spoiler')) return <Spoiler>{children()}</Spoiler>
      return node.hasAttribute('data-plain-body') ? <span className="as-typed">{children()}</span> : children()
    case 'a': {
      const href = node.getAttribute('href') ?? ''
      const user = mentionedUser(href)
      if (user) return <span className={user === me ? 'mention me' : 'mention'} title={user}>{node.textContent || user}</span>
      const url = safeLink(href)
      if (!url) return children()
      return <><a href={url.href} title={url.href} target="_blank" rel="noreferrer noopener">{children()}</a>{/* Says where it really goes. */ misleads(node.textContent, url) && ` (${url.hostname})`}</>
    }
    default: return children()
  }
}

/** Text with formatting, from HTML that a sender wrote. */
export const Formatted = ({html}: {html: string}) => {
  const {people: {me}} = useChat()
  return useMemo(() => drawAll(parse(html), me, 0), [html, me])
}

/** Who a message's text mentions, by the words that stand for them, so editing it can keep that. */
export const mentionsOf = (html: string): Mention[] =>
  [...parse(html).querySelectorAll('a')].flatMap(link => {
    const userId = mentionedUser(link.getAttribute('href') ?? '')
    return userId && link.textContent ? {userId, text: link.textContent} : []
  })
