import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {settingsFacet} from '@/app/extensionPoints'
import type {UploadNote} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {uploadNotesFeature} from './uploadNotes'

let page: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  page.remove()
  vi.unstubAllGlobals()
})

it('lists the last uploads in Settings: how large, how they ended, and what the server said', async () => {
  const note = (over: Partial<UploadNote>): UploadNote => ({at: 0, agent: 'x', size: 46e6, readyMs: null, storedMs: null, tries: 1, last: [{sent: 46e6, sendMs: 2000, answerMs: 500, status: 200}], end: 'sent', ...over})
  const notes = [note({}), note({end: 'cancelled', last: [{sent: 1e6, sendMs: 1000, answerMs: null, status: null}]}), note({size: 2e6, tries: 2, end: null, last: [{sent: 2e6, sendMs: 1000, answerMs: 100, status: 413}]})]
  const runtime = resolveFacetRuntimeSync(uploadNotesFeature)
  const [{Component}] = runtime.read(settingsFacet)
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={standIn({uploads: {notes: () => notes}})} runtime={runtime}><Component /></AppProvider>))
  const list = [...page.querySelectorAll('details')].find(({textContent}) => textContent.includes('Last uploads'))!
  await act(async () => {
    list.open = true
    list.dispatchEvent(new Event('toggle'))
  })
  for (const words of ['46.0 MB, sent after 1 try', '46.0 MB, cancelled after 1 try', '2.0 MB, not sent after 2 tries', 'answer 413 after 0.1 s', 'no answer']) expect(list.textContent).toContain(words)
  await act(async () => root.unmount())
})
