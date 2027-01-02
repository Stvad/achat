import {readFileSync} from 'node:fs'

/** The rules of public/_headers: for which addresses, which headers each adds, and which it takes away first (`! Name`). */
const rulesIn = text => text.split('\n').reduce((rules, line) => {
  if (/^\s*(#|$)/.test(line)) return rules
  if (!/^\s/.test(line)) return [...rules, {path: new RegExp(`^${line.trim().split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`), without: [], headers: []}]
  const [, removed] = /^\s+!\s*(\S+)/.exec(line) ?? []
  const rule = rules.at(-1)
  if (removed) rule.without.push(removed.toLowerCase())
  else {
    const [name, value] = line.trim().split(/:\s*(.*)/)
    rule.headers.push([name.toLowerCase(), value])
  }
  return rules
}, [])

/** What Cloudflare serves a file with: all rules that fit add up. `pnpm test:push` compares this with what really comes. */
export const headersFor = (path, text = readFileSync('public/_headers', 'utf8')) => {
  const all = new Map()
  for (const {without, headers} of rulesIn(text).filter(rule => rule.path.test(path))) {
    for (const name of without) all.delete(name)
    for (const [name, value] of headers) all.set(name, all.has(name) ? `${all.get(name)}, ${value}` : value)
  }
  return Object.fromEntries(all)
}
