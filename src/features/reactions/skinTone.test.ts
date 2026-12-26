import emoji from 'emojibase-data/en/compact.json'
import {beforeEach, expect, it} from 'vitest'
import {forgetSkinTone, saveSkinTone, savedSkinTone, TONES, withTone} from './skinTone'

const MARKS = ['🏻', '🏼', '🏽', '🏾', '🏿']
/** Too new for this version of Node, or with tones that are too new for many phones. */
const isKnown = ({unicode}: {unicode: string}) => !/🫹|🫺|👯|🤼/u.test(unicode)

it('gives every emoji the tone that the list of all emoji has for it, and leaves the others alone', () => {
  let toned = 0
  for (const {unicode, skins = []} of emoji.filter(isKnown)) MARKS.forEach((mark, i) => {
    const marksIn = (text: string) => [...text].filter(char => MARKS.includes(char))
    const same = skins.find(({unicode: skin}) => marksIn(skin).length > 0 && marksIn(skin).every(each => each === mark))
    expect(withTone(unicode, i + 1), unicode).toBe(same?.unicode ?? unicode)
    expect(withTone(same?.unicode ?? unicode, 0), 'and takes it away again').toBe(unicode)
    if (same) toned++
  })
  expect(toned).toBeGreaterThan(1500)
})

it('changes one tone into another, but nothing about an emoji of two people with one each', () => {
  expect(withTone('👍🏿', 1)).toBe('👍🏻')
  expect(withTone('👍🏿', null), 'until someone chooses').toBe('👍🏿')
  for (const tone of TONES.keys()) expect(withTone('👩🏻‍🤝‍👨🏿', tone)).toBe('👩🏻‍🤝‍👨🏿')
})

it('gives none to those that older phones would draw as two pictures', () => expect(['👯', '🤼‍♀️'].map(each => withTone(each, 3))).toEqual(['👯', '🤼‍♀️']))

beforeEach(() => localStorage.clear())

it('keeps the choice on this device until signing out', async () => {
  expect(savedSkinTone()).toBeNull()
  saveSkinTone(3)
  expect(savedSkinTone()).toBe(3)
  saveSkinTone(0)
  expect(savedSkinTone()).toBe(0)
  await forgetSkinTone()
  expect(savedSkinTone()).toBeNull()
})

it.each(['', 'x', '6', '-1', '1.5', 'null', '[1]'])('takes %j for no choice', saved => {
  localStorage.setItem('achat.skin-tone', saved)
  expect(savedSkinTone()).toBeNull()
})
