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
    note()
  }
  /** As a click on a link. */
  const open = (href: string) => {
    note()
    if (href === location.hash) return
    entries = [...entries.slice(0, at + 1), {href, state: null}]
    at++
    show()
    tell()
    note()
  }
  const back = () => {
    note()
    if (at === 0) return
    at--
    show()
    tell()
    note()
  }
  const all = () => {
    note()
    return entries.slice(0, at + 1).map(({href}) => href)
  }
  vi.spyOn(history, 'back').mockImplementation(back)
  return {start, open, back, all}
}
