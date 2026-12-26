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
