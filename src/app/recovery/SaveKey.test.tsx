import {expect, it} from 'vitest'
import {showsKey} from './SaveKey'

it('takes the end of the key, or all of it, however it was copied or typed', () => {
  const key = 'EsTC Pxwh K562 kz2X esyG SCws Hv3d ADtT 8XpN Fd2m P1LZ Vtaa'
  expect(['Vtaa', ' vta a', key, key.replaceAll(' ', ''), `${key}\n`].map(typed => showsKey(typed, key))).toEqual([true, true, true, true, true])
  expect(['', ' ', 'taa', 'EsTC', 'P1LZ', 'P1LZ Vtaa'].map(typed => showsKey(typed, key))).toEqual([false, false, false, false, false, false])
})
