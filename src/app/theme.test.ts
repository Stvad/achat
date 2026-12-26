import {readFileSync} from 'node:fs'
import {beforeEach, expect, it, vi} from 'vitest'
import {THEME_COLOURS, themesFacet} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {styleOf} from './theme'

const guard = createGuard({onlyIn: null, watched: act => act(), onSlow: () => {}, onBroken: () => {}})
const check = (colours: unknown) => themesFacet.check({id: 'x', colours}, guard)
// happy-dom takes anything for a colour.
beforeEach(() => vi.stubGlobal('CSS', {supports: (_: string, value: string) => /^(#[0-9a-f]{6}|red|navy)$/.test(value)}))

it('takes the last one for each colour, and both for light and dark', () => {
  const themes = [{id: 'a', colours: {bg: 'red', ink: 'navy'}}, {id: 'b', colours: {bg: {light: '#ffffff', dark: '#000000'}}}]
  expect(styleOf(themes.map(theme => themesFacet.check(theme, guard)))).toEqual({'--bg': 'light-dark(#ffffff, #000000)', '--ink': 'navy'})
})

it.each([
  [{bg: 'url(https://x.example)'}, '“bg” should be a colour'], [{bg: {light: 'red'}}, '“dark” should be a colour'],
  [{error: 'red'}, '“error” isn’t a part'], [{background: 'red'}, '“background” isn’t a part'],
])('refuses %j', (colours, why) => expect(() => check(colours)).toThrow(why))

it('offers all the colours there are, except the one of warnings', () => {
  const [, root] = /^:root \{([^}]*)\}/.exec(readFileSync('src/styles.css', 'utf8'))!
  expect([...root.matchAll(/--([\w-]+):/g)].map(([, name]) => name)).toEqual([...THEME_COLOURS, 'error'])
})
