import {vi} from 'vitest'

interface Entry { href: string; state: unknown }

/** The browser's history, which happy-dom doesn't go back in. It begins with an empty page. */
export const createAddresses = () => {
  let entries: Entry[] = []
  let at = 0
  const tell = () => {
    dispatchEvent(new PopStateEvent('popstate'))
    dispatchEvent(new HashChangeEvent('hashchange'))
  }
  const show = () => history.replaceState(entries[at].state, '', entries[at].href)
  /** The page changes its own entry. */
  const note = () => { entries[at] = {href: location.hash, state: history.state} }
  const start = (href: string) => {
    entries = [{href, state: {}}]
    at = 0
    show()
    tell()
  }
  /** As a click on a link. With `isEarly` the browser hasn't told of it yet. */
  const open = (href: string, isEarly = false) => {
    note()
    if (href === location.hash) return
    entries = [...entries.slice(0, at + 1), {href, state: null}]
    at++
    show()
    if (!isEarly) tell()
  }
  const back = () => {
    note()
    if (at === 0) return
    at--
    show()
    tell()
  }
  const all = () => {
    note()
    return entries.slice(0, at + 1).map(({href}) => href)
  }
  /** Whether what the entry before this one shows came back by itself. */
  const isBackUnder = () => (entries[at - 1]?.state as {cameBack?: boolean} | undefined)?.cameBack === true
  vi.spyOn(history, 'back').mockImplementation(back)
  // happy-dom would keep the state of the entry before. A browser tells of it a moment later.
  vi.spyOn(location, 'hash', 'set').mockImplementation(href => {
    const before = location.hash
    open(href, true)
    if (location.hash !== before) queueMicrotask(tell)
  })
  vi.spyOn(history, 'pushState').mockImplementation((state, _, href) => {
    note()
    entries = [...entries.slice(0, at + 1), {href: String(href), state}]
    at++
    show()
  })
  return {start, open, back, all, isBackUnder}
}
