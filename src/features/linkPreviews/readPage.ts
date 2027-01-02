// What a web page says of itself. Runs in the worker that fetched it, which has no parser for HTML, and needs none for this.

export interface PageWords {
  title: string
  description: string
  /** Its address. */
  picture: string | null
}

/** The usual ones in titles. Any other stays as it's written. */
const NAMED: Partial<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', times: '×', euro: '€', pound: '£', deg: '°',
}
export const decodeEntities = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
  if (name !== undefined) return NAMED[name] ?? whole
  const code = decimal === undefined ? parseInt(hex!, 16) : Number(decimal)
  return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : ''
})

/** What's in these is text, whatever it looks like. */
const RAW = new Set(['script', 'style', 'template', 'textarea', 'noscript', 'iframe', 'svg'])
const NAME = /[a-z][a-z\d]*/iy
const ATTRIBUTE = /[\s/]*([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y

const attributesAt = (html: string, at: number): {attributes: Map<string, string>; end: number} => {
  const attributes = new Map<string, string>()
  ATTRIBUTE.lastIndex = at
  let end = at
  for (let found = ATTRIBUTE.exec(html); found; found = ATTRIBUTE.exec(html)) {
    const [, name, double, single, bare] = found
    end = ATTRIBUTE.lastIndex
    if (!attributes.has(name.toLowerCase())) attributes.set(name.toLowerCase(), double ?? single ?? bare ?? '')
  }
  return {attributes, end}
}

const METAS = {
  title: ['og:title', 'twitter:title'],
  description: ['og:description', 'twitter:description', 'description'],
  picture: ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'],
} as const

/** Each `meta` by its name, and the title. The first of each counts. */
const headOf = (html: string): {metas: ReadonlyMap<string, string>; title: string} => {
  const metas = new Map<string, string>()
  let title: string | null = null
  for (let at = html.indexOf('<'); at >= 0; at = html.indexOf('<', at)) {
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4)
      if (end < 0) break
      at = end + 3
      continue
    }
    NAME.lastIndex = ++at
    const [name] = NAME.exec(html) ?? []
    if (name === undefined) continue
    const tag = name.toLowerCase()
    const isRaw = RAW.has(tag)
    if (!isRaw && tag !== 'meta' && tag !== 'title') continue
    const {attributes, end} = attributesAt(html, at + name.length)
    at = end
    if (tag === 'meta') {
      const key = (attributes.get('property') ?? attributes.get('name') ?? '').toLowerCase()
      const content = decodeEntities(attributes.get('content') ?? '').trim()
      if (key && content && !metas.has(key)) metas.set(key, content)
      continue
    }
    const close = new RegExp(`</${tag}`, 'gi')
    close.lastIndex = at
    const until = close.exec(html)?.index ?? -1
    if (until < 0) break
    if (tag === 'title') title ??= decodeEntities(html.slice(html.indexOf('>', at) + 1, until)).trim()
    at = until + 1
  }
  return {metas, title: title ?? ''}
}

const resolved = (address: string, page: string): string | null => (URL.canParse(address, page) ? new URL(address, page).href : null)

/** `address` is where it came from in the end. */
export const readPage = (html: string, address: string): PageWords => {
  const {metas, title} = headOf(html)
  const first = (names: readonly string[]) => names.map(name => metas.get(name)).find(Boolean)
  const picture = first(METAS.picture)
  return {title: first(METAS.title) ?? title, description: first(METAS.description) ?? '', picture: picture === undefined ? null : resolved(picture, address)}
}

const DECLARED = /<meta\s[^>]{0,200}?charset\s*=\s*["']?\s*([\w-]{1,40})/i
/** The name of the letters that it's written in, from the answer itself, or else from its beginning. */
export const charsetOf = (contentType: string, beginning: string): string => {
  const [, named] = /charset\s*=\s*["']?([\w-]{1,40})/i.exec(contentType) ?? DECLARED.exec(beginning) ?? []
  return named ?? 'utf-8'
}
