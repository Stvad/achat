import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {bare, togglesFor} from './quick'

const emoji = fc.constantFrom('👍', '👍🏽', '👍🏿', '👏', '👏🏻', '❤', '❤️', '🎉', 'agreed')
const withoutMark = (key: string) => key.replace('\ufe0f', '')

fuzz('picking an emoji leaves it as your only one of its kind, or takes it back', 400, fc.property(fc.uniqueArray(emoji, {selector: withoutMark}), fc.array(emoji, {minLength: 1, maxLength: 4}), (start, picks) => {
  let mine: string[] = [...start]
  for (const key of picks) {
    const before = mine
    for (const each of togglesFor(before, key)) mine = mine.includes(each) ? mine.filter(one => one !== each) : [...mine, each]
    const others = (all: string[]) => all.filter(one => bare(one) !== bare(key))
    expect(others(mine), 'nothing else changes').toEqual(others(before))
    const had = before.find(one => withoutMark(one) === withoutMark(key))
    const now = mine.filter(one => bare(one) === bare(key))
    if (had) expect(now).toEqual(before.filter(one => bare(one) === bare(key) && one !== had))
    else expect(now).toEqual([key])
  }
}))
