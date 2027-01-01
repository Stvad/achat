// Cloudflare takes no file over 25 MiB, whatever the plan (docs/decisions/0034-the-engine-compressed.md). Wrangler says so only
// when a release is made, and never warns before. Every build looks at that here (vite.config.ts).
import {readdirSync, statSync} from 'node:fs'
import {join, relative} from 'node:path'

const MIB = 1024 * 1024
const MOST = 25 * MIB
const MANY = 20 * MIB
const inWords = size => `${(size / MIB).toFixed(2)} MiB (${size.toLocaleString('en-US')} bytes)`

/** Throws if a file in `folder` is too large to be uploaded, and calls `warn` for each that soon will be. */
export const checkSizes = (folder, warn) => {
  const files = readdirSync(folder, {recursive: true, withFileTypes: true}).filter(entry => entry.isFile()).map(({parentPath, name}) => {
    const path = join(parentPath, name)
    const {size} = statSync(path)
    return {size, says: `${relative(folder, path)} has ${inWords(size)}`}
  }).sort((one, other) => one.says.localeCompare(other.says))
  const limit = `Cloudflare takes no file over 25 MiB (${MOST.toLocaleString('en-US')} bytes). What to do is in docs/decisions/0034-the-engine-compressed.md.`
  const tooLarge = files.filter(({size}) => size > MOST)
  if (tooLarge.length) throw new Error(`This can’t be uploaded: ${tooLarge.map(({says}) => says).join(', and ')}. ${limit}`)
  for (const {size, says} of files) if (size > MANY) warn(`${says}. ${limit}`)
}
