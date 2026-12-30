import {expect, it} from 'vitest'
import {watchNotYet} from './notYet'

const DOWNLOAD = 'https://one.example/_matrix/client/v1/media/download/one.example/abc?allow_redirect=true'
const no = (errcode: string) => () => Response.json({errcode}, {status: 504})

it('knows which files aren’t there yet, until they are', async () => {
  let answer = no('M_NOT_YET_UPLOADED')
  const {fetch, isMissing} = watchNotYet(async () => answer())
  const response = await fetch(new Request(DOWNLOAD))
  expect(await response.json(), 'the engine still gets it all').toEqual({errcode: 'M_NOT_YET_UPLOADED'})
  const address = 'mxc://one.example/abc'
  expect([address, JSON.stringify({file: {url: address, iv: 'i'}}), 'mxc://one.example/ab', JSON.stringify({file: {url: `${address}d`}})].map(isMissing)).toEqual([true, true, false, false])
  answer = () => new Response('film')
  await fetch(DOWNLOAD)
  expect(isMissing(address)).toBe(false)
})

it('takes no other failure for that', async () => {
  const {fetch, isMissing} = watchNotYet(async () => no('M_UNKNOWN')())
  await fetch(DOWNLOAD)
  await fetch('https://one.example/_matrix/client/v3/sync')
  expect(isMissing('mxc://one.example/abc')).toBe(false)
})
