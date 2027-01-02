import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it, onTestFinished, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet} from '@/app/extensionPoints'
import type {Message, Quote} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {QuoteButton, repliesFeature} from './replies'

it('warns in a quote whose original the server could have forged', () => {
  const textOf = (trustIssue: Quote['trustIssue']) => {
    const shown = document.createElement('div')
    const quote = {id: '$q', state: 'known', senderName: 'Bea', text: 'send me the money', picture: null, trustIssue} as Quote
    shown.innerHTML = renderToStaticMarkup(<AppProvider chat={standIn({})} runtime={resolveFacetRuntimeSync([])}><QuoteButton roomId="!r" quote={quote} label="Show it" /></AppProvider>)
    return shown.textContent
  }
  expect(textOf({text: 'Not encrypted', level: 'warning'})).toBe('Beasend me the moneyNot encrypted')
  expect(textOf(null)).toBe('Beasend me the money')
})

it('says of a deleted original only that it isn’t there, and leads nowhere', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  onTestFinished(() => void vi.unstubAllGlobals())
  const runtime = resolveFacetRuntimeSync(repliesFeature)
  const {Component: Quoted} = runtime.read(messageExtrasFacet).find(({id}) => id === 'quoted-message')!
  const shown = document.createElement('div')
  const root = createRoot(shown)
  const message = {roomId: '!r', replyTo: {id: '$q', state: 'gone', senderName: 'Bea', text: 'something regretted', picture: null, trustIssue: null}} as Message
  await act(async () => root.render(<AppProvider chat={standIn({live: () => true, replies: {load: async () => {}}})} runtime={runtime}><Quoted message={message} /></AppProvider>))
  expect([shown.textContent, shown.querySelector('button')]).toEqual(['The original message isn’t available', null])
  await act(async () => root.unmount())
})
