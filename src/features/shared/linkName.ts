/** How much of an address stands after the site. */
const MOST = 40

/** The site alone, or with `isOpen` a little of what follows. */
export const linkName = (href: string, isOpen: boolean): string => {
  const {host, pathname, search, hash} = new URL(href)
  const site = host.replace(/^www\./, '')
  const rest = (pathname + search + hash).replace(/^\/$/, '')
  if (!isOpen) return site
  return site + (rest.length > MOST ? `${rest.slice(0, MOST - 1)}…` : rest)
}
