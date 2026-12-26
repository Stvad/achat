import {expect, it, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {startBackground} from './background'

it('starts and ends all of it, although some of it fails', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const told: string[] = []
  const fail = () => { throw new Error('broken') }
  const work = (id: string) => ({id, start: () => (told.push(`${id} starts`), () => void told.push(`${id} ends`))})
  const end = startBackground([work('first'), {id: 'no start', start: fail}, {id: 'no end', start: () => fail}, work('last')], {} as ChatApi)
  expect(told.splice(0)).toEqual(['first starts', 'last starts'])
  end()
  expect(told).toEqual(['first ends', 'last ends'])
})
