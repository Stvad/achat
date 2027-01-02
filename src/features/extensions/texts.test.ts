import {expect, it} from 'vitest'
import * as texts from './texts'

it('warns in the owner’s words (decision 18), and tells of a reworded warning here', () => {
  expect([texts.danger, texts.dangerReads, texts.dangerRules, texts.dangerTrust]).toEqual([
    'This code can do anything you can do in achat, on all your devices.',
    'It can read all your chats and everything you type, even what you never send. It can pass that on, and write as you.',
    'achat’s rules, such as sending only when you tap, don’t stop code that means harm. Turning it off doesn’t undo what it did.',
    'Only turn on code by someone you’d trust with all of your chats, and with your name.',
  ])
  expect([texts.dangerAsBefore, texts.dangerAsBeforeTrust]).toEqual([
    'Like the version you have, it can do anything you can do in achat.', 'Only take it from someone you’d trust with all of your chats, and with your name.',
  ])
})

const namesIn = (files: Record<string, string>) => new Set(Object.values(files).flatMap(code => [...code.matchAll(/(?<![\w/])texts\.(\w+)/g)].map(([, name]) => name)))

it('has no text that achat doesn’t use: a test that it isn’t there would always pass', () => {
  const used = namesIn(import.meta.glob(['./*.{ts,tsx}', '!./*.{test,testing}.{ts,tsx}', '!./texts.ts'], {query: '?raw', import: 'default', eager: true}))
  expect(Object.keys(texts).filter(name => !used.has(name))).toEqual([])
})

it('has every text that a browser scenario looks for: those have no types, and a button without a name would be any button', () => {
  const all = import.meta.glob<string>('/scripts/browser/*.mjs', {query: '?raw', import: 'default', eager: true})
  const wanted = namesIn(Object.fromEntries(Object.entries(all).filter(([, code]) => code.includes('/extensions/texts.ts'))))
  expect(wanted).toContain('turnOn')
  expect([...wanted].filter(name => !(name in texts))).toEqual([])
})
