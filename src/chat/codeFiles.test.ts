import {createHash} from 'node:crypto'
import {describe, expect, it, vi} from 'vitest'
import {MOST_IN_FILE} from '../../shared/codeFile'
import {EngineError} from '@/engine/engine'
import {createCodeFiles, Gone, parseCodeFile, type CodeFile} from './codeFiles'
import {keepFiles} from './codeFiles.testing'

const CODE = '\uFEFF/** @name Long */\r\nexport default () => [] // ☃\u200B\n'
const hash = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex')

const setUp = () => {
  const engine = {...keepFiles(), rpc: {messages: {mediaConfig: vi.fn(async () => ({upload_size: null as number | null}))}}}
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
  engine.getFile.mockRejectedValueOnce(new EngineError('getFile', JSON.stringify({code: 'unavailable'})))
  await expect(load(kept)).rejects.not.toBeInstanceOf(Gone)
})

it('sends nothing that’s longer than achat or the server takes', async () => {
  const {keep, engine, engine: {rpc: {messages: {mediaConfig}}}} = setUp()
  const most = `/** @name Long */${'x'.repeat(MOST_IN_FILE - 17)}`
  await expect(keep(`${most}x`, false)).rejects.toThrow('This is too long: 50.1 MB, and 50 MB is the most.')
  mediaConfig.mockResolvedValue({upload_size: 20_000_000})
  await expect(keep(most, false)).rejects.toThrow('The server takes no file as large as this code, which has 50 MB. Its most is 20 MB.')
  expect(engine.putFile).not.toHaveBeenCalled()
  mediaConfig.mockRejectedValue(new Error('It doesn’t say.'))
  expect((await keep(most, false)).size).toBe(MOST_IN_FILE)
  engine.putFile.mockRejectedValueOnce(new EngineError('putFile', JSON.stringify({code: 'unavailable', report: {frames: [], http: {status: 413, errcode: 'M_TOO_LARGE'}}})))
  await expect(keep(CODE, true)).rejects.toThrow('The server takes no file as large as this code.')
})

it('takes in no more than its message says, and nothing with a key that is none', async () => {
  const {keep, load, engine} = setUp()
  const kept = await keep(CODE, true)
  await load(kept)
  expect(engine.getFile.mock.lastCall!.slice(0, 2)).toEqual([kept.file!.url, kept.size])
  await expect(load({...kept, size: 3} as CodeFile)).rejects.toThrow('isn’t what its message says')
  for (const odd of [{key: {}}, {key: 7}, {iv: 'ü'}, {iv: ''}, {iv: 7}]) await expect(load({...kept, file: {...kept.file!, ...odd}} as CodeFile)).rejects.toThrow('isn’t what its message says')
})

it('never encrypts two files alike, and leaves half of the beginning for counting', async () => {
  const {keep, files} = setUp()
  const all = [await keep(CODE, true), await keep(CODE, true)].map(({file}) => file!)
  const ivs = all.map(({iv}) => Buffer.from(iv, 'base64'))
  expect([new Set(all.map(({key}) => key.k)).size, new Set(ivs.map(iv => iv.toString('hex'))).size, new Set([...files.values()].map(bytes => Buffer.from(bytes).toString('hex'))).size]).toEqual([2, 2, 2])
  for (const iv of ivs) expect([iv.length, [...iv.subarray(8)]]).toEqual([16, Array(8).fill(0)])
})

it('decrypts only the very file that the message names', async () => {
  const {keep, load, files} = setUp()
  const kept = await keep(CODE, true)
  const decrypt = vi.spyOn(crypto.subtle, 'decrypt')
  await expect(load({...kept, file: {...kept.file!, hashes: {sha256: 'x'}}} as CodeFile)).rejects.toThrow('isn’t what its message says')
  const [[address, bytes]] = files
  files.set(address, bytes.map((byte, i) => (i ? byte : byte ^ 1)))
  await expect(load(kept)).rejects.toThrow('isn’t what its message says')
  expect(decrypt).not.toHaveBeenCalled()
  files.set(address, bytes)
  expect(await load(kept)).toBe(CODE)
  decrypt.mockRestore()
})

it('fetches nothing that’s more than somebody wanted, and says how much it is', async () => {
  const {keep, load, engine} = setUp()
  const kept = await keep(CODE, true)
  await expect(load(kept, {most: kept.size - 1})).rejects.toMatchObject({size: kept.size})
  expect(engine.getFile).not.toHaveBeenCalled()
  expect(await load(kept, {most: kept.size})).toBe(CODE)
})

it('can be called off, which isn’t called a failure', async () => {
  const {keep, load} = setUp()
  const kept = await keep(CODE, true)
  const signal = AbortSignal.abort(new Error('called off'))
  await expect(keep(CODE, true, {signal})).rejects.toThrow('called off')
  await expect(load(kept, {signal})).rejects.toThrow('called off')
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
