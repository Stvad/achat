import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {transcriptionFeature} from '.'
import {forgetTranscriptions} from './useTranscription'

vi.mock('./parakeet', () => ({
  DOWNLOAD_MB: 405,
  whyNot: async () => null,
  downloaded: async () => 'all',
  openParakeet: async () => ({prepare: async () => true, transcribe: async () => 'What was said.', dispose: () => {}}),
  removeDecodedSound: async () => {},
}))
vi.mock('./transcripts', () => ({openTranscripts: () => ({get: async () => null, save: async () => {}})}))

/** As achat itself finds it. */
const {Component: Transcript} = resolveFacetRuntimeSync(transcriptionFeature).read(messageExtrasFacet).find(({id}) => id === 'transcript')!

afterEach(async () => {
  await forgetTranscriptions()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('gives the message under which “Add automatically” was pressed its text, though it’s from before the answer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private report: (entries: {isIntersecting: boolean}[]) => void) {}
    observe() { this.report([{isIntersecting: true}]) }
    disconnect() {}
  })
  const sentAt = Date.now() + 1000
  vi.useFakeTimers({now: sentAt + 5000, toFake: ['Date']})
  const addCaption = vi.fn(async () => true)
  const message = {id: 'voice', eventId: '$voice', roomId: '!r', mine: true, status: 'sent', caption: null, sentAt, attachment: {voice: {}}} as unknown as Message
  const page = document.createElement('div')
  const root = createRoot(page)
  const chat = standIn({media: async () => new Blob(['x']), changes: {addCaption}})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Transcript message={message} /></AppProvider>))
  const button = [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Add automatically')!
  expect(addCaption).not.toHaveBeenCalled()
  await act(async () => button.click())
  await vi.waitFor(() => expect(addCaption).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({eventId: '$voice'}), {body: 'What was said.'}))
  await act(async () => root.unmount())
})
