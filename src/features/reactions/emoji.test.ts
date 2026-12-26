import {expect, it} from 'vitest'
import {emojiGroups, findEmoji} from './emoji'

const found = (query: string) => findEmoji(query).map(({text}) => text)

it('finds emoji by the start of any word, those named so first', () => {
  expect(found('pizza')[0]).toBe('🍕')
  expect(found('par')[0]).toBe('🥳')
  expect(found('party')).toContain('🎉')
  expect(found('izza')).toEqual([])
  expect(found('red hea')[0]).toBe('❤️')
})

it('has every group', () => {
  for (const {name, emoji} of emojiGroups) expect(emoji.length, name).toBeGreaterThan(50)
})
