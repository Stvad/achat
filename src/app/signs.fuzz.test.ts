import fc from 'fast-check'
import {expect, it, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {contrast, OWN} from './contrast'
import {THEME_COLOURS} from './extensionPoints'
import {styleOf} from './theme'
import {signsOn} from './signs'

const digit = fc.constantFrom(...'0123456789abcdefABCDEF')
const digits = (length: number) => fc.array(digit, {minLength: length, maxLength: length}).map(all => `#${all.join('')}`)
/** Reds, black and white, which have no hue to keep, and greys on which neither of the two is much better than needed. */
const awkward = fc.constantFrom('#a3341f', '#f0a08e', '#c44', '#f00', '#757575', '#767676', '#777', '#1f5c4d', '#7cc4ae', '#000', '#fff')
const plain = fc.oneof(digits(6), digits(3), awkward)
const colour = fc.oneof(plain, fc.record({light: plain, dark: plain}))
const colours = fc.record(Object.fromEntries(THEME_COLOURS.map(name => [name, colour])) as Record<typeof THEME_COLOURS[number], typeof colour>, {requiredKeys: []})

type Screen = 'light' | 'dark'
const partsOf = (colour: string) => [1, 3, 5].map(at => parseInt(colour.length === 4 ? colour[(at + 1) / 2].repeat(2) : colour.slice(at, at + 2), 16))
/** What a browser draws for the background of a quote (`src/app/quote.css`). */
const quoteOn = (ground: string, accent: string) => {
  const over = partsOf(accent)
  return `#${partsOf(ground).map((part, i) => Math.round(part * 0.9 + over[i] * 0.1).toString(16).padStart(2, '0')).join('')}`
}
const assertReadable = (of: (name: string, screen: Screen) => string) => {
  for (const screen of ['light', 'dark'] as const) {
    const [bg, panel, mine, accent] = ['bg', 'panel', 'mine', 'accent'].map(name => of(name, screen))
    const grounds = {bg, panel, mine, quote: quoteOn(panel, accent), 'quote-mine': quoteOn(mine, accent)}
    for (const [name, ground] of Object.entries(grounds)) for (const sign of ['error', 'verified', 'note']) {
      const drawn = of(`${sign}-on-${name}`, screen)
      expect(contrast(drawn, ground), `${sign}, ${drawn}, on ${name}, ${ground}, ${screen}`).toBeGreaterThanOrEqual(4.5)
    }
  }
}

fuzz('whatever colours a theme brings, each sign can be read on all it can stand on', 300, fc.property(colours, brought => {
  const signs = signsOn(brought)
  assertReadable((name, screen) => {
    const found = signs[name as keyof typeof signs] ?? brought[name as keyof typeof brought] ?? OWN[name as keyof typeof OWN]
    return typeof found === 'string' ? found : found[screen]
  })
}))

/** Ones that go together often enough, or nearly all would be left out. */
const either = <T>(light: T, dark: T) => fc.record({light: fc.constant(light), dark: fc.constant(dark)})
const near = (from: number, to: number) => fc.tuple(...[0, 1, 2].map(() => fc.integer({min: from, max: to}))).map(parts => `#${parts.map(part => part.toString(16).padStart(2, '0')).join('')}`)
const ground = fc.record({light: near(0xb0, 0xff), dark: near(0, 0x50)})
const usual = fc.record({bg: ground, panel: ground, mine: ground, ink: either('#000', '#fff'), quiet: either('#222', '#eee'), accent: either('#012', '#fed'), 'on-accent': either('#fff', '#000')}, {requiredKeys: []})

let applied = 0
fuzz('that also holds for a conversation’s colours inside a person’s own, with what was left out of them', 200, fc.property(fc.array(fc.oneof({weight: 4, arbitrary: usual}, colours), {minLength: 1, maxLength: 3}), all => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const style = styleOf(all.map((brought, i) => ({id: String(i), colours: brought})))
  warn.mockRestore()
  if (!Object.keys(style).length) return // achat’s own, then
  applied++
  assertReadable((name, screen) => {
    const value = style[`--${name}`]
    if (value === undefined) return OWN[name as keyof typeof OWN][screen]
    const both = /^light-dark\((\S+), (\S+)\)$/.exec(value)
    return both ? both[screen === 'light' ? 1 : 2] : value
  })
}))
it('and most of those cases do have colours', () => expect(applied).toBeGreaterThan(50))
