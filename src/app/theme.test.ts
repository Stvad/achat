import {readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'
import {contrast, OWN} from './contrast'
import {THEME_COLOURS, themesFacet} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {styleOf} from './theme'

const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
const check = (colours: unknown) => themesFacet.check({id: 'x', colours}, guard)
it('takes the last one for each colour, and both for light and dark', () => {
  const themes = [{id: 'a', colours: {bg: {light: '#fee', dark: '#200'}, ink: {light: '#008', dark: '#eef'}}}, {id: 'b', colours: {bg: {light: '#ffffff', dark: '#000000'}}}]
  expect(styleOf(themes.map(theme => themesFacet.check(theme, guard)))).toEqual({'--bg': 'light-dark(#ffffff, #000000)', '--ink': 'light-dark(#008, #eef)'})
})

it.each([
  [{bg: 'url(https://x.example)'}, '“bg” should be a colour'], [{bg: 'transparent'}, '“bg” should be a colour'], [{bg: 'currentColor'}, '“bg” should be a colour'], [{bg: 'var(--ink)'}, '“bg” should be a colour'], [{bg: '#ff000080'}, '“bg” should be a colour'], [{bg: {light: '#f00'}}, '“dark” should be a colour'],
  [{error: '#f00'}, '“error” isn’t a part'], [{background: '#f00'}, '“background” isn’t a part'],
])('refuses %j', (colours, why) => expect(() => check(colours)).toThrow(why))

it.each([
  [{ink: '#fff'}, '“ink” can’t be read on “bg” on a light screen'], [{bg: '#222'}, '“ink” can’t be read on “bg” on a light screen'], [{quiet: {light: '#666', dark: '#222'}}, '“quiet” can’t be read on “bg” on a dark screen'],
  [{mine: {light: '#a00', dark: '#e88'}}, 'can’t be read on “mine”'], [{accent: {light: '#1f5c4d', dark: '#12211c'}}, '“accent” can’t be read'], [{'on-accent': '#1f5c4d'}, '“on-accent” can’t be read on “accent”'],
  [Object.fromEntries(THEME_COLOURS.map(name => [name, '#fff'])), 'can’t be read'],
])('refuses what couldn’t be read, also on what it leaves as it is: %j', (colours, why) => expect(() => check(colours)).toThrow(why))

it('refuses what makes warnings hard to see', () => {
  expect(() => check({bg: {light: '#c44', dark: '#17181a'}, ink: {light: '#000', dark: '#fff'}, quiet: {light: '#000', dark: '#fff'}, accent: {light: '#000', dark: '#fff'}, 'on-accent': {light: '#fff', dark: '#000'}})).toThrow('“error” can’t be read on “bg”')
})

it('leaves out one that can’t be read together with an earlier one', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const dark = {id: 'dark', colours: {bg: '#101010', panel: '#181818', mine: '#202020', ink: '#eee', quiet: '#aaa', accent: '#8cf', 'on-accent': '#111'}}
  expect(() => check(dark.colours), 'dark on every screen').not.toThrow()
  const night = {id: 'night', colours: {bg: {light: '#fff', dark: '#000'}}}
  const pale = {id: 'pale', colours: {quiet: {light: '#8a8a8a', dark: '#999'}, mine: {light: '#fff', dark: '#111'}, bg: {light: '#fff', dark: '#111'}, panel: {light: '#fff', dark: '#111'}}}
  const tinted = {id: 'tinted', colours: {bg: {light: '#e4e4e4', dark: '#111'}}}
  for (const {colours} of [night, pale, tinted]) expect(() => check(colours)).not.toThrow()
  expect(styleOf([pale, tinted])).toEqual(styleOf([pale]))
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('“tinted”'))
  expect(styleOf([pale, night])).toMatchObject({'--bg': 'light-dark(#fff, #000)', '--quiet': 'light-dark(#8a8a8a, #999)'})
})

it('measures contrast as WCAG does', () => {
  expect([contrast('#000', '#ffffff'), contrast('#123456', '#123456')]).toEqual([21, 1])
  expect(contrast('#777777', '#fff')).toBeCloseTo(4.48, 2)
})

const css = readFileSync('src/styles.css', 'utf8')

it('offers all the colours there are, except the one of warnings', () => {
  const [, root] = /^:root \{([^}]*)\}/.exec(css)!
  const named = (start: string) => [...root.matchAll(new RegExp(`^ {2}--${start}([\\w-]+):`, 'gm'))].map(([, name]) => name)
  expect(named('own-')).toEqual([...THEME_COLOURS])
  expect(named('(?!own-)')).toEqual([...THEME_COLOURS, 'error'])
  for (const [name, {light, dark}] of Object.entries(OWN)) expect(root, 'the ones that readability is judged by').toContain(`--${name === 'error' ? name : `own-${name}`}: light-dark(${light}, ${dark});`)
})

it('gives back achat’s own colours, all of them, where someone decides whom and what to trust', () => {
  const [, where, look] = /^\[data-themed\] :is\(([^)]*)\) \{([^}]*)\}/m.exec(css)!
  // All that the shell says about people, whatever is added there.
  const aboutPeople = [...new Set([...readFileSync('src/app/trust.css', 'utf8').matchAll(/^(?:\w+)?\.([\w-]+)/gm)].map(([, name]) => name))]
  expect(aboutPeople).toEqual(expect.arrayContaining(['verified-sign', 'doubt']))
  for (const name of [...aboutPeople, 'trust', 'trust-sign', 'quote-sign', 'encryption', 'extensions', 'undecided-extension', 'settings', 'recovery', 'comparing', 'banner', 'sync-notice', 'not-sent', 'by-extension', 'error']) expect(where.split(', '), name).toContain(`.${name}`)
  expect([...look.matchAll(/--([\w-]+): var\(--own-([\w-]+)\)/g)].map(([, name, own]) => [name, own])).toEqual(THEME_COLOURS.map(name => [name, name]))
  expect(look).toMatch(/^ {2}background-color: var\(--panel\); color: var\(--ink\);$/m)
})

it('has achat’s own colours in a room for all that its theme leaves out, as readability is judged', () => {
  const [, colours] = /^\.room\[data-themed\] \{([^}]*)\}/m.exec(css)!
  expect([...colours.matchAll(/--([\w-]+): var\(--own-([\w-]+)\)/g)].map(([, name, own]) => [name, own])).toEqual(THEME_COLOURS.map(name => [name, name]))
})
