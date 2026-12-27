import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {THEME_COLOURS, themesFacet} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {styleOf} from './theme'

const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
const check = (colours: unknown) => themesFacet.check({id: 'x', colours}, guard)
it('takes the last one for each colour, and both for light and dark', () => {
  const themes = [{id: 'a', colours: {bg: '#ff0000', ink: '#008'}}, {id: 'b', colours: {bg: {light: '#ffffff', dark: '#000000'}}}]
  expect(styleOf(themes.map(theme => themesFacet.check(theme, guard)))).toEqual({'--bg': 'light-dark(#ffffff, #000000)', '--ink': '#008'})
})

it.each([
  [{bg: 'url(https://x.example)'}, '“bg” should be a colour'], [{bg: 'transparent'}, '“bg” should be a colour'], [{bg: 'currentColor'}, '“bg” should be a colour'], [{bg: 'var(--ink)'}, '“bg” should be a colour'], [{bg: '#ff000080'}, '“bg” should be a colour'], [{bg: {light: '#f00'}}, '“dark” should be a colour'],
  [{error: '#f00'}, '“error” isn’t a part'], [{background: '#f00'}, '“background” isn’t a part'],
])('refuses %j', (colours, why) => expect(() => check(colours)).toThrow(why))

const css = readFileSync('src/styles.css', 'utf8')

it('offers all the colours there are, except the one of warnings', () => {
  const [, root] = /^:root \{([^}]*)\}/.exec(css)!
  const named = (start: string) => [...root.matchAll(new RegExp(`^ {2}--${start}([\\w-]+):`, 'gm'))].map(([, name]) => name)
  expect(named('own-')).toEqual([...THEME_COLOURS])
  expect(named('(?!own-)')).toEqual([...THEME_COLOURS, 'error'])
})

it('gives back achat’s own colours, all of them, where someone decides whom and what to trust', () => {
  const [, where, look] = /^\[data-themed\] :is\(([^)]*)\) \{([^}]*)\}/m.exec(css)!
  // All that the shell says about people, whatever is added there.
  const aboutPeople = [...new Set([...readFileSync('src/app/trust.css', 'utf8').matchAll(/^(?:\w+)?\.([\w-]+)/gm)].map(([, name]) => name))]
  expect(aboutPeople).toEqual(expect.arrayContaining(['verified-sign', 'doubt']))
  for (const name of [...aboutPeople, 'trust', 'trust-sign', 'quote-sign', 'encryption', 'extensions', 'undecided-extension', 'active-extensions', 'settings', 'recovery', 'comparing', 'banner', 'sync-notice', 'not-sent', 'by-extension', 'error']) expect(where.split(', '), name).toContain(`.${name}`)
  expect([...look.matchAll(/--([\w-]+): var\(--own-([\w-]+)\)/g)].map(([, name, own]) => [name, own])).toEqual(THEME_COLOURS.map(name => [name, name]))
  expect(look).toMatch(/background-color:.*color:/)
})
