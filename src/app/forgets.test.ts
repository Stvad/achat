// @vitest-environment node
import {globSync, readFileSync} from 'node:fs'
import {expect, it} from 'vitest'

const sources = globSync('src/**/*.{ts,tsx}').filter(path => !/\.(test|testing)\.tsx?$/.test(path)).map(path => ({path, text: readFileSync(path, 'utf8').replaceAll(/^import [^']*'.*'$/gm, '')}))
const forgetting = sources.flatMap(({path, text}) => [...text.matchAll(/^export const (forget\w+)/gm)].map(([, name]) => ({path, name: name!})))

// Most are called only in App.tsx, once someone has signed out. One that's missing there would leave things of theirs on the device.
it.each(forgetting)('$name is called by something', ({path, name}) => {
  expect(sources.filter(other => other.path !== path && new RegExp(`\\b${name}\\b`).test(other.text)).map(other => other.path)).not.toEqual([])
})
