import {readdirSync, readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'
import {contrast, OWN} from './contrast'
import {THEME_COLOURS, themesFacet} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {signsOn} from './signs'
import {styleOf} from './theme'

const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
const check = (colours: unknown) => themesFacet.check({id: 'x', colours}, guard)
it('takes the last one for each colour, and both for light and dark', () => {
  const themes = [{id: 'a', colours: {bg: {light: '#fee', dark: '#200'}, ink: {light: '#008', dark: '#eef'}}}, {id: 'b', colours: {bg: {light: '#ffffff', dark: '#000000'}}}]
  expect(styleOf(themes.map(theme => themesFacet.check(theme, guard)))).toMatchObject({'--bg': 'light-dark(#ffffff, #000000)', '--ink': 'light-dark(#008, #eef)'})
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

it('leaves the red of warnings where it can be read, and else makes it lighter or darker, by as little as it takes', () => {
  expect(signsOn({})['error-on-bg']).toEqual(OWN.error)
  const red = {bg: {light: '#c44', dark: '#17181a'}, ink: {light: '#000', dark: '#fff'}, quiet: {light: '#000', dark: '#fff'}, accent: {light: '#000', dark: '#fff'}, 'on-accent': {light: '#fff', dark: '#000'}}
  expect(() => check(red), 'a theme isn’t refused for that').not.toThrow()
  const {light, dark} = signsOn(red)['error-on-bg']
  expect(dark).toBe(OWN.error.dark)
  expect(contrast(light, '#c44')).toBeGreaterThanOrEqual(4.5)
  for (const [bg, screen] of [['#3c3c3c', 'light'], ['#c8c8c8', 'dark']] as const) {
    const found = contrast(signsOn({bg})['error-on-bg'][screen], bg)
    expect(found, bg).toBeGreaterThanOrEqual(4.5)
    expect(found, bg).toBeLessThan(4.8)
  }
})

it('says nothing about colours while no theme counts', () => expect(styleOf([])).toEqual({}))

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
const allCss = readdirSync('src', {recursive: true, encoding: 'utf8'}).filter(name => name.endsWith('.css')).map(name => readFileSync(`src/${name}`, 'utf8')).join('\n')

it('offers all the colours there are, except the one of warnings', () => {
  const [, root] = /^:root \{([^}]*)\}/.exec(css)!
  const named = (start: string) => [...root.matchAll(new RegExp(`^ {2}--${start}([\\w-]+):`, 'gm'))].map(([, name]) => name)
  expect(named('own-')).toEqual([...THEME_COLOURS, 'error'])
  expect(named('(?!own-)')).toEqual([...THEME_COLOURS])
  for (const [name, {light, dark}] of Object.entries(OWN)) expect(root, 'the ones that readability is judged by').toContain(`--own-${name}: light-dark(${light}, ${dark});`)
})

const SMALL_SIGNS = ['trust', 'trust-sign', 'quote-sign', 'encryption', 'verified-sign', 'not-sent', 'unsent-sign', 'by-extension', 'open-lock']
const OWN_SIGNS = '&, & * { --error: var(--own-error); --verified: var(--own-accent); --note: var(--own-quiet); }'
const givenBack = (rule: string) => [...rule.matchAll(/^ {2}--([\w-]+): var\(--own-([\w-]+)\)/gm)].map(([, name, own]) => [name, own])

it('gives back achat’s own colours, all of them, where someone decides whom and what to trust', () => {
  const [, where, look] = /^\[data-themed\] :is\(([^)]*)\) \{\n([^]*?)^\}/m.exec(css)!
  // All that the shell says about people, whatever is added there.
  const aboutPeople = [...new Set([...readFileSync('src/app/trust.css', 'utf8').matchAll(/^(?:\w+)?\.([\w-]+)/gm)].map(([, name]) => name))]
  expect(aboutPeople).toEqual(expect.arrayContaining(['verified-sign', 'doubt']))
  const all = where.split(', ')
  for (const name of [...aboutPeople.filter(one => !SMALL_SIGNS.includes(one)), 'extensions', 'undecided-extension', 'settings', 'recovery', 'comparing', 'banner', 'sync-notice', 'replaced', 'error']) expect(all, name).toContain(`.${name}`)
  for (const name of SMALL_SIGNS) expect(all, `${name} stands on what’s there`).not.toContain(`.${name}`)
  expect(givenBack(look)).toEqual(THEME_COLOURS.map(name => [name, name]))
  expect(look).toMatch(/^ {2}background-color: var\(--panel\); color: var\(--ink\);$/m)
  expect(look, 'the signs in there too, whatever they stand on').toContain(`  ${OWN_SIGNS}\n`)
})

it('has achat’s own colours in a room for all that themes leave out there, as readability is judged', () => {
  const [, colours] = /^\.room \{\n([^]*?)^\}/m.exec(css)!
  expect(givenBack(colours)).toEqual(THEME_COLOURS.map(name => [name, name]))
  expect(colours, 'and for its signs, if only what’s around it has a theme').toContain(`  [data-themed] &:not([data-themed]) { ${OWN_SIGNS} }\n`)
})

/** The backgrounds that `signs.ts` counts with, as a stylesheet writes them. */
const DRAWN = {bg: 'var(--bg)', panel: 'var(--panel)', mine: 'var(--mine)', quote: 'color-mix(in srgb, var(--accent) 10%, transparent)', 'quote-mine': 'color-mix(in srgb, var(--accent) 10%, transparent)'}
const grounds = [...readFileSync('src/app/signs.css', 'utf8').matchAll(/^:where\((.*)\) \{ (.*) \}$/gm)].map(([, where, colours]) => ({where: where.split(', '), colours}))

it('has colours for signs on every ground, each for the ground that is there', () => {
  const seen = new Set<string>()
  for (const {where, colours} of grounds) {
    const ground = /^--error: var\(--error-on-([\w-]+),/.exec(colours)![1] as keyof typeof DRAWN
    seen.add(ground)
    expect(colours).toBe(`--error: var(--error-on-${ground}, var(--own-error)); --verified: var(--verified-on-${ground}, var(--own-accent)); --note: var(--note-on-${ground}, var(--own-quiet));`)
    for (const selector of where) {
      // `body` draws the page itself, and a quote shows what's under it.
      const drawnBy = ({':root': 'body', '.mine > .bubble .quote': '.quote'} as Record<string, string>)[selector] ?? selector
      const rules = allCss.split('\n').filter(line => line.slice(0, line.indexOf('{')).split(',').some(one => one.trim() === drawnBy))
      expect(rules.some(line => line.includes(`background: ${DRAWN[ground]}`)), `${selector} has the background ${ground}`).toBe(true)
    }
  }
  expect([...seen].sort()).toEqual([...new Set(Object.keys(signsOn({})).map(name => name.replace(/^\w+-on-/, '')))].sort())
})

it('draws every small sign in one of these colours, and puts nothing behind it', () => {
  for (const name of SMALL_SIGNS.filter(one => !['not-sent', 'open-lock'].includes(one))) { // which have the colour of the words around them
    const rules = allCss.split('\n').filter(line => new RegExp(`^\\.${name}( svg)? \\{`).test(line))
    expect(rules.some(line => /(color|stroke): var\(--(error|verified|note)\)/.test(line)), name).toBe(true)
  }
  expect(allCss).toContain('[data-status=failed] .meta { color: var(--error); }')
  for (const [rule] of allCss.matchAll(/^.*\{.*background(?!: none).*$/gm)) for (const name of SMALL_SIGNS) expect(rule.slice(0, rule.indexOf('{'))).not.toMatch(new RegExp(`\\.${name}(?![\\w-])[^,>+~ ]*\\s*(,|$)`))
})
