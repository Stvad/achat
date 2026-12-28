import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {SERVERS} from './servers'

it('are exactly those that the page may connect to', () => {
  const [, allowed] = /connect-src ([^;]*)/.exec(readFileSync('public/_headers', 'utf8'))!
  expect(allowed.split(' ')).toEqual(['\'self\'', ...SERVERS.flatMap(name => [`https://${name}`, `https://*.${name}`])])
})
