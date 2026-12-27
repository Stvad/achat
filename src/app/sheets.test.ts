import {expect, it, vi} from 'vitest'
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
