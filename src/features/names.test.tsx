import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {useNames} from './names'

it('keeps the names it knows when a later look fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const inRoom = vi.fn().mockResolvedValueOnce([{id: '@a', name: 'Ada', me: false}]).mockRejectedValue(new Error('offline'))
  const chat = standIn({people: {inRoom}})
  const page = document.createElement('div')
  const root = createRoot(page)
  const Typing = ({wanted}: {wanted: boolean}) => useNames('!r', {wanted})(['@a'])
  for (const [wanted, shown] of [[false, '@a'], [true, 'Ada'], [false, 'Ada'], [true, 'Ada']] as const) {
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Typing wanted={wanted} /></AppProvider>))
    expect(page.textContent).toBe(shown)
  }
  expect(inRoom).toHaveBeenCalledTimes(2)
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})
