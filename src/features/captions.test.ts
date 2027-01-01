import {expect, it, onTestFinished, vi} from 'vitest'
import {actionsFacet, type MessageAction} from '@/app/extensionPoints'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {captionsFeature} from './captions'

it('takes the text off a file only after asking', async () => {
  const setCaption = vi.fn(async () => {})
  const chat = standIn({changes: {setCaption}})
  const message = {caption: 'by the lake'} as Message
  const action = resolveFacetRuntimeSync([captionsFeature]).read(actionsFacet).find((each): each is MessageAction => each.id === 'remove-caption')!
  onTestFinished(() => void vi.unstubAllGlobals())
  for (const answer of [false, true]) {
    const confirm = vi.fn(() => answer)
    vi.stubGlobal('confirm', confirm)
    await action.run({message, chat} as Parameters<typeof action.run>[0])
    expect(confirm).toHaveBeenCalledExactlyOnceWith('Remove this text for everyone?')
    expect(setCaption.mock.calls).toEqual(answer ? [[message, null]] : [])
  }
})
