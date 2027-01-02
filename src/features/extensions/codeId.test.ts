import {createHash} from 'node:crypto'
import {expect, it} from 'vitest'
import {extensionsIn, messageWith} from '../../../shared/extension'
import {allOf, codeIdOf, shortOf} from './codeId'

const CODE = '/** @name Quiet */\nexport default () => []'

it('is the same for code before and after it was sent, and another one for any other code', async () => {
  const [sent] = extensionsIn(messageWith(CODE)!)
  expect(sent).not.toBe(CODE)
  const id = await codeIdOf(CODE)
  expect(id).toBe(createHash('sha256').update(CODE).digest('hex'))
  expect([await codeIdOf(sent), await codeIdOf(`${CODE}\n\n`)]).toEqual([id, id])
  for (const other of [CODE.replace('[]', '[0]'), `\n${CODE}`, `${CODE}\n// End of it`]) expect(await codeIdOf(other)).not.toBe(id)
})

it('is shown by its beginning, and all of it in the same way', () => {
  const id = `3f9ac271${'0b'.repeat(28)}`
  expect(shortOf(id)).toBe('3F9A C271')
  expect(allOf(id)).toBe(`3F9A C271${' 0B0B'.repeat(14)}`)
})
