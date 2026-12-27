import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createWatch, takeBadEnding} from './watch'

let watch: ReturnType<typeof createWatch>
beforeEach(() => {
  localStorage.clear()
  watch = createWatch()
})
afterEach(() => {
  watch.dispose()
  vi.restoreAllMocks()
})
const show = (state: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}
const settle = () => new Promise(resolve => setTimeout(resolve))

it('knows of a page that ended while its extensions were on the screen, however long they had been fine', async () => {
  watch.begin('one')()
  await settle()
  expect([takeBadEnding(), takeBadEnding()]).toEqual([true, false])
})

it.each<[string, () => void]>([
  ['was put away', () => show('hidden')], ['was closed', () => dispatchEvent(new Event('pagehide'))], ['handed over', () => watch.dispose()],
])('takes it for fine when it %s', async (_, end) => {
  watch.begin('one')()
  await settle()
  end()
  expect(takeBadEnding()).toBe(false)
})

it('watches again when it’s back on the screen, and only if something ran', async () => {
  show('hidden')
  show('visible')
  expect(takeBadEnding()).toBe(false)
  watch.begin('one')()
  await settle()
  show('hidden')
  show('visible')
  expect(takeBadEnding()).toBe(true)
})
