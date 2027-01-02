import {expect, it, vi} from 'vitest'
import {answerForLinkPictures} from './linkPictures'

const download = (address: string, way = 'client/v1/media/download') => `https://one.example/_matrix/${way}/${address.slice('mxc://'.length)}?timeout_ms=1`
const PICTURE = new Uint8Array([1, 2, 3])

it('gives the engine the picture while it’s lent, and asks no server for it, then or later', async () => {
  const send = vi.fn(async () => new Response('other'))
  const {fetch, lend} = answerForLinkPictures(send)
  const address = await lend(PICTURE, async address => {
    for (const way of ['client/v1/media/download', 'media/v3/download', 'client/v1/media/thumbnail']) {
      const answer = await fetch(download(address, way))
      expect([answer.url, new Uint8Array(await answer.arrayBuffer())]).toEqual([download(address, way), PICTURE])
    }
  })
  expect((await fetch(new Request(download(address)))).status).toBe(404)
  expect(send).not.toHaveBeenCalled()
  expect(await (await fetch(download('mxc://one.example/abc'))).text()).toBe('other')
})

it('takes it back also if that fails', async () => {
  const {fetch, lend} = answerForLinkPictures(vi.fn())
  let lent = ''
  await expect(lend(PICTURE, async address => { lent = address; throw new Error('no') })).rejects.toThrow('no')
  expect((await fetch(download(lent))).status).toBe(404)
})
