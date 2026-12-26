import {createElement, Fragment, useMemo, useState, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import type {Mention} from '@/chat/api'
import './text.css'

/** How to show words that aren't code or part of a link. */
export type DrawWords = (text: string) => ReactNode
const asTheyAre: DrawWords = text => text

interface Look {
  me: string
  words: DrawWords
}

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

export const safeLink = (href: string): URL | null => {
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

const REORDERING = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/

/** Whether a word is an address on this host. Anything that looks like an address and isn't plainly this one is not. */
const leadsTo = (word: string, hostname: string) => {
  try {
    const {hostname: named, username} = new URL(/^https?:\/\//i.test(word) ? word : `https://${word}`)
    // Letters of other alphabets can look like the usual ones. The address in its technical form can't.
    return named === hostname && !username && !/(^|\.)xn--/.test(hostname)
  } catch {
    return false
  }
}

/** Whether the words name an address that isn't the one they lead to. */
const misleads = (words: string, {protocol, hostname}: URL) => {
  if (protocol === 'mailto:') return false
  // Look-alikes of letters and dots become the usual ones, and what can't be seen goes.
  const seen = words.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '')
  const addresses = seen.split(/\s+/).filter(word => /[\p{L}\p{N}][.\u3002]\p{L}/u.test(word))
  return REORDERING.test(words) || addresses.some(address => !leadsTo(address, hostname))
}

/** `words` are what the reader sees of it. If they name another address, it says where it really goes. */
export const Link = ({url, words, children}: {url: URL; words: string; children: ReactNode}) =>
  <><a href={url.href} title={url.href} target="_blank" rel="noreferrer noopener">{children}</a>{misleads(words, url) && ` (${url.hostname})`}</>

const drawAll = (parent: Node, look: Look, depth: number): ReactNode[] => [...parent.childNodes].map((node, i) => <Fragment key={i}>{draw(node, look, depth + 1)}</Fragment>)

const draw = (node: Node, look: Look, depth: number): ReactNode => {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? ''
    return node.parentElement?.closest('a, code, pre') ? text : look.words(text)
  }
  if (depth > DEEPEST) return node.textContent
  if (!(node instanceof Element)) return null
  const tag = node.localName
  const children = () => drawAll(node, look, depth)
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
      if (user) return <span className={user === look.me ? 'mention me' : 'mention'} title={user}>{node.textContent || user}</span>
      const url = safeLink(href)
      if (!url) return children()
      return <Link url={url} words={node.textContent}>{children()}</Link>
    }
    default: return children()
  }
}

/** Text with formatting, from HTML that a sender wrote. */
export const Formatted = ({html, words = asTheyAre}: {html: string; words?: DrawWords}) => {
  const {people: {me}} = useChat()
  return useMemo(() => drawAll(parse(html), {me, words}, 0), [html, me, words])
}

/** Who a message's text mentions, by the words that stand for them, so editing it can keep that. */
export const mentionsOf = (html: string): Mention[] =>
  [...parse(html).querySelectorAll('a:not([data-bare-user-id])')].flatMap(link => {
    const userId = mentionedUser(link.getAttribute('href') ?? '')
    return userId && link.textContent ? {userId, text: link.textContent} : []
  })
