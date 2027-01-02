import {expect, it, vi} from 'vitest'
import type {PersonValue} from './api'
import {createWhoHas, fromWords} from './whoHas'

const ROOM = '!r:x'

it('reads for each person what they have on, and nothing where nobody can know', () => {
  let all: readonly PersonValue[] | null = null
  const whoHas = createWhoHas({of: (_, name) => (name === 'dev.achat.extensions' ? all : []), put: async () => {}})
  expect(whoHas.in(ROOM)).toBeNull()
  all = [{personId: '@mira:x', value: 'poll $2 seeds $1'}, {personId: '@tom:x', value: ''}, {personId: '@ana:x', value: 5}]
  expect(whoHas.in(ROOM)).toEqual(new Map([['@mira:x', new Map([['poll', '$2'], ['seeds', '$1']])], ['@tom:x', new Map()]]))
  expect(whoHas.in(ROOM), 'the same until something changes').toBe(whoHas.in(ROOM))
})

it('tells it, also that nothing is on', async () => {
  const put = vi.fn(async () => {})
  const {tell} = createWhoHas({of: () => null, put})
  const may = () => true
  await tell(ROOM, new Map([['seeds', '$1'], ['poll', '$2']]), may)
  await tell(ROOM, new Map(), may)
  expect(put.mock.calls).toEqual([[ROOM, 'dev.achat.extensions', 'seeds $1 poll $2', may], [ROOM, 'dev.achat.extensions', '', may]])
})

it('leaves out what can’t be one', () => {
  expect(fromWords('poll $1 poll/x $2 seeds 3 tea')).toEqual(new Map([['poll', '$1']]))
  expect(fromWords(`${'x'.repeat(65)} $1  $2 a $ b $${'y'.repeat(255)}`)).toEqual(new Map())
  expect(fromWords(true)).toBeNull()
})
