import {createHash} from 'node:crypto'
import {describe, expect, it} from 'vitest'
import {MOST_IN_FILE} from '../../shared/codeFile'
import {EngineError} from '@/engine/engine'
import {createCodeFiles, Gone, parseCodeFile} from './codeFiles'
import {keepFiles} from './codeFiles.testing'

const CODE = '\uFEFF/** @name Long */\r\nexport default () => [] // ☃\u200B\n'
const hash = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex')

const setUp = () => {
  const engine = keepFiles()
  return {files: engine.files, engine, ...createCodeFiles(engine)}
}

describe.each([true, false])('encrypted: %s', isEncrypted => {
  it('gives back every character, and what the server has is readable only if the conversation is', async () => {
    const {keep, load, files} = setUp()
    const kept = await keep(CODE, isEncrypted)
    expect(kept).toMatchObject({hash: hash(CODE), size: Buffer.byteLength(CODE)})
    expect(Object.keys(kept).sort()).toEqual(['hash', 'size', isEncrypted ? 'file' : 'url'].sort())
    expect(Buffer.from([...files.values()][0]).equals(Buffer.from(CODE))).toBe(!isEncrypted)
    const read = parseCodeFile(JSON.parse(JSON.stringify(kept)))!
    expect(await load(read)).toBe(CODE)
  })

  it('takes nothing else for the code', async () => {
    const {keep, load, files} = setUp()
    const kept = await keep(CODE, isEncrypted)
    const other = await keep(CODE.replace('[]', '[0]'), isEncrypted)
    await expect(load({...other, hash: kept.hash})).rejects.toThrow('isn’t what its message says')
    await expect(load({...kept, size: kept.size + 1})).rejects.toThrow('isn’t what its message says')
    files.set([...files.keys()][0], new Uint8Array([0xff, 0xfe]))
    await expect(load(kept)).rejects.toThrow()
  })
})

it('says so if the file is gone, and not if only the connection is', async () => {
  const {keep, load, files, engine} = setUp()
  const kept = await keep(CODE, true)
  files.clear()
  await expect(load(kept)).rejects.toBeInstanceOf(Gone)
  engine.media.mockRejectedValueOnce(new EngineError('media', JSON.stringify({code: 'unavailable'})))
  await expect(load(kept)).rejects.not.toBeInstanceOf(Gone)
})

it('sends nothing that nobody could look at, and shows nothing like that either', async () => {
  const {keep, load, engine} = setUp()
  const most = `/** @name Long */${'x'.repeat(MOST_IN_FILE - 17)}`
  expect((await keep(most, false)).size).toBe(MOST_IN_FILE)
  await expect(keep(`${most}x`, false)).rejects.toThrow('This is too long: 3.1 MB, and 3 MB is the most.')
  await expect(keep('\u200B'.repeat(10_001), false)).rejects.toThrow('can’t be seen')
  expect(engine.upload).toHaveBeenCalledOnce()
  expect((await keep('\n'.repeat(99_999), false)).size).toBe(99_999)
  await expect(keep('\n'.repeat(100_000), false)).rejects.toThrow('more than 100,000 lines')
  const hidden = '\u200B'.repeat(10_001)
  engine.media.mockResolvedValueOnce(new TextEncoder().encode(hidden))
  await expect(load({url: 'mxc://one.example/x', hash: hash(hidden), size: 30_003})).rejects.toThrow('can’t be seen')
})

it('understands only what makes sense', () => {
  const good = {hash: hash(''), size: 1, url: 'mxc://one.example/abc'}
  expect(parseCodeFile({...good, more: 1})).toEqual(good)
  const {url, ...rest} = good
  const file = {url, key: {k: 'x'}, iv: 'x', hashes: {sha256: 'x'}, v: 'v2'}
  expect(parseCodeFile({...rest, file})).toEqual({...rest, file})
  expect(parseCodeFile({...good, file}), 'the readable one would stand for the other').toEqual({...rest, file})
  for (const odd of [null, 7, rest, {...good, hash: 'x'}, {...good, size: 0}, {...good, size: MOST_IN_FILE + 1}, {...good, size: '1'}, {...good, url: 'https://elsewhere.example/a'}, {...good, url: 'mxc://one.example/../a'},
    {...rest, file: {...file, url: 'https://elsewhere.example/a'}}, {...rest, file: 'x'}]) expect(parseCodeFile(odd)).toBeNull()
})
