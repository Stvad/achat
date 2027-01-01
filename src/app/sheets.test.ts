import {expect, it, onTestFinished, vi} from 'vitest'
import {provideLeftBeside, roomHref, threadHref} from './route'
import {createSheets} from './sheets'

it('closes only the sheet that says it has closed, not the one that has taken its place', () => {
  const sheets = createSheets()
  const listener = vi.fn()
  sheets.subscribe(listener)
  const sheet = (label: string) => ({label, Component: () => null})
  const [first, second] = [sheets.openerFor(null), sheets.openerFor(null)]
  first(sheet('First'))
  const {nth} = sheets.shown()!
  second(sheet('Second'))
  sheets.closed(nth) // the browser says so only a moment later
  expect(sheets.shown()?.label).toBe('Second')
  sheets.closed(sheets.shown()!.nth)
  expect(sheets.shown()).toBeNull()
  expect(listener).toHaveBeenCalledTimes(3)
})

it('keeps what an action shows at once in the conversation it goes to, also if something comes back beside that', () => {
  onTestFinished(provideLeftBeside(() => threadHref('!r:x', '$t')))
  const sheets = createSheets()
  history.pushState(null, '', roomHref('!r:x'))
  sheets.openerFor(null)({label: 'First', Component: () => null})
  dispatchEvent(new HashChangeEvent('hashchange'))
  expect(location.hash).toBe(threadHref('!r:x', '$t'))
  sheets.movedTo(location.hash)
  expect(sheets.shown()?.label).toBe('First')
})
