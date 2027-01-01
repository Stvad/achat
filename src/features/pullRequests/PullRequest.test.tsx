import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {APPROVAL_PAGE} from './pullCard'
import {PullRequest} from './PullRequest'

it('has a button that leads to the page for merging and says where that is, and none once it’s merged', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = 'https://github.com/Stvad/achat/pull/7'
  const linksOf = async (end: string) => {
    const html = `<p>The pull request is ready for review. It says:</p><blockquote><p>Show the weekday</p></blockquote><p>1 file, +31 −4 lines.<br>Its description says more than this:<br><a href="${page}">${page}</a></p><p>${end}</p>`
    const message = {roomId: '!r', kind: 'm.text', senderName: 'Claude', trustIssue: null, content: {html}} as unknown as Message
    const shown = document.createElement('div')
    const root = createRoot(shown)
    await act(async () => root.render(<AppProvider chat={standIn({})} runtime={resolveFacetRuntimeSync([])}><PullRequest message={message} /></AppProvider>))
    const links = [...shown.querySelectorAll('.pull-request-links a')].map(link => [link.textContent, link.getAttribute('href')])
    await act(async () => root.unmount())
    return links
  }
  const merge = `${APPROVAL_PAGE}7`
  const github = ['See it on GitHub', page]
  expect(await linksOf(`The checks passed. It needs the owner’s approval, because it didn’t start with a request here. The owner merges it with their fingerprint: <a href="${merge}">${merge}</a>`))
    .toEqual([[`Approve and merge on ${new URL(APPROVAL_PAGE).host}`, merge], github])
  expect(await linksOf('It’s merged.')).toEqual([github])
  vi.unstubAllGlobals()
})
