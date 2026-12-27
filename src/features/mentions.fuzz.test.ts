import fc from 'fast-check'
import {expect} from 'vitest'
import {createComposers} from '@/app/composers'
import {tellApart} from '@/chat/lookalike'
import {fuzz} from '@/fuzz.testing'
import {toOutgoing} from '../../shared/markdown'
import {suggestPeople} from './mentions'

// People choose their names themselves. Whoever was picked from the list is told about the message, and nobody else.

const piece = fc.constantFrom('Ann', 'Lee', 'ann', ' ', ' ', '  ', '`', '``', '*', '_', '[', ']', '(', ')', '|', '.', '@', 'https://x.org', 'http://', '#', '-', '\\', '&', '<b>', '$&', '\n', '\r', '\u2028', '\u00A0', '\u200B', '\uE000', '\uE100', 'é')
const name = fc.oneof(fc.array(piece, {minLength: 1, maxLength: 5}).map(all => all.join('')), fc.string({unit: 'grapheme', maxLength: 5}))
const around = fc.constantFrom('', '', 'hi', 'so', 'what?', '`code`', '**so**', '- so', '\n', 'https://y.org/a', '(so)')

fuzz('mentions whoever was picked from the list, whatever their name is and whatever is written around it', 200, fc.asyncProperty(
  fc.array(name, {minLength: 1, maxLength: 4}), fc.array(fc.tuple(around, fc.nat(3)), {minLength: 1, maxLength: 3}), around, async (names, picks, end) => {
    const shown = tellApart(names.map((name, i) => ({id: `@user${i}:x.org`, name})))
    const people = [...shown].map(([id, name]) => ({id, name, me: false, picture: null}))
    const composers = createComposers()
    const picked = new Set<string>()
    for (const [before, pick] of picks) {
      const {id, name} = people[pick % people.length]
      const suggestion = suggestPeople(people, '').find(suggestion => suggestion.id === id)!
      expect(suggestion.label).toBe(name)
      const {text} = composers.read('a')
      composers.setText('a', `${text}${before}${before && ' '}${suggestion.text}`)
      composers.mention('a', suggestion.mention!)
      picked.add(id)
    }
    composers.setText('a', composers.read('a').text + end)
    let mentions: string[] = []
    await composers.send('a', async text => { ({mentions} = toOutgoing(text)) })
    expect(new Set(mentions)).toEqual(picked)
  }))
