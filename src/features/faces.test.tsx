import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {MessageList} from '@/app/MessageList'
import {personHref, roomHref, threadHref} from '@/app/route'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {facesFeature} from './faces'
import {groupingFeature} from './grouping'

const ROOM = '!lake:x'
const PICTURE = 'mxc://x/mika'
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private readonly tell: (entries: object[]) => void) {}
    observe() { this.tell([{isIntersecting: true}]) }
    disconnect() {}
  })
})
afterEach(() => {
  location.hash = ''
  vi.unstubAllGlobals()
})

/** The faces, in order, and where they and the names above the messages lead. */
const show = async (senders: string[], personId: string | null = null) => {
  const messages = senders.map((name, i) => ({
    id: `${i}`, eventId: `$${i}`, roomId: ROOM, senderId: `@${name.slice(0, 4).toLowerCase()}:x`, senderName: name, senderPicture: name === 'Mika Lund' ? PICTURE : null, mine: name === 'Me', sentAt: i, body: 'x', status: 'sent',
  }) as Message)
  const chat = standIn({room: () => ({personId}), happenings: () => [], identities: {others: () => null}, pictures: {url: async picture => `blob:${picture}`}})
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([facesFeature, groupingFeature])}><MessageList roomId={ROOM} messages={messages} rest={[]} unreadFrom={null} /></AppProvider>))
  const faces = [...page.querySelectorAll('.face')].map(face => face.querySelector('img')?.getAttribute('src') ?? face.textContent)
  const leadTo = [...page.querySelectorAll('.face, a.sender')].map(link => link.getAttribute('href'))
  await act(async () => root.unmount())
  return {faces, leadTo: [...new Set(leadTo)]}
}

it('show who wrote, once for each group of messages, and never oneself', async () => {
  expect((await show(['Mika Lund', 'Mika Lund', 'Jonas Feld', 'Me', 'Jonas Feld'])).faces).toEqual([`blob:${PICTURE}`, 'JF', 'JF'])
})

it('aren’t there between two people', async () => {
  expect((await show(['Mika Lund', 'Me'], '@mika:x')).faces).toEqual([])
})

it('lead to that person, as the name does, over the room or the thread that’s open', async () => {
  location.hash = roomHref(ROOM)
  expect((await show(['Mika Lund', 'Jonas Feld'])).leadTo).toEqual(['@mika:x', '@jona:x'].map(id => personHref(ROOM, id, null)))
  location.hash = threadHref(ROOM, '$t')
  expect((await show(['Mika Lund', 'Jonas Feld'])).leadTo).toEqual(['@mika:x', '@jona:x'].map(id => personHref(ROOM, id, '$t')))
})
