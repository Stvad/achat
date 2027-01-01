import {expect, it} from 'vitest'
import {messageHref, readRoute, roomHref, threadHref} from '../route'
import {expectFocus, focusAt, takeFocus} from './focus'

it('keeps the focus for where it was meant, and forgets it anywhere else', () => {
  const [there, elsewhere] = [threadHref('!a:x', '$t'), roomHref('!b:x')]
  const isTakenAt = (...hrefs: string[]) => hrefs.map(href => {
    location.hash = href
    return takeFocus()
  })
  const lead = () => focusAt(readRoute(there), readRoute('#/'))
  lead()
  expect(isTakenAt(there, there)).toEqual([true, false])
  lead()
  expect(isTakenAt(elsewhere, there), 'where nobody could write there').toEqual([false, false])
  lead()
  expect(isTakenAt(roomHref('!a:x'))).toEqual([false])
  focusAt(readRoute(messageHref('!b:x', '$m')), readRoute('#/'))
  expect(isTakenAt(threadHref('!b:x', '$t')), 'a message, such as one found with ⌘K, leads on to the thread that it’s in').toEqual([true])
  expectFocus()
  expect(isTakenAt(elsewhere), 'keys can lead anywhere').toEqual([true])
})
