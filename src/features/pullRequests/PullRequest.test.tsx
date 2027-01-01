import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageRenderersFacet, pickRenderer} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '..'
import {APPROVAL_PAGE} from './pullCard'

it('has its title, description and state in the conversation, and a button that leads to the page for merging and says where that is, and none once it’s merged', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = 'https://github.com/Stvad/achat/pull/7'
  const runtime = resolveFacetRuntimeSync(features)
  const show = async (end: string) => {
    const html = `<p>The pull request is ready for review. It says:</p><blockquote><p>Show the weekday</p><ul><li>in threads, too</li></ul></blockquote><p>1 file, +31 −4 lines.<br>Its description says more than this:<br><a href="${page}">${page}</a></p><p>${end}</p>`
    const message = {roomId: '!r', kind: 'm.text', senderName: 'Claude', trustIssue: null, content: {html}} as unknown as Message
    const {Component} = pickRenderer(runtime.read(messageRenderersFacet), message)!
    const shown = document.createElement('div')
    const root = createRoot(shown)
    await act(async () => root.render(<AppProvider chat={standIn({})} runtime={resolveFacetRuntimeSync([])}><Component message={message} /></AppProvider>))
    const links = [...shown.querySelectorAll('.pull-request-links a')].map(link => [link.textContent, link.getAttribute('href')])
    const words = ['.pull-request-state', 'h3', 'blockquote li'].map(part => shown.querySelector(part)?.textContent)
    await act(async () => root.unmount())
    return {links, words}
  }
  const merge = `${APPROVAL_PAGE}7`
  const github = ['See it on GitHub', page]
  const ready = await show(`The checks passed. It needs the owner’s approval, because it didn’t start with a request here. The owner merges it with their fingerprint: <a href="${merge}">${merge}</a>`)
  expect(ready.words).toEqual(['Ready for review #7', 'Show the weekday', 'in threads, too'])
  expect(ready.links).toEqual([[`Approve and merge on ${new URL(APPROVAL_PAGE).host}`, merge], github])
  const merged = await show('It’s merged.')
  expect([merged.words[0], merged.links]).toEqual(['Merged #7', [github]])
  vi.unstubAllGlobals()
})
