import {renderToStaticMarkup} from 'react-dom/server'
import {expect, it} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Quote} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {QuoteButton} from './replies'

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
