import {globSync, readFileSync} from 'node:fs'
import {expect, test} from 'vitest'

// Stylesheets are written apart but apply everywhere: two features that style the same class name
// change each other's look, and neither one's own tests can see it.
test('each class gets its own look in one stylesheet only', () => {
  const definedIn = new Map()
  for (const file of globSync('src/**/*.css')) {
    for (const [, selectors] of readFileSync(file, 'utf8').matchAll(/^\s*([^@{}/][^{}]*)\{/gm)) {
      for (const selector of selectors.replace(/\([^)]*\)/g, '()').split(',').map(text => text.trim())) {
        if (/^\.[\w-]+$/.test(selector)) definedIn.set(selector, new Set(definedIn.get(selector)).add(file))
      }
    }
  }
  expect(definedIn.size).toBeGreaterThan(50)
  expect([...definedIn].filter(([, files]) => files.size > 1).map(([name, files]) => `${name}: ${[...files].join(', ')}`)).toEqual([])
})

/** At the commas that aren't inside brackets. */
const each = list => {
  let depth = 0
  return [...list].map(c => ((depth += c === '(' ? 1 : c === ')' ? -1 : 0) === 0 && c === ',' ? '\n\n' : c)).join('').split('\n\n').map(selector => selector.trim())
}
const withoutBrackets = selector => {
  const shorter = selector.replace(/\([^()]*\)/g, '')
  return shorter === selector ? selector : withoutBrackets(shorter)
}
/** As `.a > :not(.b)` is. */
const isAboutAnyElement = selector => !/[.#[a-z]/i.test(withoutBrackets(selector).split(/[\s>+~]+/).at(-1).replace(/::?[a-z-]+/gi, ''))

// Chromium can't tell then which elements a change concerns. In a chat with 1,000 messages it worked out the
// styles of all of them again on each key press.
test('no rule about any element has `:has` in it', () => {
  const selectors = globSync('src/**/*.css').flatMap(file => readFileSync(file, 'utf8').replace(/\/\*[^]*?\*\//g, '').match(/[^{};]+(?=\{)/g)).flatMap(each)
  expect(selectors.length).toBeGreaterThan(100)
  expect(selectors.filter(selector => selector.includes(':has(') && isAboutAnyElement(selector))).toEqual([])
})
