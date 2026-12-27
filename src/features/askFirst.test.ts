import {expect, it, vi} from 'vitest'
import {actionsFacet, type MessageAction, type Place} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {features} from '.'

// Every way to an action runs the same function, so what can't be undone has to ask in there.

const all = resolveFacetRuntimeSync(features).read(actionsFacet).filter((action): action is MessageAction => action.about === 'message' && !!action.destructive)

it.each(all.map(({id, run}) => ({id, run})))('$id asks first, and does nothing after a No', async ({run}) => {
  const did = vi.fn(async () => {})
  const chat = {changes: {setCaption: did, delete: did}, outbox: {drop: did}} as unknown as ChatApi
  const at = {message: {status: 'failed'} as Message, chat} as Place<'message'>
  for (const [answer, times] of [[false, 0], [true, 1]] as const) {
    const ask = vi.fn(() => answer)
    vi.stubGlobal('confirm', ask)
    await run(at)
    expect(ask).toHaveBeenCalledOnce()
    expect(did).toHaveBeenCalledTimes(times)
  }
  vi.unstubAllGlobals()
})

it('stops at once what’s still on its way, or it could be sent before anyone has answered', async () => {
  const drop = vi.fn(async () => {})
  vi.stubGlobal('confirm', () => { throw new Error('asked') })
  for (const status of ['sending', 'waiting']) await all.find(({id}) => id === 'drop')!.run({message: {status} as Message, chat: {outbox: {drop}} as unknown as ChatApi} as Place<'message'>)
  expect(drop).toHaveBeenCalledTimes(2)
  vi.unstubAllGlobals()
})
