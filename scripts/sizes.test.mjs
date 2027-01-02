// @vitest-environment node
import {mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {checkSizes} from './sizes.mjs'

const MIB = 1024 * 1024
let folder
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'achat-sizes-')) })
afterEach(() => rmSync(folder, {recursive: true, force: true}))
/** Without taking any room on the disk. */
const put = (path, size) => {
  const file = join(folder, path)
  mkdirSync(dirname(file), {recursive: true})
  writeFileSync(file, '')
  truncateSync(file, size)
}
const check = () => {
  const warnings = []
  checkSizes(folder, text => warnings.push(text))
  return warnings
}

describe('the sizes of what gets uploaded', () => {
  it('says nothing while all files are well below what Cloudflare takes', () => {
    put('index.html', 1000)
    put('assets/engine.wasm.br', 20 * MIB)
    expect(check()).toEqual([])
  })

  it('warns some way before', () => {
    put('assets/engine.wasm.br', 20 * MIB + 1)
    put('assets/other.js', 25 * MIB)
    expect(check()).toEqual([
      expect.stringMatching(/assets\/engine\.wasm\.br has 20\.00 MiB \(20,971,521 bytes\).*25 MiB/),
      expect.stringMatching(/assets\/other\.js has 25\.00 MiB \(26,214,400 bytes\).*25 MiB/),
    ])
  })

  it('fails with the size and the limit, and names each file that’s too large', () => {
    put('assets/engine.wasm.br', 25 * MIB + 1)
    put('deep/er/other.bin', 26 * MIB)
    expect(check).toThrow(/assets\/engine\.wasm\.br has 25\.00 MiB \(26,214,401 bytes\)[^]*deep\/er\/other\.bin has 26\.00 MiB \(27,262,976 bytes\)[^]*25 MiB \(26,214,400 bytes\)/)
  })
})
