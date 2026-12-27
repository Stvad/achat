import {expect, it} from 'vitest'
import {linkName} from './linkName'

it.each([
  ['https://www.example.com/', 'example.com', 'example.com'],
  ['https://example.com/boat', 'example.com', 'example.com/boat'],
  ['http://example.com:8080/a?b=c#d', 'example.com:8080', 'example.com:8080/a?b=c#d'],
  [`https://example.com/${'long-'.repeat(20)}`, 'example.com', 'example.com/long-long-long-long-long-long-long-lon…'],
  ['https://bank.example@evil.example/x', 'evil.example', 'evil.example/x'],
])('calls %s by its site, and says a little more only where nothing is hidden', (href, site, more) => {
  expect([linkName(href, false), linkName(href, true)]).toEqual([site, more])
})
