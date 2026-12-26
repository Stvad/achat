import {createElement, Fragment, useMemo, useState, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import type {Mention} from '@/chat/api'
import './text.css'

/** A stretch of a text that leads somewhere. */
export interface Found {
  start: number
  end: number
  url: URL
}
/** Finds what becomes a link in words that aren't code or part of a link. In order, and not overlapping. */
export type FindLinks = (text: string) => readonly Found[]
const NONE: FindLinks = () => []

/** The part of a link that is in one piece of text. Formatting can cut a link into several. */
interface Part extends Found {
  words: string
  isLast: boolean
}

interface Look {
  me: string
  links: ReadonlyMap<Node, readonly Part[]>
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
const Link = ({url, words, isLast = true, children}: {url: URL; words: string; isLast?: boolean; children: ReactNode}) =>
  <><a href={url.href} title={url.href} target="_blank" rel="noreferrer noopener">{children}</a>{isLast && misleads(words, url) && ` (${url.hostname})`}</>

const LINE = new Set(['blockquote', 'br', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'li', 'ol', 'p', 'pre', 'table', 'td', 'th', 'tr', 'ul'])
/** Stands for code or a link beside words. It's no letter, so nothing before it counts as the start of a line. */
const SOMETHING = '\uFFFC'

/** The texts that a reader sees as one, whatever formatting is in them, each with the nodes it comes from. */
const linesOf = (body: Node) => {
  const lines: {text: string; nodes: {node: Node; start: number}[]}[] = [{text: '', nodes: []}]
  const add = (node: Node, depth: number) => {
    const line = lines.at(-1)!
    if (node.nodeType === Node.TEXT_NODE) {
      line.nodes.push({node, start: line.text.length})
      line.text += node.textContent ?? ''
    }
    if (!(node instanceof Element)) return
    const inside = () => node.childNodes.forEach(child => add(child, depth + 1))
    if (['a', 'code'].includes(node.localName) || depth > DEEPEST) line.text += SOMETHING
    else if (!LINE.has(node.localName)) inside()
    else {
      lines.push({text: '', nodes: []})
      if (node.localName !== 'pre') inside()
      lines.push({text: '', nodes: []})
    }
  }
  body.childNodes.forEach(node => add(node, 1))
  return lines
}

const linksIn = (body: Node, find: FindLinks): Look['links'] => {
  const parts = new Map<Node, Part[]>()
  for (const {text, nodes} of linesOf(body)) {
    if (!nodes.length) continue
    // A link over code or another link would have words here that aren't the ones the reader sees.
    const found = find(text).filter(({start, end}) => !text.slice(start, end).includes(SOMETHING))
    for (const {node, start} of nodes) {
      const end = start + (node.textContent ?? '').length
      parts.set(node, found.filter(link => link.start < end && link.end > start).map(link => ({
        url: link.url, words: text.slice(link.start, link.end), isLast: link.end <= end,
        start: Math.max(link.start, start) - start, end: Math.min(link.end, end) - start,
      })))
    }
  }
  return parts
}

const drawText = (text: string, parts: readonly Part[]): ReactNode => {
  if (!parts.length) return text
  const drawn = parts.flatMap(({start, end, ...link}, i) => [text.slice(parts[i - 1]?.end ?? 0, start), <Link key={start} {...link}>{text.slice(start, end)}</Link>])
  return [...drawn, text.slice(parts.at(-1)!.end)]
}

const drawAll = (parent: Node, look: Look, depth: number): ReactNode[] => [...parent.childNodes].map((node, i) => <Fragment key={i}>{draw(node, look, depth + 1)}</Fragment>)

const draw = (node: Node, look: Look, depth: number): ReactNode => {
  if (node.nodeType === Node.TEXT_NODE) return drawText(node.textContent ?? '', look.links.get(node) ?? [])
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
export const Formatted = ({html, find = NONE}: {html: string; find?: FindLinks}) => {
  const {people: {me}} = useChat()
  return useMemo(() => {
    const body = parse(html)
    return drawAll(body, {me, links: linksIn(body, find)}, 0)
  }, [html, me, find])
}

/** The same for text without any. */
export const Plain = ({text, find}: {text: string; find: FindLinks}) =>
  useMemo(() => drawText(text, find(text).map(link => ({...link, words: text.slice(link.start, link.end), isLast: true}))), [text, find])

/** Who a message's text mentions, by the words that stand for them, so editing it can keep that. */
export const mentionsOf = (html: string): Mention[] =>
  [...parse(html).querySelectorAll('a:not([data-bare-user-id])')].flatMap(link => {
    const userId = mentionedUser(link.getAttribute('href') ?? '')
    return userId && link.textContent ? {userId, text: link.textContent} : []
  })
